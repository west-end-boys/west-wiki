import type {
  CharacterCommitment,
  DowntimeType,
  CharacterCommitmentStatus,
  CharacterCommitmentType,
  CharacterId,
  LocalDate,
} from "../index.js";
import type { CampaignClock } from "../domain/campaign-clock.js";
import { DomainError } from "../domain/domain-error.js";
import type {
  CharacterCommitmentStore,
  CreateCharacterCommitmentInput,
} from "../store/character-commitment-store.js";

const ISO_LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Whether a type uses the between-expedition allowance, read from the
 * campaign's configuration (app ADR 007) rather than a list in code.
 *
 * TRAVEL never does: it blocks the calendar but is not an activity the player
 * spends their allowance on (ADR 003 amendment, #34), so a character can
 * travel somewhere and still carouse there before the next expedition.
 * EXPEDITION is not downtime at all. A type the campaign no longer lists is
 * treated as using one - an unrecognised activity must not become the cheap
 * way past a limit.
 */
export function allowanceRule(
  types: readonly DowntimeType[],
): (type: CharacterCommitmentType) => boolean {
  const byId = new Map(types.map((type) => [type.id, type]));
  return (type) => {
    if (type === "TRAVEL" || type === "EXPEDITION") return false;
    return byId.get(type)?.usesAllowance ?? true;
  };
}

export class CommitmentService {
  constructor(
    private readonly store: CharacterCommitmentStore,
    private readonly clock: CampaignClock,
  ) {}

  async createCommitment(
    input: CreateCharacterCommitmentInput,
  ): Promise<CharacterCommitment> {
    this.validateDate(input.startDate);
    this.validateDate(input.endDate);
    if (input.startDate > input.endDate) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Commitment start date must not be after its end date.",
      );
    }

    const existing = await this.store.listCommitmentsForCharacter(
      input.characterId,
    );
    const conflict = existing.find(
      (commitment) =>
        this.canBlock(commitment) &&
        this.rangesOverlap(
          input.startDate,
          input.endDate,
          commitment.startDate,
          this.effectiveEnd(commitment),
        ),
    );

    if (conflict) {
      throw new DomainError(
        "COMMITMENT_CONFLICT",
        "The requested dates overlap an existing blocking commitment.",
        { commitmentId: conflict.id },
      );
    }

    return this.store.createCommitment(input);
  }

  async getCommitment(commitmentId: string): Promise<CharacterCommitment | null> {
    return this.store.getCommitment(commitmentId);
  }

  async cancelScheduledCommitment(
    commitmentId: string,
  ): Promise<CharacterCommitment> {
    const commitment = await this.store.getCommitment(commitmentId);
    if (!commitment) {
      throw new DomainError("NOT_FOUND", "Commitment was not found.");
    }
    // Stored status never leaves SCHEDULED on its own: it is derived from the
    // date. Judge "has it started?" against today in the campaign timezone, or
    // a commitment already under way could be cancelled (ADR 003).
    const status = this.statusAsOf(commitment, this.clock.today());
    if (status !== "SCHEDULED") {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "Only commitments that have not started may be cancelled.",
        { status },
      );
    }
    return this.store.updateCommitment({
      ...commitment,
      status: "CANCELLED",
    });
  }

  /**
   * End an active commitment today (ADR 003, Early termination). It becomes
   * ENDED_EARLY with today as its effective end, so it blocks through today and
   * the character is free tomorrow. The planned end date is kept, so the
   * original duration stays auditable. An allowance it used stays used.
   */
  async endActiveCommitmentEarly(commitmentId: string): Promise<CharacterCommitment> {
    const commitment = await this.store.getCommitment(commitmentId);
    if (!commitment) {
      throw new DomainError("NOT_FOUND", "Commitment was not found.");
    }
    const today = this.clock.today();
    const status = this.statusAsOf(commitment, today);
    if (status !== "ACTIVE") {
      throw new DomainError(
        "DOMAIN_VALIDATION_FAILED",
        "Only a commitment that is under way may be ended early.",
        { status },
      );
    }
    return this.store.updateCommitment({
      ...commitment,
      status: "ENDED_EARLY",
      effectiveEndDate: today,
    });
  }

  /**
   * A character's commitments, each with its status derived for `asOfDate`.
   * Stored status is only what was true when the commitment was created; this
   * is the status that is true on the date (doc/app-be/SPECS.md: reads
   * reconcile date-driven state).
   *
   * @param asOfDate - defaults to today in the campaign timezone
   */
  async listForCharacter(
    characterId: CharacterId,
    asOfDate: LocalDate = this.clock.today(),
  ): Promise<CharacterCommitment[]> {
    this.validateDate(asOfDate);
    const commitments = await this.store.listCommitmentsForCharacter(characterId);
    return commitments.map((commitment) => ({
      ...commitment,
      status: this.statusAsOf(commitment, asOfDate),
    }));
  }

  /**
   * How many downtime allowances the character has in use, as of today: every
   * allowance-using activity since their most recent completed expedition that
   * has not been cancelled.
   *
   * That counts started activities (ADR 003: an allowance is used when an
   * activity starts, and ending early does not refund it) and also scheduled
   * ones. A start happens automatically and cannot be refused, so a scheduled
   * activity holds its slot until it is cancelled; otherwise two scheduled
   * activities could both start and exceed the limit.
   *
   * Derived from the commitment history every time, never a stored counter.
   */
  async countAllowanceInUse(
    characterId: CharacterId,
    usesAllowance: (type: CharacterCommitmentType) => boolean,
  ): Promise<number> {
    const today = this.clock.today();
    const commitments = await this.store.listCommitmentsForCharacter(characterId);
    const expeditionEnds = commitments
      .filter((c) => c.type === "EXPEDITION" && this.statusAsOf(c, today) === "COMPLETED")
      .map((c) => this.effectiveEnd(c))
      .sort();
    const lastExpeditionEnd = expeditionEnds.at(-1);

    return commitments.filter(
      (c) =>
        usesAllowance(c.type) &&
        this.statusAsOf(c, today) !== "CANCELLED" &&
        (lastExpeditionEnd === undefined || c.startDate > lastExpeditionEnd),
    ).length;
  }

  async findBlockingCommitment(
    characterId: CharacterId,
    date: LocalDate,
  ): Promise<CharacterCommitment | null> {
    this.validateDate(date);
    const commitments = await this.store.listCommitmentsForCharacter(characterId);
    return (
      commitments.find(
        (commitment) =>
          this.canBlock(commitment) &&
          date >= commitment.startDate &&
          date <= this.effectiveEnd(commitment),
      ) ?? null
    );
  }

  private statusAsOf(
    commitment: CharacterCommitment,
    date: LocalDate,
  ): CharacterCommitmentStatus {
    if (commitment.status === "CANCELLED") return "CANCELLED";
    if (commitment.status === "ENDED_EARLY") return "ENDED_EARLY";
    if (date < commitment.startDate) return "SCHEDULED";
    if (date > this.effectiveEnd(commitment)) return "COMPLETED";
    return "ACTIVE";
  }

  private canBlock(commitment: CharacterCommitment): boolean {
    return commitment.status !== "CANCELLED";
  }

  private effectiveEnd(commitment: CharacterCommitment): LocalDate {
    return commitment.effectiveEndDate ?? commitment.endDate;
  }

  private rangesOverlap(
    leftStart: LocalDate,
    leftEnd: LocalDate,
    rightStart: LocalDate,
    rightEnd: LocalDate,
  ): boolean {
    return leftStart <= rightEnd && rightStart <= leftEnd;
  }

  private validateDate(date: LocalDate): void {
    if (!ISO_LOCAL_DATE.test(date)) {
      throw new DomainError(
        "INVALID_REQUEST",
        "Date must use YYYY-MM-DD format.",
        { date },
      );
    }
  }
}
