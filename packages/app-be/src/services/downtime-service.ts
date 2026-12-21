import type {
  CharacterCommitment,
  CharacterId,
  ScheduleDowntimeRequest,
} from "../index.js";
import { DomainError } from "../domain/domain-error.js";
import type {
  KnowledgeBaseGateway,
  ActorContext,
} from "../kb/knowledge-base-gateway.js";
import type { CampaignStore } from "../store/campaign-store.js";
import { CommitmentService, usesDowntimeAllowance } from "./commitment-service.js";

const DOWNTIME_TYPES = new Set([
  "TRAVEL",
  "CAROUSING",
  "CRAFTING",
  "TRAINING",
  "RECOVERY",
  "OTHER",
]);

export class DowntimeService {
  constructor(
    private readonly kb: KnowledgeBaseGateway,
    private readonly commitments: CommitmentService,
    private readonly campaignStore: CampaignStore,
  ) {}

  async scheduleDowntime(
    characterId: CharacterId,
    request: ScheduleDowntimeRequest,
    context: ActorContext,
  ): Promise<CharacterCommitment> {
    const character = await this.kb.getCharacter(characterId, context);
    if (!character) {
      throw new DomainError("NOT_FOUND", "Character was not found.");
    }

    if (character.ownerUserId !== context.userId) {
      throw new DomainError(
        "FORBIDDEN",
        "Only the character owner may schedule downtime for this character.",
      );
    }

    if (character.lifecycleStatus !== "ACTIVE") {
      throw new DomainError(
        "CHARACTER_NOT_ELIGIBLE",
        "Only active characters may schedule downtime.",
        { lifecycleStatus: character.lifecycleStatus },
      );
    }

    if (!DOWNTIME_TYPES.has(request.type)) {
      throw new DomainError(
        "INVALID_REQUEST",
        "The requested activity is not a downtime type.",
        { type: request.type },
      );
    }

    await this.validateTravelRequest(request, context);
    await this.validateAllowance(characterId, request);

    return this.commitments.createCommitment({
      characterId,
      type: request.type,
      startDate: request.startDate,
      endDate: request.endDate,
      status: "SCHEDULED",
      description: request.description,
      sourceType: "DOWNTIME_REQUEST",
      activityData: request.activityData,
    });
  }

  async cancelScheduledDowntime(
    characterId: CharacterId,
    commitmentId: string,
    context: ActorContext,
  ): Promise<CharacterCommitment> {
    await this.ownedDowntime(characterId, commitmentId, context, "cancel this downtime");
    return this.commitments.cancelScheduledCommitment(commitmentId);
  }

  /** The owner ends one of their character's active downtime activities early. */
  async endDowntimeEarly(
    characterId: CharacterId,
    commitmentId: string,
    context: ActorContext,
  ): Promise<CharacterCommitment> {
    await this.ownedDowntime(characterId, commitmentId, context, "end this downtime early");
    return this.commitments.endActiveCommitmentEarly(commitmentId);
  }

  /**
   * The commitment, once it is confirmed to be downtime of a character the
   * actor owns. `action` completes the refusal message ("Only the character
   * owner may ...").
   */
  private async ownedDowntime(
    characterId: CharacterId,
    commitmentId: string,
    context: ActorContext,
    action: string,
  ): Promise<CharacterCommitment> {
    const character = await this.kb.getCharacter(characterId, context);
    if (!character) {
      throw new DomainError("NOT_FOUND", "Character was not found.");
    }
    if (character.ownerUserId !== context.userId) {
      throw new DomainError("FORBIDDEN", `Only the character owner may ${action}.`);
    }

    const commitment = await this.commitments.getCommitment(commitmentId);
    if (!commitment || commitment.characterId !== characterId) {
      throw new DomainError("NOT_FOUND", "Downtime commitment was not found.");
    }
    if (commitment.type === "EXPEDITION") {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "Expedition commitments are not downtime and cannot be changed through this workflow.",
      );
    }
    return commitment;
  }

  /** Refuse an allowance-using activity when the campaign's limit is reached. */
  private async validateAllowance(
    characterId: CharacterId,
    request: ScheduleDowntimeRequest,
  ): Promise<void> {
    if (!usesDowntimeAllowance(request.type)) return;

    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new Error("No campaign is configured; cannot read the downtime allowance.");
    }
    const limit = campaign.downtimeRules.maxActivitiesBetweenExpeditions;
    const inUse = await this.commitments.countAllowanceInUse(characterId);
    if (inUse >= limit) {
      throw new DomainError(
        "DOWNTIME_LIMIT_REACHED",
        "This character has used every downtime activity allowed before their next expedition.",
        { limit, inUse },
      );
    }
  }

  private async validateTravelRequest(
    request: ScheduleDowntimeRequest,
    context: ActorContext,
  ): Promise<void> {
    if (request.type !== "TRAVEL") return;

    const destinationLocationId = request.activityData?.destinationLocationId;
    if (
      typeof destinationLocationId !== "string" ||
      destinationLocationId.length === 0
    ) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Travel downtime requires activityData.destinationLocationId.",
      );
    }

    const locations = await this.kb.listLocations(context);
    if (!locations.some((location) => location.id === destinationLocationId)) {
      throw new DomainError(
        "INVALID_LOCATION",
        "Travel destination was not found.",
        { locationId: destinationLocationId },
      );
    }
  }
}
