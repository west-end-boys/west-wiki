import { afterEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "./api.js";

/** Replace fetch with one answering `status` and `body`, and return the stub. */
function answerWith(status: number, body?: unknown) {
  const stub = vi.fn(async () =>
    body === undefined
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );
  vi.stubGlobal("fetch", stub);
  return stub;
}

/** The URL and options of the stub's first call. */
function firstCall(stub: ReturnType<typeof answerWith>) {
  const [url, init] = stub.mock.calls[0] as unknown as [string, RequestInit];
  return { url, init, headers: new Headers(init.headers) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api", () => {
  it("logs in by posting the credentials as JSON", async () => {
    const stub = answerWith(200, { sessionId: "session-1", userId: "user-1" });

    const result = await api.login("player@example.com", "hunter2");

    const { url, init, headers } = firstCall(stub);
    expect(url).toBe("/api/auth/login");
    expect(init.method).toBe("POST");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({ email: "player@example.com", password: "hunter2" });
    expect(result).toEqual({ sessionId: "session-1", userId: "user-1" });
  });

  it("sends the session as a bearer token on authenticated reads", async () => {
    const stub = answerWith(200, []);

    await api.getCharacters("session-1");

    const { url, headers } = firstCall(stub);
    expect(url).toBe("/api/characters");
    expect(headers.get("Authorization")).toBe("Bearer session-1");
  });

  it("lists the campaign's starting locations", async () => {
    const marinsHold = { id: "marins-hold", name: "Marin's Hold", kind: "settlement", scale: "village", regionId: "gloaming" };
    const stub = answerWith(200, [marinsHold]);

    const locations = await api.listStartingLocations("session-1");

    expect(firstCall(stub).url).toBe("/api/locations?startingLocation=true");
    expect(locations).toEqual([marinsHold]);
  });

  it("lists the campaign's regions", async () => {
    const stub = answerWith(200, [{ id: "gloaming", name: "The Gloaming" }]);

    const regions = await api.listRegions("session-1");

    expect(firstCall(stub).url).toBe("/api/regions");
    expect(regions).toEqual([{ id: "gloaming", name: "The Gloaming" }]);
  });

  it("activates a character at the chosen starting location", async () => {
    const stub = answerWith(200, { character: { id: "mira", lifecycleStatus: "ACTIVE" } });

    await api.activateCharacter("session-1", "mira", "marins-hold");

    const { url, init, headers } = firstCall(stub);
    expect(url).toBe("/api/characters/mira/activate");
    expect(init.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer session-1");
    expect(JSON.parse(init.body as string)).toEqual({ startingLocationId: "marins-hold" });
  });

  it("changes the signed-in user's password and returns their fresh session", async () => {
    const stub = answerWith(200, { sessionId: "session-2" });

    const result = await api.changePassword("session-1", {
      currentPassword: "old-password-1",
      newPassword: "a-much-better-secret",
    });

    const { url, init, headers } = firstCall(stub);
    expect(url).toBe("/api/account/password");
    expect(init.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer session-1");
    expect(JSON.parse(init.body as string)).toEqual({
      currentPassword: "old-password-1",
      newPassword: "a-much-better-secret",
    });
    expect(result.sessionId).toBe("session-2");
  });

  it("resets a member's password, which answers with no content", async () => {
    const stub = answerWith(204);

    const result = await api.resetMemberPassword("session-1", "u 7", "a-fresh-start-password");

    const { url, init, headers } = firstCall(stub);
    expect(url).toBe("/api/members/u%207/password");
    expect(init.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer session-1");
    expect(JSON.parse(init.body as string)).toEqual({ newPassword: "a-fresh-start-password" });
    expect(result).toBeUndefined();
  });

  it("lists the campaign's members", async () => {
    const stub = answerWith(200, [{ userId: "u1", email: "gm@example.com", role: "GM", status: "ACTIVE" }]);

    const members = await api.listMembers("session-1");

    const { url, headers } = firstCall(stub);
    expect(url).toBe("/api/members");
    expect(headers.get("Authorization")).toBe("Bearer session-1");
    expect(members[0]?.email).toBe("gm@example.com");
  });

  it("creates an account with an email, a password and a role", async () => {
    const stub = answerWith(201, {
      user: { id: "u2", email: "new@example.com", createdAt: "2026-12-30T00:00:00Z" },
      membership: { userId: "u2", campaignId: "western-reaches", role: "PLAYER", status: "ACTIVE" },
    });

    await api.createAccount("session-1", { email: "new@example.com", password: "hunter2", role: "PLAYER" });

    const { url, init } = firstCall(stub);
    expect(url).toBe("/api/accounts");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ email: "new@example.com", password: "hunter2", role: "PLAYER" });
  });

  it("retires a character at a location, with its narrative", async () => {
    const stub = answerWith(200, { character: { id: "tordek", lifecycleStatus: "RETIRED" } });

    await api.retireCharacter("session-1", "tordek", {
      locationId: "marins-hold",
      narrative: "Opened a smithy.",
    });

    const { url, init, headers } = firstCall(stub);
    expect(url).toBe("/api/characters/tordek/retire");
    expect(init.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer session-1");
    expect(JSON.parse(init.body as string)).toEqual({
      locationId: "marins-hold",
      narrative: "Opened a smithy.",
    });
  });

  it("turns an error response into an ApiError with its status, code and message", async () => {
    answerWith(409, { code: "ROSTER_LIMIT_REACHED", message: "No roster slots left." });

    const failure = api.getCharacters("session-1");

    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      status: 409,
      code: "ROSTER_LIMIT_REACHED",
      message: "No roster slots left.",
    });
  });

  it("keeps an error response's details", async () => {
    const details = { gameSystem: "shadowdark", unlistedFields: [{ field: "class", value: "Sea Wolf" }] };
    answerWith(422, { code: "INVALID_GAME_DATA", message: "Not among the options.", details });

    const failure = api.getCharacters("session-1");

    await expect(failure).rejects.toMatchObject({ code: "INVALID_GAME_DATA", details });
  });

  it("still reports an error response that has no JSON body", async () => {
    answerWith(502);

    await expect(api.getCampaign("session-1")).rejects.toMatchObject({
      status: 502,
      code: undefined,
      message: "Request failed with status 502.",
    });
  });
});

describe("api.listItems", () => {
  it("asks for the item catalog", async () => {
    const stub = answerWith(200, { gameSystem: "shadowdark", source: "x", items: [] });

    await api.listItems();

    expect(firstCall(stub).url).toContain("/items");
  });

  it("sends no session, because the catalog needs none", async () => {
    // The catalog is public rulebook data. Sending a session would imply it is
    // viewer-dependent, and a character sheet may need it before login.
    const stub = answerWith(200, { gameSystem: "shadowdark", source: "x", items: [] });

    await api.listItems();

    expect(firstCall(stub).headers.has("Authorization")).toBe(false);
  });

  it("returns the catalog's items", async () => {
    answerWith(200, {
      gameSystem: "shadowdark",
      source: "x",
      items: [{ id: "torch", name: "Torch", category: "gear", slots: 1, perSlot: 1 }],
    });

    const catalog = await api.listItems();

    expect(catalog.items.map((item) => item.id)).toEqual(["torch"]);
  });
});
