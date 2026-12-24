/**
 * Behaviour every CharacterCommitmentStore must have, run against each
 * implementation so the in-memory and persistent stores cannot drift apart
 * (doc/app-be/adr/008-sqlite-for-application-records.md). Not itself a test
 * file: each implementation's test file calls the function below.
 */
import { describe, expect, it } from "vitest";

import type { CharacterCommitment } from "../index.js";
import type {
  CharacterCommitmentStore,
  CreateCharacterCommitmentInput,
} from "./character-commitment-store.js";

/** A commitment to create, with every optional field set. */
function input(overrides: Partial<CreateCharacterCommitmentInput> = {}): CreateCharacterCommitmentInput {
  return {
    characterId: "tordek",
    type: "TRAVEL",
    startDate: "2026-11-12",
    endDate: "2026-11-15",
    status: "SCHEDULED",
    locationId: "marins-hold",
    description: "To Wardenwood",
    sourceType: "DOWNTIME_REQUEST",
    sourceId: "request-1",
    activityData: { destinationLocationId: "wardenwood", party: ["mira"] },
    ...overrides,
  };
}

/**
 * Declare the CharacterCommitmentStore contract tests.
 *
 * @param name - the implementation, for test names
 * @param freshStore - returns a new, empty store for each test
 */
export function describeCharacterCommitmentStoreContract(
  name: string,
  freshStore: () => CharacterCommitmentStore | Promise<CharacterCommitmentStore>,
): void {
  describe(`${name} (CharacterCommitmentStore contract)`, () => {
    it("creates a commitment with an id and returns every field", async () => {
      const store = await freshStore();

      const created = await store.createCommitment(input());

      expect(typeof created.id).toBe("string");
      expect(created).toEqual({ id: created.id, ...input() });
    });

    it("keeps a commitment without its optional fields", async () => {
      const store = await freshStore();
      const minimal: CreateCharacterCommitmentInput = {
        characterId: "tordek",
        type: "CAROUSING",
        startDate: "2026-11-12",
        endDate: "2026-11-12",
        status: "SCHEDULED",
      };

      const created = await store.createCommitment(minimal);

      expect(await store.getCommitment(created.id)).toEqual({ id: created.id, ...minimal });
    });

    it("gives every commitment a different id", async () => {
      const store = await freshStore();

      const ids = await Promise.all(
        ["a", "b", "c"].map(async (characterId) => (await store.createCommitment(input({ characterId }))).id),
      );

      expect(new Set(ids).size).toBe(3);
    });

    it("returns a created commitment by id", async () => {
      const store = await freshStore();
      const created = await store.createCommitment(input());

      expect(await store.getCommitment(created.id)).toEqual(created);
    });

    it("returns null for an unknown id", async () => {
      const store = await freshStore();

      expect(await store.getCommitment("no-such-commitment")).toBeNull();
    });

    it("lists only the given character's commitments", async () => {
      const store = await freshStore();
      const first = await store.createCommitment(input({ startDate: "2026-11-01", endDate: "2026-11-02" }));
      const second = await store.createCommitment(input({ startDate: "2026-11-20", endDate: "2026-11-21" }));
      await store.createCommitment(input({ characterId: "mira" }));

      const listed = await store.listCommitmentsForCharacter("tordek");

      expect(listed).toHaveLength(2);
      expect(listed).toEqual(expect.arrayContaining([first, second]));
    });

    it("lists nothing for a character with no commitments", async () => {
      const store = await freshStore();

      expect(await store.listCommitmentsForCharacter("nobody")).toEqual([]);
    });

    it("stores an update, including an effective end date", async () => {
      const store = await freshStore();
      const created = await store.createCommitment(input());
      const ended: CharacterCommitment = {
        ...created,
        status: "ENDED_EARLY",
        effectiveEndDate: "2026-11-13",
      };

      const returned = await store.updateCommitment(ended);

      expect(returned).toEqual(ended);
      expect(await store.getCommitment(created.id)).toEqual(ended);
    });

    it("refuses to update a commitment it does not have", async () => {
      const store = await freshStore();

      await expect(
        store.updateCommitment({ id: "no-such-commitment", ...input() }),
      ).rejects.toThrow("no-such-commitment");
    });

    it("hands out copies, so changing a returned commitment changes nothing stored", async () => {
      const store = await freshStore();
      const created = await store.createCommitment(input());

      created.status = "CANCELLED";
      (created.activityData as { party: string[] }).party.push("intruder");

      expect(await store.getCommitment(created.id)).toEqual({ id: created.id, ...input() });
    });
  });
}
