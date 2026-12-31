// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RAIN, THISTLE } from "./shadowdarklings.fixtures.js";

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
  characterRules: {
    maxRosterSize: 3,
    activationPolicy: "AUTOMATIC",
    startingLocationIds: ["marins-hold"],
  },
  downtimeRules: {
    maxActivitiesBetweenExpeditions: 1,
    types: [
      { id: "CAROUSING", name: "Carousing", description: "Spending treasure in town.", usesAllowance: true, withdrawn: false, fields: [] },
      { id: "CRAFTING", name: "Crafting", description: "Making something.", usesAllowance: true, withdrawn: false, fields: [{ key: "what", label: "What is being made", required: false }] },
      { id: "RECOVERY", name: "Recovery", description: "Resting.", usesAllowance: true, withdrawn: true, fields: [] },
    ],
  },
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
  currentLocation: { disclosed: true, entity: MARINS_HOLD },
  countsAgainstRosterLimit: true,
  campaignId: "western-reaches",
  ownerUserId: "player-1",
  gameSystem: "shadowdark",
  gameData: {},
  createdAt: "2026-08-24T00:00:00Z",
};
const MIRA = { ...TORDEK, id: "mira", version: 1, name: "Mira", lifecycleStatus: "DRAFT", currentLocation: undefined, countsAgainstRosterLimit: false };

const CHARACTER_OPTIONS = {
  gameSystem: "shadowdark",
  source: "Shadowdark RPG p. 27",
  alignments: [
    { id: "lawful", name: "Lawful" },
    { id: "neutral", name: "Neutral" },
    { id: "chaotic", name: "Chaotic" },
  ],
  ancestries: [
    { id: "dwarf", name: "Dwarf" },
    { id: "elf", name: "Elf" },
    { id: "human", name: "Human" },
  ],
  classes: [
    { id: "fighter", name: "Fighter" },
    { id: "thief", name: "Thief" },
    { id: "wizard", name: "Wizard" },
  ],
};

type Answer = { status: number; body?: unknown };
type Route = (init: RequestInit | undefined) => Answer;

/** The routes the back end answers; tests replace entries to change an answer. */
function defaultRoutes(): Record<string, Route> {
  const ok = (body: unknown): Route => () => ({ status: 200, body });
  return {
    "POST /api/auth/login": ok({ sessionId: "session-1", userId: "player-1" }),
    "GET /api/campaign": ok(CAMPAIGN),
    "GET /api/me": ok({ userId: "player-1", role: "PLAYER" }),
    "GET /api/characters": ok([TORDEK, MIRA]),
    "GET /api/characters/tordek": ok(TORDEK),
    "GET /api/characters/mira": ok(MIRA),
    "GET /api/locations?startingLocation=true": ok([MARINS_HOLD, REME]),
    "GET /api/regions": ok(REGIONS),
    "GET /api/character-options": ok(CHARACTER_OPTIONS),
    "POST /api/characters/tordek/retire": () => ({
      status: 200,
      body: { character: { ...TORDEK, version: 3, lifecycleStatus: "RETIRED", retiredAt: "2026-12-30T18:00:00Z" } },
    }),
    "POST /api/characters/mira/activate": (init) => {
      const { startingLocationId } = JSON.parse(String(init?.body)) as { startingLocationId: string };
      const location = [MARINS_HOLD, REME].find((l) => l.id === startingLocationId);
      return {
        status: 200,
        body: {
          character: {
            ...MIRA,
            version: 2,
            lifecycleStatus: "ACTIVE",
            currentLocation: location ? { disclosed: true, entity: location } : undefined,
          },
        },
      };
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

  it("caps the modifier shown at +4 and -4", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
    scoreInput("constitution").value = "19";
    scoreInput("wisdom").value = "2";

    step("Increase CON");
    step("Decrease WIS");

    expect(modifier("constitution")).toBe("+4");
    expect(modifier("wisdom")).toBe("-4");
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

  it("names the fields whose values are not among the game's options", async () => {
    routes["POST /api/characters/mira/activate"] = () => ({
      status: 422,
      body: {
        code: "INVALID_GAME_DATA",
        message: "Shadowdark character data uses values that are not among the game's options.",
        details: {
          gameSystem: "shadowdark",
          unlistedFields: [
            { field: "class", value: "Sea Wolf" },
            { field: "alignment", value: "Lawful Good" },
          ],
        },
      },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLFormElement>("#activate-form").requestSubmit();
    await settle();

    const message = query("#activation-message").textContent ?? "";
    expect(message).toContain("Sea Wolf");
    expect(message).toMatch(/class/i);
    expect(message).toContain("Lawful Good");
    expect(message).toMatch(/alignment/i);
    expect(message).not.toContain("INVALID_GAME_DATA");
  });

  it("does not offer activation to a character that is already active", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    expect(document.querySelector("#activate-form")).toBeNull();
    expect(calls.map((c) => c.key)).not.toContain("GET /api/locations?startingLocation=true");
  });
});

describe("gear and carrying capacity", () => {
  const rows = () => Array.from(document.querySelectorAll("[data-gear-row]"));
  const named = (selector: string) => Array.from(document.querySelectorAll<HTMLInputElement>(selector));
  const readout = () => query("#gear-slots").textContent ?? "";

  /** A draft whose gear and stats the test chooses. */
  function draftWith(gameData: Record<string, unknown>) {
    const character = { ...MIRA, gameData };
    routes["GET /api/characters/mira"] = () => ({ status: 200, body: character });
    routes["POST /api/characters/mira/edit"] = () => ({
      status: 200,
      body: { character: { ...character, version: 2 } },
    });
    return character;
  }

  it("lists each gear entry as a row", async () => {
    draftWith({
      gear: [
        { name: "Chainmail", quantity: 1, slots: 2, perSlot: 1 },
        { name: "Arrows", quantity: 20, slots: 1, perSlot: 20 },
      ],
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(rows()).toHaveLength(2);
    expect(named('input[name="gearName"]').map((i) => i.value)).toEqual(["Chainmail", "Arrows"]);
  });

  it("shows a legacy line-per-item list as one-slot rows", async () => {
    // Drafts written before gear was structured still have to open.
    draftWith({ gear: ["longsword", "shield"] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(named('input[name="gearName"]').map((i) => i.value)).toEqual(["longsword", "shield"]);
    expect(named('input[name="gearSlots"]').map((i) => i.value)).toEqual(["1", "1"]);
  });

  it("shows slots used against capacity", async () => {
    draftWith({
      stats: { strength: 14 },
      class: "wizard",
      gear: [{ name: "Chainmail", quantity: 1, slots: 2, perSlot: 1 }],
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(readout()).toContain("2");
    expect(readout()).toContain("14");
  });

  it("counts a Fighter's Hauler bonus in the capacity it shows", async () => {
    draftWith({ stats: { strength: 14, constitution: 16 }, class: "fighter", gear: [] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(readout()).toContain("17");
  });

  it("recounts as gear changes, without a save", async () => {
    draftWith({ stats: { strength: 10 }, gear: [{ name: "Rope", quantity: 1, slots: 1, perSlot: 1 }] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
    expect(readout()).toContain("1");

    const slots = named('input[name="gearSlots"]')[0]!;
    slots.value = "3";
    slots.dispatchEvent(new Event("input", { bubbles: true }));

    expect(readout()).toContain("3");
  });

  it("recounts when a score that changes capacity is stepped", async () => {
    draftWith({ stats: { strength: 11 }, class: "wizard", gear: [] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLButtonElement>('button[aria-label="Increase STR"]').click();

    expect(readout()).toContain("12");
  });

  it("warns when gear is over capacity", async () => {
    draftWith({
      stats: { strength: 10 },
      gear: [{ name: "Anvil", quantity: 1, slots: 11, perSlot: 1 }],
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(query("#gear-slots").classList.contains("over-capacity")).toBe(true);
  });

  it("does not warn at exactly capacity", async () => {
    draftWith({
      stats: { strength: 10 },
      gear: [{ name: "Anvil", quantity: 1, slots: 10, perSlot: 1 }],
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    expect(query("#gear-slots").classList.contains("over-capacity")).toBe(false);
  });

  it("still saves a character who is over capacity", async () => {
    // Warn, not block: magic items and GM rulings bend the rules (ADR 008).
    draftWith({
      stats: { strength: 10 },
      gear: [{ name: "Anvil", quantity: 1, slots: 11, perSlot: 1 }],
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    expect(calls.find((c) => c.key === "POST /api/characters/mira/edit")).toBeDefined();
  });

  it("adds a row", async () => {
    draftWith({ gear: [] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLButtonElement>("#add-gear").click();

    expect(rows()).toHaveLength(1);
  });

  it("removes a row", async () => {
    draftWith({ gear: [{ name: "Rope", quantity: 1, slots: 1, perSlot: 1 }] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLButtonElement>("[data-gear-remove]").click();

    expect(rows()).toHaveLength(0);
    expect(readout()).toContain("0");
  });

  it("saves gear as structured entries", async () => {
    draftWith({ gear: ["longsword"] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    const gear = (edit?.body as { gameData: { gear: unknown[] } }).gameData.gear;

    expect(gear).toEqual([{ name: "longsword", quantity: 1, slots: 1, perSlot: 1 }]);
  });

  it("keeps a catalog reference through a save", async () => {
    // ADR 008: the entry is a self-contained copy, with a reference to where
    // it came from. #121 sets that reference; editing the row must not lose it.
    draftWith({
      gear: [{ name: "Chainmail", quantity: 1, slots: 2, perSlot: 1, catalogId: "chainmail" }],
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
    const quantity = named('input[name="gearQuantity"]')[0]!;
    quantity.value = "2";

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    const gear = (edit?.body as { gameData: { gear: Array<{ catalogId?: string }> } }).gameData.gear;

    expect(gear[0]?.catalogId).toBe("chainmail");
  });

  it("drops a row whose name was left blank", async () => {
    draftWith({ gear: [] });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
    query<HTMLButtonElement>("#add-gear").click();
    query<HTMLButtonElement>("#add-gear").click();
    named('input[name="gearName"]')[0]!.value = "Rope";

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    const gear = (edit?.body as { gameData: { gear: Array<{ name: string }> } }).gameData.gear;

    expect(gear.map((g) => g.name)).toEqual(["Rope"]);
  });
});

describe("adding gear from the catalog", () => {
  const rows = () => Array.from(document.querySelectorAll("[data-gear-row]"));
  const named = (sel: string) => Array.from(document.querySelectorAll<HTMLInputElement>(sel));
  const readout = () => query("#gear-slots").textContent ?? "";
  const search = () => query<HTMLInputElement>("#gear-search");
  const add = () => query<HTMLButtonElement>("#add-gear").click();

  const CATALOG = {
    gameSystem: "shadowdark",
    source: "Shadowdark RPG pp. 33-37",
    items: [
      { id: "chainmail", name: "Chainmail", category: "armor", costCp: 6000, costQuantity: 1, slots: 2, perSlot: 1, description: "Mail." },
      { id: "arrows", name: "Arrows", category: "gear", costCp: 100, costQuantity: 20, slots: 1, perSlot: 20, description: "Ammo." },
      { id: "backpack", name: "Backpack", category: "gear", costCp: 200, costQuantity: 1, slots: 1, perSlot: 1, firstFree: true, description: "Holds it all." },
      { id: "torch", name: "Torch", category: "gear", costCp: 50, costQuantity: 1, slots: 1, perSlot: 1, description: "Burns." },
      { id: "rations", name: "Rations", category: "gear", costCp: 50, costQuantity: 3, slots: 1, perSlot: 3, description: "Food." },
      { id: "flint-and-steel", name: "Flint and steel", category: "gear", costCp: 50, costQuantity: 1, slots: 1, perSlot: 1, description: "Fire." },
      { id: "iron-spikes", name: "Iron spikes", category: "gear", costCp: 100, costQuantity: 10, slots: 1, perSlot: 10, description: "Spikes." },
      { id: "grappling-hook", name: "Grappling hook", category: "gear", costCp: 100, costQuantity: 1, slots: 1, perSlot: 1, description: "Hook." },
      { id: "rope", name: "Rope, 60'", category: "gear", costCp: 100, costQuantity: 1, slots: 1, perSlot: 1, description: "Rope." },
      {
        id: "crawling-kit", name: "Crawling kit", category: "kit", costCp: 700, costQuantity: 1,
        slots: 7, perSlot: 1, description: "The bundle.",
        kit: { contents: [
          { itemId: "backpack", quantity: 1 },
          { itemId: "flint-and-steel", quantity: 1 },
          { itemId: "torch", quantity: 2 },
          { itemId: "rations", quantity: 3 },
          { itemId: "iron-spikes", quantity: 10 },
          { itemId: "grappling-hook", quantity: 1 },
          { itemId: "rope", quantity: 1 },
        ] },
      },
    ],
  };

  async function openDraft(gameData: Record<string, unknown> = { stats: { strength: 20 }, gear: [] }) {
    const character = { ...MIRA, gameData };
    routes["GET /api/characters/mira"] = () => ({ status: 200, body: character });
    routes["GET /api/items"] = () => ({ status: 200, body: CATALOG });
    routes["POST /api/characters/mira/edit"] = () => ({
      status: 200,
      body: { character: { ...character, version: 2 } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
  }

  it("offers the catalog's items to search", async () => {
    await openDraft();

    const options = Array.from(
      document.querySelectorAll<HTMLOptionElement>("#gear-catalog option"),
    ).map((o) => o.value);

    expect(options).toContain("Chainmail");
    expect(options).toContain("Crawling kit");
  });

  it("copies an item's mechanics and its catalog id", async () => {
    await openDraft();

    search().value = "Chainmail";
    add();

    expect(rows()).toHaveLength(1);
    expect(named('input[name="gearName"]')[0]?.value).toBe("Chainmail");
    expect(named('input[name="gearSlots"]')[0]?.value).toBe("2");
    expect(document.querySelector<HTMLInputElement>('[name="gearCatalogId"]')?.value).toBe("chainmail");
    expect(readout()).toContain("2");
  });

  it("copies how many share a slot", async () => {
    await openDraft();

    search().value = "Arrows";
    add();

    expect(named('input[name="gearPerSlot"]')[0]?.value).toBe("20");
  });

  it("carries the first-free flag across, so a backpack stays free", async () => {
    await openDraft();

    search().value = "Backpack";
    add();

    expect(readout()).toContain("0 /");
  });

  it("adds a kit as its contents, not as one lump", async () => {
    await openDraft();

    search().value = "Crawling kit";
    add();

    const names = named('input[name="gearName"]').map((i) => i.value);
    expect(names).toEqual([
      "Backpack",
      "Flint and steel",
      "Torch",
      "Rations",
      "Iron spikes",
      "Grappling hook",
      "Rope, 60'",
    ]);
  });

  it("leaves no trace of the kit itself", async () => {
    // A kit is a way to buy several things at once. Once bought it is not a
    // possession, so nothing on the sheet refers back to it - each row carries
    // its own item's reference, and dropping the rope does not half-own a kit.
    await openDraft();

    search().value = "Crawling kit";
    add();

    const references = Array.from(
      document.querySelectorAll<HTMLInputElement>('[name="gearCatalogId"]'),
    ).map((input) => input.value);

    expect(references).not.toContain("crawling-kit");
    expect(references).toEqual([
      "backpack",
      "flint-and-steel",
      "torch",
      "rations",
      "iron-spikes",
      "grappling-hook",
      "rope",
    ]);
  });

  it("gives a kit's contents the book's seven slots", async () => {
    await openDraft();

    search().value = "Crawling kit";
    add();

    expect(readout()).toContain("7 /");
  });

  it("still adds an item the catalog does not have", async () => {
    // A custom item is just a name the catalog does not match.
    await openDraft();

    search().value = "Grandfather's pipe";
    add();

    expect(named('input[name="gearName"]')[0]?.value).toBe("Grandfather's pipe");
    expect(named('input[name="gearSlots"]')[0]?.value).toBe("1");
    expect(document.querySelector<HTMLInputElement>('[name="gearCatalogId"]')?.value).toBe("");
  });

  it("adds a blank row when nothing is typed", async () => {
    await openDraft();

    add();

    expect(rows()).toHaveLength(1);
    expect(named('input[name="gearName"]')[0]?.value).toBe("");
  });

  it("matches a name however it was capitalised", async () => {
    await openDraft();

    search().value = "  chainmail ";
    add();

    expect(named('input[name="gearSlots"]')[0]?.value).toBe("2");
  });

  it("clears the search after adding, ready for the next item", async () => {
    await openDraft();

    search().value = "Torch";
    add();

    expect(search().value).toBe("");
  });

  it("narrows the list to one category", async () => {
    await openDraft();

    const category = query<HTMLSelectElement>("#gear-category");
    category.value = "armor";
    category.dispatchEvent(new Event("change", { bubbles: true }));

    const options = Array.from(
      document.querySelectorAll<HTMLOptionElement>("#gear-catalog option"),
    ).map((o) => o.value);
    expect(options).toEqual(["Chainmail"]);
  });

  it("carries on without a catalog if it cannot be fetched", async () => {
    // The sheet must still work: the catalog is a convenience, not a
    // prerequisite, and it is the one request that needs no session.
    routes["GET /api/items"] = () => ({ status: 500 });
    await openDraft();

    search().value = "Grandfather's pipe";
    add();

    expect(named('input[name="gearName"]')[0]?.value).toBe("Grandfather's pipe");
  });

  it("saves a catalog-added item with its reference", async () => {
    await openDraft();
    search().value = "Chainmail";
    add();

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    const gear = (edit?.body as { gameData: { gear: Array<Record<string, unknown>> } }).gameData.gear;

    expect(gear).toEqual([
      { name: "Chainmail", quantity: 1, slots: 2, perSlot: 1, catalogId: "chainmail" },
    ]);
  });
});

describe("choosing an alignment", () => {
  const field = () => query<HTMLSelectElement>('select[name="alignment"]');
  const offered = () =>
    Array.from(field().querySelectorAll<HTMLOptionElement>("option")).map((o) => o.value);

  async function openDraft(alignment: unknown) {
    const character = { ...MIRA, gameData: { alignment } };
    routes["GET /api/characters/mira"] = () => ({ status: 200, body: character });
    routes["POST /api/characters/mira/edit"] = () => ({
      status: 200,
      body: { character: { ...character, version: 2 } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
  }

  /** The gameData merge patch the save sent, which omits unchanged fields. */
  function savedPatch(): Record<string, unknown> {
    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    return (edit?.body as { gameData: Record<string, unknown> }).gameData;
  }

  it("offers alignment as a dropdown rather than a free text field", async () => {
    // Alignment is a closed rules vocabulary, so the sheet should not invite
    // a player to invent one (#133).
    await openDraft("Neutral");

    expect(document.querySelector('input[name="alignment"]')).toBeNull();
    expect(document.querySelector('select[name="alignment"]')).not.toBeNull();
  });

  it("offers the three alignments the back end serves, and an unset choice", async () => {
    await openDraft("Neutral");

    expect(offered()).toEqual(["", "Lawful", "Neutral", "Chaotic"]);
  });

  it("starts on the alignment the character already holds", async () => {
    await openDraft("Chaotic");

    expect(field().value).toBe("Chaotic");
  });

  it("starts unset when the character has no alignment", async () => {
    await openDraft(undefined);

    expect(field().value).toBe("");
  });

  it("keeps an alignment it does not recognise instead of replacing it", async () => {
    // Characters predate the dropdown and hold free text. Defaulting to the
    // first option would quietly rewrite a stored value on the next save.
    await openDraft("Lawful Good");

    expect(field().value).toBe("Lawful Good");
    expect(offered()).toContain("Lawful");
  });

  it("leaves an unrecognised alignment out of the patch entirely", async () => {
    // The save is a merge patch, so an untouched field is simply absent and
    // the stored value survives. A dropdown that had defaulted to its first
    // option would instead send `alignment: "Lawful"` and overwrite it.
    await openDraft("Lawful Good");

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    expect(savedPatch()).not.toHaveProperty("alignment");
  });

  it("saves the alignment the player chooses", async () => {
    await openDraft("Lawful Good");
    field().value = "Chaotic";

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    expect(savedPatch().alignment).toBe("Chaotic");
  });

  it("keeps the stored alignment when the options cannot be fetched", async () => {
    // The options are served by the same host as the page, so a failure here
    // means something larger is wrong. It must still not lose the field.
    routes["GET /api/character-options"] = () => ({ status: 500 });
    await openDraft("Neutral");

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    expect(field().value).toBe("Neutral");
    expect(savedPatch()).not.toHaveProperty("alignment");
  });

  it("needs no session, so it is fetched alongside the item catalog", async () => {
    await openDraft("Neutral");

    expect(calls.some((c) => c.key === "GET /api/character-options")).toBe(true);
  });
});

describe("choosing an ancestry and a class", () => {
  const select = (name: string) => query<HTMLSelectElement>(`select[name="${name}"]`);
  const offered = (name: string) =>
    Array.from(select(name).querySelectorAll<HTMLOptionElement>("option")).map((o) => o.value);

  async function openDraft(gameData: Record<string, unknown>) {
    const character = { ...MIRA, gameData };
    routes["GET /api/characters/mira"] = () => ({ status: 200, body: character });
    routes["POST /api/characters/mira/edit"] = () => ({
      status: 200,
      body: { character: { ...character, version: 2 } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
  }

  it("offers ancestry and class as dropdowns rather than free text", async () => {
    await openDraft({ ancestry: "Elf", class: "Thief" });

    expect(document.querySelector('input[name="ancestry"]')).toBeNull();
    expect(document.querySelector('input[name="class"]')).toBeNull();
    expect(document.querySelector('select[name="ancestry"]')).not.toBeNull();
    expect(document.querySelector('select[name="class"]')).not.toBeNull();
  });

  it("offers the definitions the back end serves", async () => {
    await openDraft({ ancestry: "Elf", class: "Thief" });

    expect(offered("ancestry")).toEqual(["", "Dwarf", "Elf", "Human"]);
    expect(offered("class")).toEqual(["", "Fighter", "Thief", "Wizard"]);
  });

  it("starts on the ancestry and class the character already holds", async () => {
    await openDraft({ ancestry: "Elf", class: "Thief" });

    expect(select("ancestry").value).toBe("Elf");
    expect(select("class").value).toBe("Thief");
  });

  it("keeps an ancestry and a class it does not recognise", async () => {
    // Characters predate these dropdowns and hold free text, and a regional
    // class is not served at all yet (#61). Neither may be quietly replaced.
    await openDraft({ ancestry: "Gnome", class: "Sea Wolf" });

    expect(select("ancestry").value).toBe("Gnome");
    expect(select("class").value).toBe("Sea Wolf");
    expect(offered("class")).toContain("Fighter");
  });

  it("saves the class the player chooses", async () => {
    await openDraft({ ancestry: "Elf", class: "Thief" });
    select("class").value = "Wizard";

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    expect((edit?.body as { gameData: Record<string, unknown> }).gameData.class).toBe("Wizard");
  });

  it("gives a character who picks Fighter the Hauler carrying bonus", async () => {
    // gear.ts matches the Hauler rule on the stored class, lowercased. A
    // dropdown storing exactly "Fighter" is what makes that reliable, where
    // free text such as "Fighter (1)" silently loses the bonus.
    await openDraft({
      stats: { strength: 16, constitution: 14 },
      class: "Thief",
      gear: [],
    });
    expect(query("#gear-slots").textContent).toContain("/ 16 slots");

    select("class").value = "Fighter";
    select("class").dispatchEvent(new Event("input", { bubbles: true }));

    expect(query("#gear-slots").textContent).toContain("/ 18 slots");
  });

  it("keeps the stored class when the definitions cannot be fetched", async () => {
    routes["GET /api/character-options"] = () => ({ status: 500 });
    await openDraft({ ancestry: "Elf", class: "Thief" });

    expect(select("class").value).toBe("Thief");
    expect(select("ancestry").value).toBe("Elf");
  });

  it("recognises a stored value that differs only in case", async () => {
    await openDraft({ ancestry: "dwarf", class: "fighter", alignment: "lawful" });

    expect(offered("class")).toEqual(["", "Fighter", "Thief", "Wizard"]);
    expect(select("class").value).toBe("Fighter");
    expect(offered("ancestry")).toEqual(["", "Dwarf", "Elf", "Human"]);
    expect(select("ancestry").value).toBe("Dwarf");
    expect(select("alignment").value).toBe("Lawful");
  });

  it("flags a value that is not one of the game's options, since activation will refuse it", async () => {
    await openDraft({ ancestry: "Dwarf", class: "Sea Wolf" });

    const note = query("#unlisted-class").textContent ?? "";
    expect(note).toContain("Sea Wolf");
    expect(note).toMatch(/before activating/i);
    expect(document.querySelector("#unlisted-ancestry")).toBeNull();
  });

  it("drops the flag once a listed value is chosen", async () => {
    await openDraft({ ancestry: "Dwarf", class: "Sea Wolf" });

    select("class").value = "Fighter";
    select("class").dispatchEvent(new Event("change", { bubbles: true }));

    expect(document.querySelector("#unlisted-class")).toBeNull();
  });

  it("saves the offered spelling of a value that differed only in case", async () => {
    await openDraft({ ancestry: "dwarf", class: " fighter " });

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    const gameData = (edit?.body as { gameData: Record<string, unknown> }).gameData;
    expect(gameData.class).toBe("Fighter");
    expect(gameData.ancestry).toBe("Dwarf");
  });
});

describe("languages on the sheet", () => {
  const field = () => query<HTMLTextAreaElement>('textarea[name="languages"]');

  async function openDraft(gameData: Record<string, unknown>) {
    const character = { ...MIRA, gameData };
    routes["GET /api/characters/mira"] = () => ({ status: 200, body: character });
    routes["POST /api/characters/mira/edit"] = () => ({
      status: 200,
      body: { character: { ...character, version: 2 } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("mira");
  }

  it("shows the languages a character knows, one per line", async () => {
    await openDraft({ languages: ["Common", "Elvish", "Sylvan"] });

    expect(field().value).toBe("Common\nElvish\nSylvan");
  });

  it("shows an empty field for a character with no languages", async () => {
    await openDraft({});

    expect(field().value).toBe("");
  });

  it("ignores a languages value that is not a list of strings", async () => {
    // Characters predate this field, and a shadowdarklings export holds a
    // comma-separated string here until the importer converts it (#138).
    await openDraft({ languages: "Common, Elvish" });

    expect(field().value).toBe("");
  });

  it("saves an edited language list", async () => {
    await openDraft({ languages: ["Common"] });
    field().value = "Common\nDwarvish";

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    expect((edit?.body as { gameData: Record<string, unknown> }).gameData.languages).toEqual([
      "Common",
      "Dwarvish",
    ]);
  });

  it("drops blank lines and surrounding space when saving", async () => {
    await openDraft({ languages: ["Common"] });
    field().value = "  Common  \n\n Giant \n";

    query<HTMLFormElement>("#edit-character-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/characters/mira/edit");
    expect((edit?.body as { gameData: Record<string, unknown> }).gameData.languages).toEqual([
      "Common",
      "Giant",
    ]);
  });

  it("is read-only on an active character", async () => {
    const character = { ...TORDEK, gameData: { languages: ["Common"] } };
    routes["GET /api/characters/tordek"] = () => ({ status: 200, body: character });
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    expect(field().disabled).toBe(true);
  });
});

describe("pasting a shadowdarklings export", () => {
  const CATALOG = {
    gameSystem: "shadowdark",
    source: "s",
    items: [
      { id: "rations", name: "Rations", category: "gear", costCp: 50, costQuantity: 3, slots: 1, perSlot: 3, description: "Food." },
      { id: "backpack", name: "Backpack", category: "gear", costCp: 200, costQuantity: 1, slots: 1, perSlot: 1, firstFree: true, description: "Holds it all." },
    ],
  };

  const nameField = () => query<HTMLInputElement>('#create-character-form input[name="name"]');
  const dataField = () => query<HTMLTextAreaElement>('#create-character-form textarea[name="gameData"]');

  async function openCreateForm() {
    routes["GET /api/items"] = () => ({ status: 200, body: CATALOG });
    routes["POST /api/characters"] = (init) => {
      const body = JSON.parse(String(init?.body)) as { name: string; gameData: Record<string, unknown> };
      return { status: 200, body: { character: { ...MIRA, name: body.name, gameData: body.gameData } } };
    };
    await loadApp({ loggedIn: true });
    query<HTMLButtonElement>("#create-character").click();
    await settle();
  }

  async function paste(source: unknown) {
    dataField().value = JSON.stringify(source);
    dataField().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  }

  function created(): { name: string; gameData: Record<string, unknown> } {
    const call = calls.find((c) => c.key === "POST /api/characters");
    return call?.body as { name: string; gameData: Record<string, unknown> };
  }

  it("fills a blank name from the export, so it is not typed twice", async () => {
    await openCreateForm();

    await paste(RAIN);

    expect(nameField().value).toBe("Rain");
  });

  it("does not overwrite a name the player has already typed", async () => {
    await openCreateForm();
    nameField().value = "Rain the Second";

    await paste(RAIN);

    expect(nameField().value).toBe("Rain the Second");
  });

  it("converts the export on submit", async () => {
    await openCreateForm();
    await paste(RAIN);

    query<HTMLFormElement>("#create-character-form").requestSubmit();
    await settle();

    expect(created().gameData).toMatchObject({
      ac: 10,
      hp: { current: 8, max: 8 },
      coins: { gp: 1, sp: 0, cp: 0 },
      importedFrom: "shadowdarklings.net",
    });
  });

  it("counts a bundle by its units once the catalog has loaded", async () => {
    await openCreateForm();
    await paste(RAIN);

    query<HTMLFormElement>("#create-character-form").requestSubmit();
    await settle();

    const gear = created().gameData.gear as Array<Record<string, unknown>>;
    expect(gear.find((entry) => entry.name === "Rations")).toMatchObject({ quantity: 3, perSlot: 3 });
  });

  it("reports what it imported", async () => {
    await openCreateForm();
    nameField().value = "Thistle";
    await paste(THISTLE);

    query<HTMLFormElement>("#create-character-form").requestSubmit();
    await settle();

    const notice = query(".notice").textContent ?? "";
    expect(notice).toContain("12 items");
    expect(notice).toContain("4 talents");
  });

  it("puts the imported talents on the character", async () => {
    await openCreateForm();
    nameField().value = "Thistle";
    await paste(THISTLE);

    query<HTMLFormElement>("#create-character-form").requestSubmit();
    await settle();

    const talents = created().gameData.talents as string[];
    expect(talents).toContain("Human Ambition 1: AdvOnCastOneSpell (Eyebite)");
    expect(talents).toHaveLength(4);
  });

  it("sends our own game data through untouched", async () => {
    await openCreateForm();
    nameField().value = "Handwritten";
    await paste({ ancestry: "Elf", stats: { strength: 12 } });

    query<HTMLFormElement>("#create-character-form").requestSubmit();
    await settle();

    expect(created().gameData).toEqual({ ancestry: "Elf", stats: { strength: 12 } });
  });

  it("still converts when the item catalog cannot be fetched", async () => {
    routes["GET /api/items"] = () => ({ status: 500 });
    await openCreateForm();
    routes["GET /api/items"] = () => ({ status: 500 });
    nameField().value = "Rain";
    await paste(RAIN);

    query<HTMLFormElement>("#create-character-form").requestSubmit();
    await settle();

    const gear = created().gameData.gear as Array<Record<string, unknown>>;
    expect(created().gameData).toMatchObject({ ac: 10 });
    expect(gear.find((entry) => entry.name === "Arrows")).toMatchObject({ quantity: 20, perSlot: 20 });
  });
});

describe("the administrator area", () => {
  const openAdmin = () => query<HTMLButtonElement>("#open-admin").click();

  async function loadAs(role: string) {
    routes["GET /api/me"] = () => ({ status: 200, body: { userId: "u-1", role } });
    routes["POST /api/campaign/edit"] = (init) => {
      const patch = JSON.parse(String(init?.body)) as Record<string, unknown>;
      // The route returns the CampaignView itself, not a wrapper.
      return { status: 200, body: { ...CAMPAIGN, ...patch } };
    };
    await loadApp({ loggedIn: true });
  }

  it("offers the area to an Administrator", async () => {
    await loadAs("ADMINISTRATOR");

    expect(document.querySelector("#open-admin")).not.toBeNull();
  });

  it("hides it from a GM and from a player", async () => {
    await loadAs("GM");
    expect(document.querySelector("#open-admin")).toBeNull();

    await loadAs("PLAYER");
    expect(document.querySelector("#open-admin")).toBeNull();
  });

  it("shows the campaign's current settings", async () => {
    await loadAs("ADMINISTRATOR");

    openAdmin();
    await settle();

    expect(query<HTMLInputElement>('[name="name"]').value).toBe("Western Reaches");
    expect(query<HTMLInputElement>('[name="maxRosterSize"]').value).toBe("3");
    expect(query<HTMLInputElement>('[name="maxActivitiesBetweenExpeditions"]').value).toBe("1");
    expect(query<HTMLInputElement>('[name="travelDurationDays"]').value).toBe("14");
  });

  it("offers the campaign's settlements rather than free text", async () => {
    await loadAs("ADMINISTRATOR");

    openAdmin();
    await settle();

    const offered = Array.from(
      document.querySelectorAll<HTMLInputElement>('[name="startingLocationIds"]'),
    ).map((box) => box.value);
    expect(offered).toEqual(["marins-hold", "reme"]);
  });

  it("sends only the settings that changed", async () => {
    await loadAs("ADMINISTRATOR");
    openAdmin();
    await settle();
    query<HTMLInputElement>('[name="maxRosterSize"]').value = "5";

    query<HTMLFormElement>("#campaign-settings-form").requestSubmit();
    await settle();

    const edit = calls.find((c) => c.key === "POST /api/campaign/edit");
    expect(edit?.body).toEqual({ characterRules: { maxRosterSize: 5 } });
  });

  it("confirms a saved change", async () => {
    await loadAs("ADMINISTRATOR");
    openAdmin();
    await settle();
    query<HTMLInputElement>('[name="travelDurationDays"]').value = "7";

    query<HTMLFormElement>("#campaign-settings-form").requestSubmit();
    await settle();

    expect(query(".notice").textContent ?? "").toMatch(/saved/i);
  });

  it("shows the API's own message when a value is refused", async () => {
    // A value the form itself accepts: the inputs carry min constraints, so a
    // client-invalid one never reaches the API at all.
    await loadAs("ADMINISTRATOR");
    routes["POST /api/campaign/edit"] = () => ({
      status: 422,
      body: { code: "DOMAIN_VALIDATION_FAILED", message: "Roster size is above the campaign cap." },
    });
    openAdmin();
    await settle();
    query<HTMLInputElement>('[name="maxRosterSize"]').value = "99";

    query<HTMLFormElement>("#campaign-settings-form").requestSubmit();
    await settle();

    expect(query(".notice").textContent ?? "").toContain("Roster size is above the campaign cap.");
  });

  it("does not send a value the form itself rejects", async () => {
    // maxRosterSize has min="1", so the browser blocks the submit and nothing
    // is sent. Worth pinning: it is the first line of defence.
    await loadAs("ADMINISTRATOR");
    openAdmin();
    await settle();
    query<HTMLInputElement>('[name="maxRosterSize"]').value = "0";

    query<HTMLFormElement>("#campaign-settings-form").requestSubmit();
    await settle();

    expect(calls.some((c) => c.key === "POST /api/campaign/edit")).toBe(false);
  });

  it("sends nothing when nothing changed", async () => {
    await loadAs("ADMINISTRATOR");
    openAdmin();
    await settle();

    query<HTMLFormElement>("#campaign-settings-form").requestSubmit();
    await settle();

    expect(calls.some((c) => c.key === "POST /api/campaign/edit")).toBe(false);
  });
});

describe("the downtime activities section", () => {
  const openAdmin = () => query<HTMLButtonElement>("#open-admin").click();
  const blocks = () => Array.from(document.querySelectorAll("[data-downtime-type]"));
  const named = (sel: string) => Array.from(document.querySelectorAll<HTMLInputElement>(sel));

  async function openSettings() {
    routes["GET /api/me"] = () => ({ status: 200, body: { userId: "u-1", role: "ADMINISTRATOR" } });
    routes["POST /api/campaign/edit"] = (init) => {
      const patch = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return { status: 200, body: { ...CAMPAIGN, ...patch } };
    };
    await loadApp({ loggedIn: true });
    openAdmin();
    await settle();
  }

  function sentTypes(): Array<Record<string, unknown>> {
    const edit = calls.find((c) => c.key === "POST /api/campaign/edit");
    const body = edit?.body as { downtimeRules?: { types?: Array<Record<string, unknown>> } };
    return body.downtimeRules?.types ?? [];
  }

  const save = async () => {
    query<HTMLFormElement>("#campaign-settings-form").requestSubmit();
    await settle();
  };

  it("lists the campaign's activities in the order they are configured", async () => {
    await openSettings();

    expect(blocks().map((block) => (block as HTMLElement).dataset.downtimeType)).toEqual([
      "CAROUSING",
      "CRAFTING",
      "RECOVERY",
    ]);
  });

  it("marks a withdrawn activity rather than hiding it", async () => {
    // Withdrawn, never deleted: an Administrator must see it to restore it.
    await openSettings();

    const recovery = blocks().find((b) => (b as HTMLElement).dataset.downtimeType === "RECOVERY");
    expect(recovery?.classList.contains("withdrawn")).toBe(true);
    expect(
      recovery?.querySelector<HTMLInputElement>('[name="downtimeWithdrawn"]')?.checked,
    ).toBe(true);
  });

  it("sends the whole list when one activity changes", async () => {
    // The route replaces the list rather than merging it (#112).
    await openSettings();
    named('[name="downtimeName"]')[0]!.value = "Carousing and feasting";

    await save();

    expect(sentTypes()).toHaveLength(3);
    expect(sentTypes()[0]).toMatchObject({ id: "CAROUSING", name: "Carousing and feasting" });
  });

  it("adds an activity, giving it an id from its name", async () => {
    await openSettings();

    query<HTMLButtonElement>("#add-downtime-type").click();
    named('[name="downtimeName"]').at(-1)!.value = "Pilgrimage to a shrine";
    await save();

    expect(sentTypes().at(-1)).toMatchObject({
      id: "PILGRIMAGE_TO_A_SHRINE",
      name: "Pilgrimage to a shrine",
      usesAllowance: true,
      withdrawn: false,
    });
  });

  it("withdraws an activity without removing it from the list", async () => {
    await openSettings();
    const carousing = blocks()[0] as HTMLElement;
    carousing.querySelector<HTMLInputElement>('[name="downtimeWithdrawn"]')!.checked = true;

    await save();

    expect(sentTypes()).toHaveLength(3);
    expect(sentTypes()[0]).toMatchObject({ id: "CAROUSING", withdrawn: true });
  });

  it("keeps each activity's fields", async () => {
    await openSettings();
    named('[name="downtimeName"]')[0]!.value = "Carousing and feasting";

    await save();

    expect(sentTypes()[1]).toMatchObject({
      id: "CRAFTING",
      fields: [{ key: "what", label: "What is being made", required: false }],
    });
  });

  it("adds a field to an activity", async () => {
    await openSettings();

    (blocks()[0] as HTMLElement).querySelector<HTMLButtonElement>("[data-add-field]")!.click();
    const block = blocks()[0] as HTMLElement;
    block.querySelector<HTMLInputElement>('[name="downtimeFieldKey"]')!.value = "where";
    block.querySelector<HTMLInputElement>('[name="downtimeFieldLabel"]')!.value = "Which tavern";
    await save();

    expect(sentTypes()[0]).toMatchObject({
      fields: [{ key: "where", label: "Which tavern", required: false }],
    });
  });

  it("shows the API's message when an activity is refused", async () => {
    await openSettings();
    routes["POST /api/campaign/edit"] = () => ({
      status: 422,
      body: { code: "DOMAIN_VALIDATION_FAILED", message: "PILGRIMAGE is listed more than once." },
    });
    named('[name="downtimeName"]')[0]!.value = "Carousing and feasting";

    await save();

    expect(query(".notice").textContent ?? "").toContain("PILGRIMAGE is listed more than once.");
  });

  it("sends no activities when none changed", async () => {
    await openSettings();
    query<HTMLInputElement>('[name="maxRosterSize"]').value = "5";

    await save();

    const edit = calls.find((c) => c.key === "POST /api/campaign/edit");
    expect(edit?.body).toEqual({ characterRules: { maxRosterSize: 5 } });
  });
});

describe("where a character is, on the dashboard", () => {
  const cardText = (id: string) =>
    query(`[data-character-id="${id}"]`).textContent?.replace(/\s+/g, " ").trim() ?? "";

  async function dashboardWith(currentLocation: unknown) {
    routes["GET /api/characters"] = () => ({
      status: 200,
      body: [{ ...TORDEK, currentLocation }],
    });
    await loadApp({ loggedIn: true });
  }

  it("names the place when the viewer may be told", async () => {
    await dashboardWith({ disclosed: true, entity: MARINS_HOLD });

    expect(cardText("tordek")).toContain("Marin's Hold");
  });

  it("says the character is somewhere, not nowhere, when it may not", async () => {
    // ADR 006 Amendments: a viewer may learn that a character is somewhere
    // without learning where. "Not yet in the campaign" would be a lie.
    await dashboardWith({ disclosed: false });

    const text = cardText("tordek");
    expect(text).toMatch(/somewhere/i);
    expect(text).not.toMatch(/not yet in the campaign/i);
  });

  it("still says a character with no location is not in the campaign", async () => {
    await dashboardWith(undefined);

    expect(cardText("tordek")).toContain("Not yet in the campaign");
  });

  it("leaks no place name when the location is undisclosed", async () => {
    await dashboardWith({ disclosed: false });

    expect(document.body.innerHTML).not.toContain("Marin's Hold");
    expect(document.body.innerHTML).not.toContain("marins-hold");
  });
});

describe("an active character's page", () => {
  it("shows where the character is: the place, its kind and its region", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    const whereabouts = query("#whereabouts").textContent ?? "";
    expect(whereabouts).toContain("Marin's Hold");
    expect(whereabouts).toContain("village");
    expect(whereabouts).toContain("The Gloaming");
  });

  it("asks for confirmation before retiring, and sends nothing until then", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    query<HTMLButtonElement>("#retire-start").click();

    expect(query<HTMLFormElement>("#retire-form").hidden).toBe(false);
    expect(query("#retire-form").textContent).toContain("Marin's Hold");
    expect(calls.map((c) => c.key)).not.toContain("POST /api/characters/tordek/retire");
  });

  it("retires at the current location and shows the character as retired", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    query<HTMLButtonElement>("#retire-start").click();
    query<HTMLTextAreaElement>("#retire-narrative").value = "Opened a smithy in the Hold.";
    query<HTMLFormElement>("#retire-form").requestSubmit();
    await settle();

    expect(calls).toContainEqual({
      key: "POST /api/characters/tordek/retire",
      body: { locationId: "marins-hold", narrative: "Opened a smithy in the Hold." },
    });
    expect(document.querySelector(".eyebrow")?.textContent).toContain("RETIRED");
    expect(document.querySelector(".notice.success")?.textContent).toMatch(/retired/i);
    expect(document.querySelector("#retire-start")).toBeNull();
  });

  it("sends no narrative when none is written", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    query<HTMLButtonElement>("#retire-start").click();
    query<HTMLFormElement>("#retire-form").requestSubmit();
    await settle();

    expect(calls).toContainEqual({ key: "POST /api/characters/tordek/retire", body: { locationId: "marins-hold" } });
  });

  it("puts the confirmation away again on cancel", async () => {
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    query<HTMLButtonElement>("#retire-start").click();
    query<HTMLButtonElement>("#retire-cancel").click();

    expect(query<HTMLFormElement>("#retire-form").hidden).toBe(true);
    expect(calls.map((c) => c.key)).not.toContain("POST /api/characters/tordek/retire");
  });

  it("explains a refused retirement in words, not the error code", async () => {
    routes["POST /api/characters/tordek/retire"] = () => ({
      status: 409,
      body: { code: "CHARACTER_NOT_ELIGIBLE", message: "Only active or missing characters may be retired." },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    query<HTMLButtonElement>("#retire-start").click();
    query<HTMLFormElement>("#retire-form").requestSubmit();
    await settle();

    const message = query("#retire-message").textContent ?? "";
    expect(message).toMatch(/can no longer be retired/i);
    expect(message).not.toContain("CHARACTER_NOT_ELIGIBLE");
  });

  it("offers no retirement while the character is somewhere unknown to the viewer", async () => {
    routes["GET /api/characters/tordek"] = () => ({
      status: 200,
      body: { ...TORDEK, currentLocation: { disclosed: false } },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    expect(query("#whereabouts").textContent).toContain("Somewhere unknown to you");
    expect(document.querySelector("#retire-start")).toBeNull();
  });
});

describe("a retired character's page", () => {
  it("says where and when they retired, and offers no actions", async () => {
    routes["GET /api/characters/tordek"] = () => ({
      status: 200,
      body: { ...TORDEK, lifecycleStatus: "RETIRED", retiredAt: "2026-12-30T18:00:00Z" },
    });
    await loadApp({ loggedIn: true });
    await openCharacter("tordek");

    const whereabouts = query("#whereabouts").textContent ?? "";
    expect(whereabouts).toMatch(/retired/i);
    expect(whereabouts).toContain("Marin's Hold");
    expect(whereabouts).toContain("2026-12-30");
    expect(document.querySelector("#retire-start")).toBeNull();
    expect(document.querySelector("#activate-form")).toBeNull();
  });
});

describe("the members section of the administrator area", () => {
  type Member = { userId: string; email: string; role: string; status: string };

  async function openMembers(members: Member[] = []) {
    const roster = [...members];
    routes["GET /api/me"] = () => ({ status: 200, body: { userId: "u-admin", role: "ADMINISTRATOR" } });
    routes["GET /api/members"] = () => ({ status: 200, body: roster });
    routes["POST /api/accounts"] = (init) => {
      const { email, role } = JSON.parse(String(init?.body)) as { email: string; role: string };
      roster.push({ userId: `u-${roster.length}`, email, role, status: "ACTIVE" });
      return {
        status: 201,
        body: {
          user: { id: `u-${roster.length}`, email, createdAt: "2026-12-30T00:00:00Z" },
          membership: { userId: `u-${roster.length}`, campaignId: "western-reaches", role, status: "ACTIVE" },
        },
      };
    };
    await loadApp({ loggedIn: true });
    query<HTMLButtonElement>("#open-admin").click();
    await settle();
  }

  function fillAccount(email: string, password: string, role?: string) {
    const form = query<HTMLFormElement>("#create-account-form");
    (form.elements.namedItem("email") as HTMLInputElement).value = email;
    (form.elements.namedItem("password") as HTMLInputElement).value = password;
    if (role) (form.elements.namedItem("role") as HTMLSelectElement).value = role;
    return form;
  }

  const rows = () => [...document.querySelectorAll("#member-list li")].map((row) => row.textContent ?? "");

  it("lists every member with their role and status", async () => {
    await openMembers([
      { userId: "u-admin", email: "gm@example.com", role: "ADMINISTRATOR", status: "ACTIVE" },
      { userId: "u-p", email: "rain@example.com", role: "PLAYER", status: "SUSPENDED" },
    ]);

    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("gm@example.com");
    expect(rows()[0]).toMatch(/administrator/i);
    expect(rows()[1]).toContain("rain@example.com");
    expect(rows()[1]).toMatch(/player/i);
    expect(rows()[1]).toMatch(/suspended/i);
  });

  it("creates a Player account by default and shows the new member", async () => {
    await openMembers([{ userId: "u-admin", email: "gm@example.com", role: "ADMINISTRATOR", status: "ACTIVE" }]);

    fillAccount("thistle@example.com", "a-long-secret").requestSubmit();
    await settle();

    expect(calls).toContainEqual({
      key: "POST /api/accounts",
      body: { email: "thistle@example.com", password: "a-long-secret", role: "PLAYER" },
    });
    expect(rows().some((row) => row.includes("thistle@example.com"))).toBe(true);
    expect(query("#account-message").textContent).toContain("thistle@example.com");
    expect(query<HTMLInputElement>('#create-account-form [name="password"]').value).toBe("");
  });

  it("sends the chosen role", async () => {
    await openMembers();

    fillAccount("vale@example.com", "a-long-secret", "GM").requestSubmit();
    await settle();

    expect(calls).toContainEqual({
      key: "POST /api/accounts",
      body: { email: "vale@example.com", password: "a-long-secret", role: "GM" },
    });
  });

  it("says that no email is sent, so the Administrator passes the login on", async () => {
    await openMembers();

    expect(query("#members-section").textContent).toMatch(/no email is sent/i);
  });

  it("explains a refused account in words", async () => {
    await openMembers();
    routes["POST /api/accounts"] = () => ({
      status: 400,
      body: { code: "INVALID_REQUEST", message: "An account with this email already exists.", details: { email: "gm@example.com" } },
    });

    fillAccount("gm@example.com", "a-long-secret").requestSubmit();
    await settle();

    const message = query("#account-message");
    expect(message.textContent).toMatch(/already exists/i);
    expect(message.classList.contains("error")).toBe(true);
  });
});

describe("changing your own password", () => {
  async function openAccount() {
    routes["POST /api/account/password"] = () => ({ status: 200, body: { sessionId: "session-2" } });
    await loadApp({ loggedIn: true });
    query<HTMLButtonElement>("#open-account").click();
    await settle();
  }

  function fill(current: string, next: string, confirm = next) {
    const form = query<HTMLFormElement>("#password-form");
    (form.elements.namedItem("currentPassword") as HTMLInputElement).value = current;
    (form.elements.namedItem("newPassword") as HTMLInputElement).value = next;
    (form.elements.namedItem("confirmPassword") as HTMLInputElement).value = confirm;
    return form;
  }

  const posted = () => calls.filter((c) => c.key === "POST /api/account/password");

  it("is offered to every member, not only an Administrator", async () => {
    await loadApp({ loggedIn: true });

    expect(document.querySelector("#open-account")).not.toBeNull();
  });

  it("sends the current and the new password, then keeps the fresh session", async () => {
    await openAccount();

    fill("test-password", "a-much-better-secret").requestSubmit();
    await settle();

    expect(posted()).toEqual([
      {
        key: "POST /api/account/password",
        body: { currentPassword: "test-password", newPassword: "a-much-better-secret" },
      },
    ]);
    expect(sessionStorage.getItem(SESSION_KEY)).toBe("session-2");
    expect(query("#password-message").textContent).toMatch(/changed/i);
    expect(query("#password-message").textContent).toMatch(/signed out/i);
  });

  it("refuses a confirmation that does not match, without sending anything", async () => {
    await openAccount();

    fill("test-password", "a-much-better-secret", "a-much-better-secrte").requestSubmit();
    await settle();

    expect(posted()).toEqual([]);
    expect(query("#password-message").textContent).toMatch(/do not match/i);
  });

  it("refuses a new password shorter than 12 characters, without sending anything", async () => {
    await openAccount();

    fill("test-password", "short-pass").requestSubmit();
    await settle();

    expect(posted()).toEqual([]);
    expect(query("#password-message").textContent).toContain("12");
  });

  it("says so when the current password is wrong", async () => {
    await openAccount();
    routes["POST /api/account/password"] = () => ({
      status: 401,
      body: { code: "INVALID_CREDENTIALS", message: "The current password is not right." },
    });

    fill("not-my-password", "a-much-better-secret").requestSubmit();
    await settle();

    expect(query("#password-message").textContent).toMatch(/current password/i);
    expect(sessionStorage.getItem(SESSION_KEY)).toBe("session-1");
  });
});

describe("resetting a member's password", () => {
  const ADMIN_ROW = { userId: "u-admin", email: "gm@example.com", role: "ADMINISTRATOR", status: "ACTIVE" };
  const RAIN_ROW = { userId: "u-rain", email: "rain@example.com", role: "PLAYER", status: "ACTIVE" };

  async function openMembers() {
    routes["GET /api/me"] = () => ({ status: 200, body: { userId: "u-admin", role: "ADMINISTRATOR" } });
    routes["GET /api/members"] = () => ({ status: 200, body: [ADMIN_ROW, RAIN_ROW] });
    routes["POST /api/members/u-rain/password"] = () => ({ status: 204 });
    await loadApp({ loggedIn: true });
    query<HTMLButtonElement>("#open-admin").click();
    await settle();
  }

  const resetButton = (userId: string) => document.querySelector<HTMLButtonElement>(`[data-reset-password="${userId}"]`);

  function resetRain(newPassword: string) {
    resetButton("u-rain")?.click();
    const form = query<HTMLFormElement>('[data-reset-form="u-rain"]');
    (form.elements.namedItem("newPassword") as HTMLInputElement).value = newPassword;
    form.requestSubmit();
  }

  it("is offered for other members, never for your own account", async () => {
    await openMembers();

    expect(resetButton("u-rain")).not.toBeNull();
    expect(resetButton("u-admin")).toBeNull();
  });

  it("sends the new password and says to pass it on", async () => {
    await openMembers();

    resetRain("a-fresh-start-password");
    await settle();

    expect(calls).toContainEqual({
      key: "POST /api/members/u-rain/password",
      body: { newPassword: "a-fresh-start-password" },
    });
    const message = query("#reset-message").textContent ?? "";
    expect(message).toContain("rain@example.com");
    expect(message).toMatch(/pass it on|send them/i);
  });

  it("explains a refused reset in words", async () => {
    await openMembers();
    routes["POST /api/members/u-rain/password"] = () => ({
      status: 400,
      body: { code: "INVALID_REQUEST", message: "A password must be at least 12 characters.", details: { field: "newPassword", minLength: 12 } },
    });

    resetRain("a-fresh-start-password");
    await settle();

    const message = query("#reset-message");
    expect(message.textContent).toContain("12 characters");
    expect(message.classList.contains("error")).toBe(true);
  });
});
