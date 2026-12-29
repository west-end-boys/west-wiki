import { describe, expect, it } from "vitest";
import request from "supertest";

import { character, marinsHold, routeTest, validShadowdarkGameData } from "../test-support.js";

describe("character routes", () => {
  it("lists only the authenticated player's character projections", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER", other: "PLAYER" } as const,
      kb: ({ other, player }) => ({
        characters: [
        character("tordek", player.userId, "DRAFT"),
        character("brenna", player.userId, "ACTIVE"),
        character("osric", other.userId, "ACTIVE"),
        ],
        locations: [marinsHold]
      }),
    });
    const player = members.player;

    const response = await request(app)
      .get("/characters")
      .set("Authorization", player.authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(2);
    expect(response.body.map((item: { id: string }) => item.id)).toEqual([
      "tordek",
      "brenna",
    ]);
    expect(response.body[0]).not.toHaveProperty("gameData");
    expect(response.body[0]).not.toHaveProperty("ownerUserId");
  });

  it("returns a viewer-safe character projection by id", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({
        characters: [character("tordek", player.userId, "ACTIVE")],
        locations: [marinsHold]
      }),
    });
    const { userId, authHeader } = members.player;

    const response = await request(app)
      .get("/characters/tordek")
      .set("Authorization", authHeader);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: "tordek",
      ownerUserId: userId,
      lifecycleStatus: "ACTIVE",
    });
  });

  it("returns 404 for an unknown character id", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .get("/characters/unknown-character")
      .set("Authorization", authHeader);

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND");
  });

  it("activates an eligible draft character over HTTP", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({
        characters: [character("tordek", player.userId, "DRAFT")],
        locations: [marinsHold]
      }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/activate")
      .set("Authorization", authHeader)
      .send({ startingLocationId: marinsHold.id });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("ACTIVE");
  });

  it("maps a roster-limit rejection to 409 over HTTP", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({
        characters: [
        character("tordek", player.userId, "DRAFT"),
        character("brenna", player.userId, "ACTIVE"),
        character("osric", player.userId, "ACTIVE"),
        character("kell", player.userId, "MISSING"),
        ],
        locations: [marinsHold]
      }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/activate")
      .set("Authorization", authHeader)
      .send({ startingLocationId: marinsHold.id });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("ROSTER_LIMIT_REACHED");
  });

  it("creates a draft character over HTTP", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
    });
    const { userId, authHeader } = members.player;

    const response = await request(app)
      .post("/characters")
      .set("Authorization", authHeader)
      .send({ name: "Tordek" });

    expect(response.status).toBe(201);
    expect(response.body.character.lifecycleStatus).toBe("DRAFT");
    expect(response.body.character.ownerUserId).toBe(userId);
  });

  it("edits an owned draft character over HTTP", async () => {
    const { app, members, kb } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({ characters: [character("tordek", player.userId, "DRAFT")] }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({
        expectedVersion: 1,
        name: "Tordek Ironhand",
        gameData: { ancestry: "dwarf" },
      });

    expect(response.status).toBe(200);
    expect(response.body.character.name).toBe("Tordek Ironhand");
    expect(response.body.character.gameData).toEqual({
      ...validShadowdarkGameData,
      ancestry: "dwarf",
    });
    expect(kb.editWrites).toHaveLength(1);
  });

  it("removes a gameData key whose merge-patch value is null", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({ characters: [character("tordek", player.userId, "DRAFT")] }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: 1, gameData: { title: null } });

    // JSON Merge Patch (RFC 7386): null removes the member; the rest is kept.
    const withoutTitle: Record<string, unknown> = structuredClone(validShadowdarkGameData);
    delete withoutTitle.title;
    expect(response.status).toBe(200);
    expect(response.body.character.gameData).toEqual(withoutTitle);
  });

  it("rejects an edit with a stale expected version and changes nothing", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({ characters: [character("tordek", player.userId, "DRAFT")] }),
    });
    const { authHeader } = members.player;
    const STALE_VERSION = 0;

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: STALE_VERSION, name: "Overwritten", gameData: { hp: 1 } });
    const after = await request(app).get("/characters/tordek").set("Authorization", authHeader);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("KB_CONFLICT");
    expect(after.body).toMatchObject({
      name: "tordek",
      version: 1,
      gameData: validShadowdarkGameData,
    });
  });

  it("rejects editing another player's character over HTTP", async () => {
    const { app, members, kb } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: () => ({
        // ACTIVE, so the caller can discover it and ownership is what refuses.
        // A draft would 404 instead, which is covered below.
        characters: [character("tordek", "someone-else", "ACTIVE")]
      }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: 1, name: "Stolen Name" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(kb.editWrites).toHaveLength(0);
  });

  it("does not reveal another player's draft over HTTP", async () => {
    // 404, not 403: a draft is discoverable only by its owner, so the response
    // must not confirm that it exists. The distinction is worth a test of its
    // own - 403 here would leak exactly what owner-scoping is for.
    const { app, members, kb } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: () => ({ characters: [character("tordek", "someone-else", "DRAFT")] }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/edit")
      .set("Authorization", authHeader)
      .send({ expectedVersion: 1, name: "Stolen Name" });

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND");
    expect(kb.editWrites).toHaveLength(0);
  });

  it("allows a GM to override a character lifecycle over HTTP", async () => {
    const { app, members, kb } = await routeTest({
      members: { owner: "PLAYER", gm: "GM" } as const,
      kb: ({ owner }) => ({
        characters: [character("tordek", owner.userId, "ACTIVE")],
        locations: [marinsHold]
      }),
    });
    const gm = members.gm;

    const response = await request(app)
      .post("/characters/tordek/lifecycle-override")
      .set("Authorization", gm.authHeader)
      .send({
        lifecycleStatus: "MISSING",
        reason: "Fate unknown after expedition",
      });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("MISSING");
    expect(response.body.character.countsAgainstRosterLimit).toBe(true);
    const history = (await kb.getCharacterHistory("tordek", { userId: gm.userId, viewerRole: "GM" })) ?? [];
    expect(history.filter((entry) => entry.factType === "character.lifecycle")).toMatchObject([
      {
        effect: { status: "MISSING" },
        provenance: { author: { userId: gm.userId, tier: "GM" } },
      },
    ]);
  });

  it("allows an Administrator to override a character lifecycle over HTTP", async () => {
    const { app, members } = await routeTest({
      members: { owner: "PLAYER", admin: "ADMINISTRATOR" } as const,
      kb: ({ owner }) => ({
        characters: [character("tordek", owner.userId, "ACTIVE")],
        locations: [marinsHold]
      }),
    });
    const admin = members.admin;

    const response = await request(app)
      .post("/characters/tordek/lifecycle-override")
      .set("Authorization", admin.authHeader)
      .send({ lifecycleStatus: "DEAD" });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("DEAD");
    expect(response.body.character.countsAgainstRosterLimit).toBe(false);
  });

  it("rejects lifecycle override by a Player before any KB write", async () => {
    const { app, members, kb } = await routeTest({
      members: { owner: "PLAYER" } as const,
      kb: ({ owner }) => ({
        characters: [character("tordek", owner.userId, "ACTIVE")],
        locations: [marinsHold]
      }),
    });
    const owner = members.owner;

    const response = await request(app)
      .post("/characters/tordek/lifecycle-override")
      .set("Authorization", owner.authHeader)
      .send({ lifecycleStatus: "DEAD" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(await kb.getCharacterHistory("tordek", { userId: owner.userId, viewerRole: "PLAYER" })).toEqual([]);
  });

  it("retires an eligible character over HTTP", async () => {
    const { app, members } = await routeTest({
      members: { player: "PLAYER" } as const,
      kb: ({ player }) => ({
        characters: [character("tordek", player.userId, "ACTIVE")],
        locations: [marinsHold]
      }),
    });
    const { authHeader } = members.player;

    const response = await request(app)
      .post("/characters/tordek/retire")
      .set("Authorization", authHeader)
      .send({ locationId: marinsHold.id });

    expect(response.status).toBe(200);
    expect(response.body.character.lifecycleStatus).toBe("RETIRED");
  });
});
