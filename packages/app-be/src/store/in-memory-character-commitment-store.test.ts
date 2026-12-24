import { describeCharacterCommitmentStoreContract } from "./character-commitment-store.contract.js";
import { InMemoryCharacterCommitmentStore } from "./in-memory-character-commitment-store.js";

describeCharacterCommitmentStoreContract(
  "InMemoryCharacterCommitmentStore",
  () => new InMemoryCharacterCommitmentStore(),
);
