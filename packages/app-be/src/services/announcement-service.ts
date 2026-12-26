import type { AnnouncementAudience, AnnouncementRequest, AnnouncementResult } from "../index.js";
import { DomainError } from "../domain/domain-error.js";
import { hasAtLeast } from "../domain/role.js";
import type { EmailGateway } from "../email/email-gateway.js";
import type { ActorContext } from "../kb/knowledge-base-gateway.js";
import type { CampaignStore } from "../store/campaign-store.js";

export const MAX_SUBJECT_LENGTH = 200;
export const MAX_BODY_LENGTH = 20_000;

const AUDIENCES: ReadonlySet<string> = new Set<AnnouncementAudience>(["ALL"]);
const REQUEST_FIELDS: ReadonlySet<string> = new Set(["subject", "body", "audience"]);

/**
 * GM and Administrator announcements, emailed to campaign members
 * (doc/app-be/REQUIREMENTS.md, Notification Requirements).
 */
export class AnnouncementService {
  constructor(
    private readonly campaignStore: CampaignStore,
    private readonly emailGateway: EmailGateway,
  ) {}

  /**
   * Email an announcement to every active member, the sender included;
   * suspended members are skipped. The request is untrusted JSON and is
   * checked in full before anything is sent.
   *
   * One failed delivery does not stop the rest. Every failure is reported in
   * the result rather than swallowed, so the sender knows who did not get it.
   */
  async announce(request: unknown, context: ActorContext): Promise<AnnouncementResult> {
    if (!hasAtLeast(context.viewerRole, "GM")) {
      throw new DomainError("FORBIDDEN", "Only a GM or Administrator may send an announcement.");
    }
    const announcement = parseAnnouncement(request);
    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new DomainError("NOT_FOUND", "Campaign was not found.");
    }

    const members = await this.campaignStore.listMemberships(campaign.id);
    const result: AnnouncementResult = { sent: 0, failed: [] };
    for (const membership of members.filter((m) => m.status === "ACTIVE")) {
      const user = await this.campaignStore.getUser(membership.userId);
      const recipient = user?.email ?? membership.userId;
      try {
        if (!user) throw new Error(`No user ${membership.userId}`);
        await this.emailGateway.send({
          to: user.email,
          subject: announcement.subject,
          body: announcement.body,
        });
        result.sent += 1;
      } catch {
        result.failed.push(recipient);
      }
    }
    return result;
  }
}

function refuse(field: string, message: string): never {
  throw new DomainError("DOMAIN_VALIDATION_FAILED", message, { field });
}

function requiredText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim() === "") {
    refuse(field, `${field} must be a non-empty string.`);
  }
  if (value.length > maxLength) {
    refuse(field, `${field} must be at most ${maxLength} characters.`);
  }
  return value;
}

/** Check the request's shape and values, and return it typed. */
function parseAnnouncement(request: unknown): AnnouncementRequest {
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    refuse("announcement", "The announcement must be an object.");
  }
  const fields = request as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    if (!REQUEST_FIELDS.has(key)) refuse(key, `${key} is not part of an announcement.`);
  }
  if (typeof fields.audience !== "string" || !AUDIENCES.has(fields.audience)) {
    refuse("audience", `audience must be one of ${[...AUDIENCES].join(", ")}.`);
  }
  return {
    subject: requiredText(fields.subject, "subject", MAX_SUBJECT_LENGTH),
    body: requiredText(fields.body, "body", MAX_BODY_LENGTH),
    audience: fields.audience as AnnouncementAudience,
  };
}
