import { describe, expect, it } from "vitest";
import request from "supertest";

import { routeTest } from "../test-support.js";

const ANNOUNCEMENT = { subject: "Session on Friday", body: "The ford is flooded.", audience: "ALL" };

describe("POST /announcements", () => {
  /** A server with a GM and a player; requests are sent as `sender`. */
  async function serverAs(sender: "GM" | "PLAYER") {
    const { app, members, emailGateway } = await routeTest({
      members: { gm: "GM", player: "PLAYER" } as const,
    });
    const authHeader =
      sender === "GM" ? members.gm.authHeader : members.player.authHeader;
    const announce = (body: object) =>
      request(app).post("/announcements").set("Authorization", authHeader).send(body);
    return { announce, emailGateway };
  }

  it("emails every member when a GM announces", async () => {
    const { announce, emailGateway } = await serverAs("GM");

    const response = await announce(ANNOUNCEMENT);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ sent: 2, failed: [] });
    expect(emailGateway.sentMessages.map((m) => m.to).sort()).toEqual([
      "gm@example.com",
      "player@example.com",
    ]);
  });

  it("refuses a player, and sends nothing", async () => {
    const { announce, emailGateway } = await serverAs("PLAYER");

    const response = await announce(ANNOUNCEMENT);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
    expect(emailGateway.sentMessages).toEqual([]);
  });

  it("refuses an invalid announcement with 422, and sends nothing", async () => {
    const { announce, emailGateway } = await serverAs("GM");

    const response = await announce({ ...ANNOUNCEMENT, subject: "" });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "DOMAIN_VALIDATION_FAILED", details: { field: "subject" } });
    expect(emailGateway.sentMessages).toEqual([]);
  });
});
