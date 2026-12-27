// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rendering tests for the whole page. main.ts runs when it is imported - it
 * finds #app and reads the stored session - so each test builds that page,
 * stubs fetch, and imports the module afresh.
 */

const SESSION_KEY = "west-wiki.session-id";

const CAMPAIGN = {
  id: "western-reaches",
  name: "Western Reaches",
  gameSystem: "shadowdark",
  timezone: "America/Chicago",
  characterRules: { maxRosterSize: 3, activationPolicy: "AUTOMATIC" },
  downtimeRules: { maxActivitiesBetweenExpeditions: 1 },
  travelRules: { durationDays: 14 },
};

const MARINS_HOLD = { id: "marins-hold", name: "Marin's Hold", kind: "settlement", scale: "village", regionId: "gloaming" };
const REME = { id: "reme", name: "Reme", kind: "settlement", scale: "city", regionId: "tal-yool" };
const REGIONS = [
  { id: "gloaming", name: "The Gloaming" },
  { id: "tal-yool", name: "Tal Yool Jungle" },
];

const TORDEK = {
  id: "tordek",
  version: 2,
  name: "Tordek",
  lifecycleStatus: "ACTIVE",
  currentLocation: MARINS_HOLD,
  countsAgainstRosterLimit: true,
  campaignId: "western-reaches",
  ownerUserId: "player-1",
  gameSystem: "shadowdark",
  gameData: {},
  createdAt: "2026-08-24T00:00:00Z",
};
const MIRA = { ...TORDEK, id: "mira", version: 1, name: "Mira", lifecycleStatus: "DRAFT", currentLocation: undefined, countsAgainstRosterLimit: false };

type Answer = { status: number; body?: unknown };
type Route = (init: RequestInit | undefined) => Answer;

/** The routes the back end answers; tests replace entries to change an answer. */
function defaultRoutes(): Record<string, Route> {
  const ok = (body: unknown): Route => () => ({ status: 200, body });
  return {
    "POST /api/auth/login": ok({ sessionId: "session-1", userId: "player-1" }),
    "GET /api/campaign": ok(CAMPAIGN),
    "GET /api/characters": ok([TORDEK, MIRA]),
    "GET /api/characters/tordek": ok(TORDEK),
    "GET /api/characters/mira": ok(MIRA),
    "GET /api/locations?startingLocation=true": ok([MARINS_HOLD, REME]),
    "GET /api/regions": ok(REGIONS),
    "POST /api/characters/mira/activate": (init) => {
      const { startingLocationId } = JSON.parse(String(init?.body)) as { startingLocationId: string };
      const location = [MARINS_HOLD, REME].find((l) => l.id === startingLocationId);
      return { status: 200, body: { character: { ...MIRA, version: 2, lifecycleStatus: "ACTIVE", currentLocation: location } } };
    },
  };
}

let routes: Record<string, Route>;
const calls: Array<{ key: string; body?: unknown }> = [];

function stubBackEnd() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const route = routes[key];
      const answer = route ? route(init) : { status: 404 };
      return answer.body === undefined
        ? new Response(null, { status: answer.status })
        : new Response(JSON.stringify(answer.body), {
            status: answer.status,
            headers: { "Content-Type": "application/json" },
          });
    }),
  );
}

/** Load the app into a fresh page, optionally already logged in. */
async function loadApp(options: { loggedIn?: boolean } = {}) {
  if (options.loggedIn) sessionStorage.setItem(SESSION_KEY, "session-1");
  document.body.innerHTML = `<main id="app"></main>`;
  vi.resetModules();
  await import("./main.js");
  await settle();
}

/** Let pending fetches and re-renders finish. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** From the dashboard, open a character's page. */
async function openCharacter(id: string) {
  const card = document.querySelector<HTMLElement>(`[data-character-id="${id}"]`);
  if (!card) throw new Error(`no card for ${id}`);
  card.click();
  await settle();
}

function query<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
}

beforeEach(() => {
  sessionStorage.clear();
  calls.length = 0;
  routes = defaultRoutes();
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
    const form = query<HTMLFormElement>("#login-form");
    (form.elements.namedItem("email") as HTMLInputElement).value = "player@example.com";
    (form.elements.namedItem("password") as HTMLInputElement).value = "hunter2";

    form.requestSubmit();
    await settle();

    const names = [...document.querySelectorAll(".character-card h3")].map((h) => h.textContent);
    expect(document.querySelector("h1")?.textContent).toBe("Western Reaches");
    expect(names).toEqual(["Tordek", "Mira"]);
    expect(sessionStorage.getItem(SESSION_KEY)).toBe("session-1");
  });
});

describe("stepping an ability score", () => {
  const scoreInput = (stat: string) => query<HTMLInputElement>(`input[name="${stat}"]`);
  const modifier = (stat: string) => query(`[data-stat-mod="${stat}"]`).textContent;
  const step = (label: string) => query<HTMLButtonElement>(`button[aria-label="${label}"]`).click();

  it("raises a score with + and shows the new modifier", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    step("Increase STR");
    step("Increase STR");

    expect(scoreInput("strength").value).toBe("12");
    expect(modifier("strength")).toBe("+1");
  });

  it("lowers a score with −", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    step("Decrease DEX");

    expect(scoreInput("dexterity").value).toBe("9");
    expect(modifier("dexterity")).toBe("-1");
  });

  it("keeps a score within its range", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
    scoreInput("constitution").value = "20";
    scoreInput("wisdom").value = "1";

    step("Increase CON");
    step("Decrease WIS");

    expect(scoreInput("constitution").value).toBe("20");
    expect(scoreInput("wisdom").value).toBe("1");
  });

  it("updates the modifier when a score is typed", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    scoreInput("intelligence").value = "16";
    scoreInput("intelligence").dispatchEvent(new Event("input", { bubbles: true }));

    expect(modifier("intelligence")).toBe("+3");
  });

  it("saves the stepped score with the draft", async () => {
    routes["POST /api/characters/mira/edit"] = () => ({ status: 200, body: { character: { ...MIRA, version: 2 } } });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    step("Increase CHA");
    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    expect(edit?.body).toMatchObject({ gameData: { stats: { charisma: 11 } } });
  });

  it("clears the old ability-score keys when a character is saved", async () => {
    // #131: three spellings accumulated, because `stats` was spread back into
    // the patch. Saving must now emit null for each old key, which is how
    // merge patch deletes - so a character is corrected simply by being saved.
    const legacy = {
      ...MIRA,
      gameData: { stats: { str: 14, dex: 10, CON: 11, intelligence: 9 } },
    };
    routes["GET /api/characters/mira"] = () => ({ status: 200, body: legacy });
    routes["POST /api/characters/mira/edit"] = () => ({
      status: 200,
      body: { character: { ...legacy, version: 2 } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    const stats = (edit?.body as { gameData: { stats: Record<string, unknown> } }).gameData.stats;

    expect(stats.str).toBeNull();
    expect(stats.dex).toBeNull();
    expect(stats.CON).toBeNull();
    // The scores themselves survive, under their canonical names.
    expect(stats.strength).toBe(14);
    expect(stats.dexterity).toBe(10);
    expect(stats.constitution).toBe(11);
  });

  it("shows a character saved before #131 their real scores", async () => {
    // Otherwise every unmigrated sheet would read 10 across the board.
    routes["GET /api/characters/mira"] = () => ({
      status: 200,
      body: { ...MIRA, gameData: { stats: { str: 14, WIS: 7 } } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(scoreInput("strength").value).toBe("14");
    expect(scoreInput("wisdom").value).toBe("7");
  });

  it("offers no step buttons on an active character's sheet", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    expect(document.querySelector('button[aria-label="Increase STR"]')).toBeNull();
  });
});

describe("activating a draft", () => {
  it("offers the campaign's starting settlements, each with its region", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    const options = [...query<HTMLSelectElement>("#starting-location").options].map((o) => o.textContent);

    expect(options).toEqual(["Marin's Hold — The Gloaming", "Reme — Tal Yool Jungle"]);
  });

  it("activates at the chosen settlement and shows the character as active", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLSelectElement>("#starting-location").value = "reme";
    query<HTMLFormElement>("#activate-form").requestSubmit();
    await settle();

    expect(calls).toContainEqual({ key: "POST /api/characters/mira/activate", body: { startingLocationId: "reme" } });
    expect(document.querySelector(".eyebrow")?.textContent).toContain("ACTIVE");
    expect(document.querySelector("#activate-form")).toBeNull();
    expect(document.querySelector(".notice.success")?.textContent).toContain("Reme");
  });

  it("explains a full roster in words, not the error code", async () => {
    routes["POST /api/characters/mira/activate"] = () => ({
      status: 409,
      body: { code: "ROSTER_LIMIT_REACHED", message: "The player has no available character roster slots." },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLFormElement>("#activate-form").requestSubmit();
    await settle();

    const message = query("#activation-message").textContent ?? "";
    expect(message).toMatch(/roster is full/i);
    expect(message).not.toContain("ROSTER_LIMIT_REACHED");
  });

  it("does not offer activation to a character that is already active", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    expect(document.querySelector("#activate-form")).toBeNull();
    expect(calls.map((c) => c.key)).not.toContain("GET /api/locations?startingLocation=true");
  });
});
