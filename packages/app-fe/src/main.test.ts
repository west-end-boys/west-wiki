// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rendering tests for the whole page. main.ts runs when it is imported - it
 * finds #app and reads the stored session - so each test builds that page,
 * stubs fetch, and imports the module afresh.
 */

const CAMPAIGN = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: { maxRosterSize: 3, activationPolicy: "AUTOMATIC" },
  downtimeRules: { maxActivitiesBetweenExpeditions: 1 },
};

const CHARACTERS = [
  { id: "tordek", name: "Tordek", lifecycleStatus: "ACTIVE", currentLocation: { id: "marins-hold", name: "Marin's Hold" }, countsAgainstRosterLimit: true },
  { id: "mira", name: "Mira", lifecycleStatus: "DRAFT", countsAgainstRosterLimit: false },
];

/** Answer the app's API calls the way the back end would for a logged-in player. */
function stubBackEnd() {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/auth/login") return json({ sessionId: "session-1", userId: "player-1" });
      if (url === "/api/campaign") return json(CAMPAIGN);
      if (url === "/api/characters") return json(CHARACTERS);
      return new Response(null, { status: 404 });
    }),
  );
}

/** Load the app into a fresh page. */
async function loadApp() {
  document.body.innerHTML = `<main id="app"></main>`;
  vi.resetModules();
  await import("./main.js");
}

/** Let pending fetches and re-renders finish. */
async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  sessionStorage.clear();
  stubBackEnd();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the app", () => {
  it("shows the login form to a visitor", async () => {
    await loadApp();

    expect(document.querySelector("#login-form")).not.toBeNull();
  });

  it("logs a player in and lists their characters", async () => {
    await loadApp();
    const form = document.querySelector<HTMLFormElement>("#login-form");
    if (!form) throw new Error("no login form");
    (form.elements.namedItem("email") as HTMLInputElement).value = "player@example.com";
    (form.elements.namedItem("password") as HTMLInputElement).value = "hunter2";

    form.requestSubmit();
    await settle();

    const names = [...document.querySelectorAll(".character-card h3")].map((h) => h.textContent);
    expect(document.querySelector("h1")?.textContent).toBe("Western Reaches");
    expect(names).toEqual(["Tordek", "Mira"]);
    expect(sessionStorage.getItem("west-wiki.session-id")).toBe("session-1");
  });
});
