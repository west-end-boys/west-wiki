import type { CharacterCommitment, CharacterId, LocalDate } from "../index.js";
import type {
  ActorContext,
  KnowledgeBaseGateway,
} from "../kb/knowledge-base-gateway.js";
import type { CharacterCommitmentStore } from "../store/character-commitment-store.js";

/** Today, in the campaign's timezone. */
export interface Clock {
  today(): LocalDate;
}

/**
 * Moves a character once their travel has finished.
 *
 * `doc/app-be/SPECS.md` Travel Workflow step 6 puts the judgement here: the
 * application decides when the period has elapsed and asserts the new location,
 * and the knowledge base records what it is told.
 *
 * **Arrival is applied lazily, on read.** Commitment status is derived from
 * dates rather than stored - `CommitmentService.statusAsOf` computes
 * `COMPLETED` on every read and writes nothing - so no code runs at the moment
 * a journey ends. Rather than add a scheduler, the arrival is applied the next
 * time anyone reads the character or its commitments. The property that holds
 * is the one that matters: whenever anyone looks, the location is right.
 *
 * **Assert, then mark.** If the knowledge base write fails after the marker is
 * set, the character never moves and nothing says so. If it fails before, the
 * next read tries again. The race this order allows is two concurrent reads
 * asserting the same destination: two identical `character.location` facts,
 * the same resulting projection, two version bumps. Losing a move is a wrong
 * world; asserting one twice is noise.
 */
export class TravelArrivalService {
  constructor(
    private readonly kb: KnowledgeBaseGateway,
    private readonly commitments: CharacterCommitmentStore,
    private readonly clock: Clock,
  ) {}

  /**
   * Apply any journeys of this character that have finished, oldest first, so
   * a character who travelled twice ends at the second destination.
   */
  async applyArrivals(
    characterId: CharacterId,
    context: ActorContext,
  ): Promise<void> {
    const today = this.clock.today();
    const waiting = await this.commitments.listTravelAwaitingArrival(characterId);

    for (const trip of waiting) {
      if (!this.hasArrived(trip, today)) continue;

      const destinationLocationId = destinationOf(trip);
      if (destinationLocationId === undefined) {
        // Validated when travel is booked, so unreachable in practice - but a
        // malformed row must not throw on an ordinary read. Marked so it is
        // not reconsidered on every page load.
        await this.commitments.recordTravelArrival(trip.id);
        continue;
      }

      await this.kb.recordCharacterTraveled(
        { characterId, destinationLocationId },
        context,
      );
      await this.commitments.recordTravelArrival(trip.id);
    }
  }

  /**
   * Whether the journey is over. A cancelled trip never happened, so it has no
   * arrival; one ended early arrives at its effective end, because the
   * character did stop travelling - the same date the rest of the system
   * treats as the end.
   */
  private hasArrived(trip: CharacterCommitment, today: LocalDate): boolean {
    if (trip.status === "CANCELLED") return false;
    return today > (trip.effectiveEndDate ?? trip.endDate);
  }
}

function destinationOf(trip: CharacterCommitment): string | undefined {
  const destination = trip.activityData?.destinationLocationId;
  return typeof destination === "string" && destination.length > 0
    ? destination
    : undefined;
}
