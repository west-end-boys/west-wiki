import type {
  CharacterCommitment,
  CharacterId,
  ScheduleDowntimeRequest,
  LocalDate,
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
    const endDate = await this.endDateFor(request);
    await this.validateAllowance(characterId, { ...request, endDate });

    return this.commitments.createCommitment({
      characterId,
      type: request.type,
      startDate: request.startDate,
      endDate,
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
    const destination = locations.find(
      (location) => location.id === destinationLocationId,
    );
    if (!destination) {
      throw new DomainError(
        "INVALID_LOCATION",
        "Travel destination was not found.",
        { locationId: destinationLocationId },
      );
    }

    // ADR 005 defines a settlement by this affordance - somewhere a character
    // can rest, shop, and travel to or from. A point of interest is somewhere
    // to explore, reached on an expedition rather than declared a destination.
    if (destination.kind !== "settlement") {
      throw new DomainError(
        "INVALID_LOCATION",
        "A character may only travel to a settlement.",
        { locationId: destinationLocationId, kind: destination.kind },
      );
    }
  }

  /**
   * When the commitment ends.
   *
   * Travel takes as long as the campaign says, so the player chooses only when
   * to leave; every other downtime type is the player's to bound. A travel
   * request that names its own end date is refused rather than quietly
   * overwritten, because a client that computed one would otherwise display
   * dates the server did not use.
   */
  private async endDateFor(request: ScheduleDowntimeRequest): Promise<LocalDate> {
    if (request.type !== "TRAVEL") {
      if (request.endDate === undefined) {
        throw new DomainError(
          "DOMAIN_VALIDATION_FAILED",
          "Downtime requires an end date.",
          { field: "endDate", type: request.type },
        );
      }
      return request.endDate;
    }

    const campaign = await this.campaignStore.getCampaign();
    const durationDays = campaign?.travelRules.durationDays ?? DEFAULT_TRAVEL_DAYS;
    if (request.endDate !== undefined) {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "Travel length is campaign configuration, so it cannot be given on the request.",
        { field: "endDate", durationDays },
      );
    }
    return addDays(request.startDate, durationDays - 1);
  }
}

/** Fallback when no campaign record exists yet; the stored value governs. */
const DEFAULT_TRAVEL_DAYS = 14;

/** `date` plus `days`, as a LocalDate. Inclusive ranges, so a 14-day trip adds 13. */
function addDays(date: LocalDate, days: number): LocalDate {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10) as LocalDate;
}
