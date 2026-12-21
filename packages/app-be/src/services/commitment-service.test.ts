import { describe, expect, it } from "vitest";

import type { CharacterCommitment, LocalDate } from "../index.js";
import type { CampaignClock } from "../domain/campaign-clock.js";
import { DomainError } from "../domain/domain-error.js";
import { InMemoryCharacterCommitmentStore } from "../store/in-memory-character-commitment-store.js";
import { CommitmentService } from "./commitment-service.js";

function commitment(
  overrides: Partial<CharacterCommitment> = {},
): CharacterCommitment {
  return {
    id: "commitment-1",
    characterId: "tordek",
    type: "CRAFTING",
    startDate: "2026-09-15",
    endDate: "2026-09-21",
    status: "SCHEDULED",
    ...overrides,
  };
}

/** A clock that always reads `today`. */
const clockOn = (today: LocalDate): CampaignClock => ({ today: () => today });

describe("CommitmentService", () => {
  it("rejects overlapping blocking commitments", async () => {
    const store = new InMemoryCharacterCommitmentStore({
      commitments: [commitment()],
    });
    const service = new CommitmentService(store, clockOn("2026-09-01"));

    const result = service.createCommitment({
      characterId: "tordek",
      type: "TRAVEL",
      startDate: "2026-09-20",
      endDate: "2026-09-22",
      status: "SCHEDULED",
    });

    await expect(result).rejects.toBeInstanceOf(DomainError);
    await expect(result).rejects.toMatchObject({
      code: "COMMITMENT_CONFLICT",
      details: { commitmentId: "commitment-1" },
    });
  });

  it("allows non-overlapping commitments", async () => {
    const store = new InMemoryCharacterCommitmentStore({
      commitments: [commitment()],
    });
    const service = new CommitmentService(store, clockOn("2026-09-01"));

    const created = await service.createCommitment({
      characterId: "tordek",
      type: "TRAVEL",
      startDate: "2026-09-22",
      endDate: "2026-09-24",
      status: "SCHEDULED",
    });

    expect(created.startDate).toBe("2026-09-22");
  });

  it("reconciles scheduled and completed status at read time", async () => {
    const store = new InMemoryCharacterCommitmentStore({
      commitments: [commitment()],
    });
    const service = new CommitmentService(store, clockOn("2026-09-01"));

    const before = await service.listForCharacter("tordek", "2026-09-14");
    const during = await service.listForCharacter("tordek", "2026-09-15");
    const after = await service.listForCharacter("tordek", "2026-09-22");

    expect(before[0]?.status).toBe("SCHEDULED");
    expect(during[0]?.status).toBe("ACTIVE");
    expect(after[0]?.status).toBe("COMPLETED");
  });

  it("treats the end date as blocking and the next day as free", async () => {
    const store = new InMemoryCharacterCommitmentStore({
      commitments: [commitment()],
    });
    const service = new CommitmentService(store, clockOn("2026-09-01"));

    expect(
      await service.findBlockingCommitment("tordek", "2026-09-21"),
    ).toMatchObject({ id: "commitment-1" });
    expect(
      await service.findBlockingCommitment("tordek", "2026-09-22"),
    ).toBeNull();
  });

  it("uses effectiveEndDate for an ended-early commitment", async () => {
    const store = new InMemoryCharacterCommitmentStore({
      commitments: [
        commitment({
          status: "ENDED_EARLY",
          effectiveEndDate: "2026-09-18",
        }),
      ],
    });
    const service = new CommitmentService(store, clockOn("2026-09-01"));

    expect(
      await service.findBlockingCommitment("tordek", "2026-09-18"),
    ).toMatchObject({ id: "commitment-1" });
    expect(
      await service.findBlockingCommitment("tordek", "2026-09-19"),
    ).toBeNull();
  });

  describe("listForCharacter", () => {
    it("derives status for today when no date is given", async () => {
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-16"));

      const [listed] = await service.listForCharacter("tordek");

      expect(listed?.status).toBe("ACTIVE");
    });
  });

  describe("endActiveCommitmentEarly", () => {
    // commitment() runs 2026-09-15 to 2026-09-21.

    it("ends an active commitment today, keeping its planned end", async () => {
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-17"));

      const result = await service.endActiveCommitmentEarly("commitment-1");

      expect(result).toMatchObject({
        status: "ENDED_EARLY",
        effectiveEndDate: "2026-09-17",
        endDate: "2026-09-21",
      });
      expect(await service.findBlockingCommitment("tordek", "2026-09-18")).toBeNull();
    });

    it("refuses to end a commitment that has not started", async () => {
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-14"));

      await expect(
        service.endActiveCommitmentEarly("commitment-1"),
      ).rejects.toMatchObject({
        code: "DOMAIN_VALIDATION_FAILED",
        details: { status: "SCHEDULED" },
      });
    });

    it("refuses to end a commitment that has already completed", async () => {
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-22"));

      await expect(
        service.endActiveCommitmentEarly("commitment-1"),
      ).rejects.toMatchObject({
        code: "DOMAIN_VALIDATION_FAILED",
        details: { status: "COMPLETED" },
      });
    });
  });

  describe("cancelScheduledCommitment", () => {
    it("cancels a commitment that has not started yet", async () => {
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-14"));

      const result = await service.cancelScheduledCommitment("commitment-1");

      expect(result.status).toBe("CANCELLED");
    });

    it("refuses to cancel a commitment on the day it starts", async () => {
      // Stored status stays SCHEDULED; it is the date that says it has begun.
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-15"));

      await expect(
        service.cancelScheduledCommitment("commitment-1"),
      ).rejects.toMatchObject({
        code: "DOMAIN_VALIDATION_FAILED",
        details: { status: "ACTIVE" },
      });
    });

    it("refuses to cancel a commitment that has already completed", async () => {
      const store = new InMemoryCharacterCommitmentStore({
        commitments: [commitment()],
      });
      const service = new CommitmentService(store, clockOn("2026-09-22"));

      await expect(
        service.cancelScheduledCommitment("commitment-1"),
      ).rejects.toMatchObject({
        code: "DOMAIN_VALIDATION_FAILED",
        details: { status: "COMPLETED" },
      });
    });
  });
});
