import type {
  CharacterCommitment,
  CharacterId,
  CommitmentId,
} from "../index.js";

export type CreateCharacterCommitmentInput = Omit<CharacterCommitment, "id">;

export interface CharacterCommitmentStore {
  createCommitment(
    input: CreateCharacterCommitmentInput,
  ): Promise<CharacterCommitment>;

  getCommitment(
    commitmentId: CommitmentId,
  ): Promise<CharacterCommitment | null>;

  listCommitmentsForCharacter(
    characterId: CharacterId,
  ): Promise<CharacterCommitment[]>;

  updateCommitment(
    commitment: CharacterCommitment,
  ): Promise<CharacterCommitment>;

  /**
   * Travel this character has booked whose destination has not yet been
   * asserted to the knowledge base, in creation order.
   *
   * Commitment status is derived from dates rather than stored, so nothing
   * runs when a journey ends; arrival is applied lazily, the next time anyone
   * reads the character or its commitments. Whether a given trip has already
   * been applied cannot be derived - a character may travel back to where they
   * started, and activation or retirement set the location independently - so
   * it is recorded here. The marker is the store's own bookkeeping and stays
   * off `CharacterCommitment`, which is a projection clients receive.
   */
  listTravelAwaitingArrival(
    characterId: CharacterId,
  ): Promise<CharacterCommitment[]>;

  /** Note that a trip's destination has been asserted. Repeating it is a no-op. */
  recordTravelArrival(commitmentId: CommitmentId): Promise<void>;
}
