import type {
  ChangePasswordRequest,
  ChangePasswordResult,
  CreateAccountRequest,
  CreateAccountResult,
  LoginRequest,
  LoginResult,
  MemberView,
  UserId,
} from "../index.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { checkNewPassword } from "../auth/password-rule.js";
import { DomainError } from "../domain/domain-error.js";
import { byRankDescending, hasAtLeast, isMembershipRole } from "../domain/role.js";

/**
 * Refuse account input the store would otherwise accept: a role outside the
 * campaign's tiers, an email that cannot be one, or a password that breaks the
 * shared rule (#109).
 */
function validateAccountRequest(request: CreateAccountRequest): void {
  if (!isMembershipRole(request.role)) {
    throw new DomainError("INVALID_REQUEST", "Role must be PLAYER, GM or ADMINISTRATOR.", {
      field: "role",
      value: request.role,
    });
  }
  if (typeof request.email !== "string" || !request.email.includes("@")) {
    throw new DomainError("INVALID_REQUEST", "That is not an email address.", {
      field: "email",
      value: request.email,
    });
  }
  checkNewPassword(request.password, "password");
}
import type { EmailGateway } from "../email/email-gateway.js";
import type { SessionStore } from "../http/session-store.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import type { CampaignStore } from "../store/campaign-store.js";

export class AuthService {
  constructor(
    private readonly campaignStore: CampaignStore,
    private readonly emailGateway: EmailGateway,
    private readonly sessionStore: SessionStore,
  ) {}

  /** GM/Admin-assisted account creation - ADR 005's MVP interim path. */
  async createAccount(
    request: CreateAccountRequest,
    context: ActorContext,
  ): Promise<CreateAccountResult> {
    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new DomainError("NOT_FOUND", "Campaign was not found.");
    }

    const callerMembership = await this.campaignStore.getMembership(
      context.userId,
      campaign.id,
    );
    if (
      !callerMembership ||
      !hasAtLeast(callerMembership.role, "ADMINISTRATOR")
    ) {
      throw new DomainError(
        "FORBIDDEN",
        "Only an Administrator may create accounts.",
      );
    }

    validateAccountRequest(request);

    const existing = await this.campaignStore.getUserByEmail(request.email);
    if (existing) {
      throw new DomainError(
        "INVALID_REQUEST",
        "An account with this email already exists.",
        { email: request.email },
      );
    }

    const passwordHash = await hashPassword(request.password);
    const user = await this.campaignStore.createUser({
      email: request.email,
      passwordHash,
    });
    const membership = await this.campaignStore.createMembership({
      userId: user.id,
      campaignId: campaign.id,
      role: request.role,
    });

    await this.emailGateway.send({
      to: user.email,
      subject: `Welcome to ${campaign.name}`,
      body: "Your account has been created.",
    });

    return { user, membership };
  }

  /**
   * Every member of the campaign, whatever their status, for an Administrator
   * (#110). Higher tiers first, then by email. Never carries a password hash:
   * that is not on the User projection at all.
   */
  async listMembers(context: ActorContext): Promise<MemberView[]> {
    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new DomainError("NOT_FOUND", "Campaign was not found.");
    }
    if (!hasAtLeast(context.viewerRole, "ADMINISTRATOR")) {
      throw new DomainError("FORBIDDEN", "Only an Administrator may list members.");
    }

    const memberships = await this.campaignStore.listMemberships(campaign.id);
    const members = await Promise.all(
      memberships.map(async (membership): Promise<MemberView> => {
        const user = await this.campaignStore.getUser(membership.userId);
        return {
          userId: membership.userId,
          email: user?.email ?? "",
          role: membership.role,
          status: membership.status,
        };
      }),
    );
    return members.sort(
      (a, b) => byRankDescending(a.role, b.role) || a.email.localeCompare(b.email),
    );
  }

  async login(request: LoginRequest): Promise<LoginResult> {
    const user = await this.campaignStore.getUserByEmail(request.email);
    if (!user) {
      throw new DomainError(
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
      );
    }

    const passwordHash = await this.campaignStore.getPasswordHash(user.id);
    const passwordMatches =
      passwordHash !== null &&
      (await verifyPassword(request.password, passwordHash));

    if (!passwordMatches) {
      throw new DomainError(
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
      );
    }

    return {
      sessionId: await this.sessionStore.createSession(user.id),
      userId: user.id,
    };
  }

  /**
   * An Administrator sets another member's password (#217), for a member who
   * has forgotten theirs: there is no self-service reset, and a second account
   * would cut them off from their characters. The member's sessions all end.
   * Not for the caller's own password, which goes through changePassword and
   * its check of the current one.
   */
  async resetMemberPassword(
    context: ActorContext,
    memberId: UserId,
    newPassword: unknown,
  ): Promise<void> {
    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new DomainError("NOT_FOUND", "Campaign was not found.");
    }
    if (!hasAtLeast(context.viewerRole, "ADMINISTRATOR")) {
      throw new DomainError("FORBIDDEN", "Only an Administrator may reset a password.");
    }
    if (memberId === context.userId) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Change your own password with your current one, not by resetting it.",
        { field: "userId" },
      );
    }
    const membership = await this.campaignStore.getMembership(memberId, campaign.id);
    if (!membership) {
      throw new DomainError("NOT_FOUND", "That person is not a member of this campaign.");
    }
    checkNewPassword(newPassword, "newPassword");

    await this.campaignStore.setPasswordHash(memberId, await hashPassword(newPassword as string));
    await this.sessionStore.endSessions(memberId);
  }

  /**
   * The signed-in user replaces their own password (#109). A wrong current
   * password changes nothing. On success every session the user had ends -
   * whoever else knew the old password, or is signed in elsewhere, is signed
   * out - and the caller gets a fresh session to carry on with.
   */
  async changePassword(
    userId: UserId,
    request: ChangePasswordRequest,
  ): Promise<ChangePasswordResult> {
    const passwordHash = await this.campaignStore.getPasswordHash(userId);
    const currentMatches =
      passwordHash !== null &&
      typeof request.currentPassword === "string" &&
      (await verifyPassword(request.currentPassword, passwordHash));
    if (!currentMatches) {
      throw new DomainError("INVALID_CREDENTIALS", "The current password is not right.");
    }
    checkNewPassword(request.newPassword, "newPassword");

    await this.campaignStore.setPasswordHash(userId, await hashPassword(request.newPassword));
    await this.sessionStore.endSessions(userId);
    return { sessionId: await this.sessionStore.createSession(userId) };
  }
}
