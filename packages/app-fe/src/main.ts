import {
  ApiError,
  api,
  type CampaignView,
  type CatalogItem,
  type CharacterDetail,
  type CharacterOption,
  type CharacterOptions,
  type CharacterSummary,
  type DowntimeType,
  type DowntimeTypeField,
  type EditCampaignRequest,
  type LocationSummary,
  type MeView,
} from "./api.js";

import {
  importShadowdarklings,
  looksLikeShadowdarklings,
  type ImportedCharacter,
} from "./shadowdarklings.js";

import {
  ABILITIES,
  abilityModifier,
  abilityScore,
  carryCapacity,
  readGear,
  slotsUsed,
  type GearEntry,
} from "./gear.js";

import { renderAccountPage } from "./account.js";
import { bindMembersSection, renderMembersSection } from "./admin-members.js";
import { bindStatusPanel, renderStatusPanel } from "./character-status.js";
import { errorMessage, escapeHtml } from "./text.js";

const SESSION_KEY = "west-wiki.session-id";
const MIN_ABILITY_SCORE = 1;
const MAX_ABILITY_SCORE = 20;

function requireAppRoot(): HTMLElement {
  const element = document.querySelector<HTMLElement>("#app");
  if (!element) {
    throw new Error("West Wiki root element was not found.");
  }
  return element;
}

const app = requireAppRoot();

function parseGameData(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new TypeError("Character game data must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function renderLanding(message?: string): void {
  app.innerHTML = `
    <header class="site-header">
      <div>
        <p class="eyebrow">A living West Marches campaign</p>
        <h1>West Wiki</h1>
      </div>
    </header>

    <main class="landing-shell">
      <section class="hero">
        <div class="hero-art">
          <img
            src="/assets/western_reaches_ks.jpg"
            alt="Fantasy landscape art for the Western Reaches campaign"
          />
        </div>
        <div class="hero-copy-wrap">
          <p class="eyebrow">The Western Reaches</p>
          <p class="hero-copy">
            Explore dangerous places. Organize expeditions. Leave your mark on a
            world that remembers what happened.
          </p>
        </div>
      </section>

      <section class="panel login-panel" aria-labelledby="login-heading">
        <p class="eyebrow">Returning adventurer</p>
        <h2 id="login-heading">Log in</h2>
        ${message ? `<p class="notice error">${escapeHtml(message)}</p>` : ""}
        <form id="login-form">
          <label>
            Email
            <input id="email" name="email" type="email" autocomplete="username" required />
          </label>
          <label>
            Password
            <input
              id="password"
              name="password"
              type="password"
              autocomplete="current-password"
              required
            />
          </label>
          <button type="submit">Enter the campaign</button>
        </form>
      </section>

      <section class="panel guest-panel" aria-labelledby="guest-heading">
        <p class="eyebrow">Passing through?</p>
        <h2 id="guest-heading">Browse a campaign</h2>
        <p>
          Anonymous campaign browsing will live here. For the MVP, we are
          proving the authenticated journey first.
        </p>
        <button type="button" disabled>Browse public campaigns — coming soon</button>
      </section>
    </main>
  `;

  const form = document.querySelector<HTMLFormElement>("#login-form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleLogin(form);
  });
}

async function handleLogin(form: HTMLFormElement): Promise<void> {
  const emailInput = form.elements.namedItem("email");
  const passwordInput = form.elements.namedItem("password");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  if (!(emailInput instanceof HTMLInputElement) || !(passwordInput instanceof HTMLInputElement)) {
    return;
  }

  submit?.setAttribute("disabled", "true");
  if (submit) submit.textContent = "Opening the gate…";

  try {
    const result = await api.login(emailInput.value, passwordInput.value);
    sessionStorage.setItem(SESSION_KEY, result.sessionId);
    await loadDashboard(result.sessionId);
  } catch (error) {
    renderLanding(errorMessage(error));
  }
}

async function loadDashboard(sessionId: string): Promise<void> {
  app.innerHTML = `
    <main class="loading-shell" aria-live="polite">
      <p class="eyebrow">West Wiki</p>
      <h1>Opening the campaign ledger…</h1>
    </main>
  `;

  try {
    const [campaign, characters, me] = await Promise.all([
      api.getCampaign(sessionId),
      api.getCharacters(sessionId),
      api.getMe(sessionId),
    ]);
    renderDashboard(sessionId, campaign, characters, me);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      sessionStorage.removeItem(SESSION_KEY);
      renderLanding("Your campaign session has ended. Please log in again.");
      return;
    }

    app.innerHTML = `
      <main class="loading-shell">
        <p class="eyebrow">West Wiki</p>
        <h1>We could not open the campaign.</h1>
        <p class="notice error">${escapeHtml(errorMessage(error))}</p>
        <button id="return-to-login" type="button">Return to login</button>
      </main>
    `;
    document.querySelector("#return-to-login")?.addEventListener("click", () => {
      sessionStorage.removeItem(SESSION_KEY);
      renderLanding();
    });
  }
}

/**
 * Where a character is, in words.
 *
 * Three states, not two. Nowhere is a draft who has not entered play.
 * Somewhere undisclosed is a character standing in a place this viewer may not
 * see - saying "not yet in the campaign" there would be a lie, and naming the
 * place would defeat the point (ADR 006 Amendments, #169).
 */
function whereabouts(current: CharacterSummary["currentLocation"]): string {
  if (current === undefined) return "Not yet in the campaign";
  return current.disclosed ? current.entity.name : "Somewhere unknown to you";
}

/** The place's name, only when the viewer may be told it. */
function placeName(current: CharacterSummary["currentLocation"]): string | undefined {
  return current?.disclosed === true ? current.entity.name : undefined;
}

function renderDashboard(
  sessionId: string,
  campaign: CampaignView,
  characters: CharacterSummary[],
  me: MeView,
): void {
  const characterCards =
    characters.length === 0
      ? `<p class="empty-state">You do not have any characters yet.</p>`
      : characters
          .map((character) => {
            const location = whereabouts(character.currentLocation);
            return `
              <button
                class="character-card"
                type="button"
                data-character-id="${escapeHtml(character.id)}"
              >
                <div>
                  <p class="status">${escapeHtml(character.lifecycleStatus)}</p>
                  <h3>${escapeHtml(character.name)}</h3>
                  <p>${escapeHtml(location)}</p>
                </div>
                <span class="character-action">Open →</span>
              </button>
            `;
          })
          .join("");

  app.innerHTML = `
    <header class="site-header dashboard-header">
      <div>
        <p class="eyebrow">Current campaign</p>
        <h1>${escapeHtml(campaign.name)}</h1>
      </div>
      <div class="header-actions">
        ${me.role === "ADMINISTRATOR" ? `<button id="open-admin" class="secondary" type="button">Administration</button>` : ""}
        <button id="open-account" class="secondary" type="button">Change password</button>
        <button id="logout" class="secondary" type="button">Log out</button>
      </div>
    </header>

    <main class="dashboard-shell">
      <section>
        <div class="section-heading">
          <div>
            <p class="eyebrow">${escapeHtml(campaign.gameSystem)}</p>
            <h2>My characters</h2>
          </div>
          <button id="create-character" type="button">+ Create character</button>
        </div>
        <div class="character-grid">
          ${characterCards}
        </div>
      </section>
    </main>
  `;

  document.querySelector("#open-admin")?.addEventListener("click", () => {
    void loadAdmin(sessionId);
  });

  document.querySelector("#open-account")?.addEventListener("click", () => {
    renderAccountPage(app, sessionId, {
      back: (current) => void loadDashboard(current),
      replaceSession: (replacement) => {
        sessionStorage.setItem(SESSION_KEY, replacement);
      },
    });
  });

  document.querySelector("#logout")?.addEventListener("click", () => {
    sessionStorage.removeItem(SESSION_KEY);
    renderLanding();
  });

  document.querySelector("#create-character")?.addEventListener("click", () => {
    renderCreateDraft(sessionId);
  });

  document.querySelectorAll<HTMLElement>("[data-character-id]").forEach((element) => {
    element.addEventListener("click", () => {
      const characterId = element.dataset.characterId;
      if (characterId) {
        void loadCharacter(sessionId, characterId);
      }
    });
  });
}

function renderCreateDraft(sessionId: string, message?: string): void {
  app.innerHTML = `
    <header class="site-header">
      <div>
        <p class="eyebrow">Character workshop</p>
        <h1>Create a draft</h1>
      </div>
      <button id="back-to-dashboard" class="secondary" type="button">← My characters</button>
    </header>

    <main class="editor-shell">
      <section class="panel editor-panel">
        <p>
          Drafts are intentionally permissive. Give the character a name and optionally
          seed their Shadowdark data as JSON; strict validation happens when the character
          is activated.
        </p>
        ${message ? `<p class="notice error">${escapeHtml(message)}</p>` : ""}
        <form id="create-character-form">
          <label>
            Character name
            <input name="name" type="text" required autofocus />
          </label>
          <label>
            Game data
            <textarea name="gameData" rows="18" spellcheck="false">{}</textarea>
          </label>
          <div class="form-actions">
            <button type="submit">Create draft</button>
            <button id="cancel-create" class="secondary" type="button">Cancel</button>
          </div>
        </form>
      </section>
    </main>
  `;

  const back = (): void => {
    void loadDashboard(sessionId);
  };
  document.querySelector("#back-to-dashboard")?.addEventListener("click", back);
  document.querySelector("#cancel-create")?.addEventListener("click", back);

  const form = document.querySelector<HTMLFormElement>("#create-character-form");
  if (form) bindPastedExport(form);
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleCreateDraft(sessionId, form);
  });
}

/**
 * Name a character from the export the moment it is pasted.
 *
 * The export carries the name the player already chose on shadowdarklings, and
 * the name field is required, so without this they type it twice. A name they
 * have already typed is never overwritten.
 */
function bindPastedExport(form: HTMLFormElement): void {
  const nameInput = form.elements.namedItem("name");
  const dataInput = form.elements.namedItem("gameData");
  if (!(nameInput instanceof HTMLInputElement) || !(dataInput instanceof HTMLTextAreaElement)) {
    return;
  }

  dataInput.addEventListener("input", () => {
    if (nameInput.value.trim() !== "") return;
    const exported = readExport(dataInput.value);
    if (exported !== undefined && typeof exported.name === "string") {
      nameInput.value = exported.name;
    }
  });
}

/** The pasted text as a shadowdarklings export, or nothing. Never throws. */
function readExport(value: string): Record<string, unknown> | undefined {
  try {
    const parsed = parseGameData(value);
    return looksLikeShadowdarklings(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function handleCreateDraft(sessionId: string, form: HTMLFormElement): Promise<void> {
  const nameInput = form.elements.namedItem("name");
  const gameDataInput = form.elements.namedItem("gameData");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  if (!(nameInput instanceof HTMLInputElement) || !(gameDataInput instanceof HTMLTextAreaElement)) {
    return;
  }

  try {
    const parsed = parseGameData(gameDataInput.value);
    submit?.setAttribute("disabled", "true");
    if (submit) submit.textContent = "Creating draft…";

    const imported = looksLikeShadowdarklings(parsed)
      ? importShadowdarklings(parsed, await itemCatalog())
      : undefined;
    const gameData = imported?.gameData ?? parsed;
    const name = nameInput.value.trim() === "" ? (imported?.name ?? "") : nameInput.value;

    const result = await api.createCharacter(sessionId, name, gameData);
    renderCharacterEditor(sessionId, result.character, draftMessage(imported));
  } catch (error) {
    const message =
      error instanceof SyntaxError
        ? "Game data is not valid JSON."
        : error instanceof TypeError
          ? error.message
          : errorMessage(error);
    renderCreateDraft(sessionId, message);
  }
}

/**
 * The catalog, or an empty one.
 *
 * An import without it still counts slots correctly - the export states each
 * stack's slot cost, which the importer reshapes - but the rows carry no
 * catalog reference and no `firstFree`. Better than refusing the import.
 */
async function itemCatalog(): Promise<CatalogItem[]> {
  try {
    return (await api.listItems()).items;
  } catch {
    return [];
  }
}

function draftMessage(imported: ImportedCharacter | undefined): string {
  return imported === undefined ? "Draft created." : `Draft created. ${imported.notes.join(" ")}`;
}

/**
 * The Administrator area.
 *
 * One area with sections rather than a page per concern: #110's accounts and
 * members is the same audience under the same permission rule, and adds a
 * section here. Downtime types join it if app ADR 007 (#112) is accepted.
 *
 * The entry is hidden below ADMINISTRATOR, which is a courtesy and not a
 * control - every route refuses on its own.
 */
async function loadAdmin(sessionId: string, message?: string, kind = "success"): Promise<void> {
  try {
    const [campaign, settlements] = await Promise.all([
      api.getCampaign(sessionId),
      api.listStartingLocations(sessionId),
    ]);
    renderAdmin(sessionId, campaign, settlements, message, kind);
  } catch (error) {
    renderAdmin(
      sessionId,
      await api.getCampaign(sessionId),
      [],
      errorMessage(error),
      "error",
    );
  }
}

function renderAdmin(
  sessionId: string,
  campaign: CampaignView,
  settlements: LocationSummary[],
  message?: string,
  kind = "success",
): void {
  const chosen = new Set(campaign.characterRules.startingLocationIds ?? []);
  const settlementBoxes = settlements
    .map(
      (settlement) => `
        <label class="checkbox">
          <input name="startingLocationIds" type="checkbox" value="${escapeHtml(settlement.id)}"
                 ${chosen.has(settlement.id) ? "checked" : ""} />
          ${escapeHtml(settlement.name)}
        </label>`,
    )
    .join("");

  app.innerHTML = `
    <header class="site-header dashboard-header">
      <div>
        <p class="eyebrow">Administration</p>
        <h1>${escapeHtml(campaign.name)}</h1>
      </div>
      <button id="back-to-dashboard" class="secondary" type="button">← My characters</button>
    </header>

    <main class="editor-shell">
      ${message ? `<p class="notice ${kind}">${escapeHtml(message)}</p>` : ""}
      <section class="panel editor-panel">
        <p class="eyebrow">Campaign settings</p>
        <form id="campaign-settings-form">
          <label class="field-wide">
            Campaign name
            <input name="name" type="text" value="${escapeHtml(campaign.name)}" required />
          </label>

          <div class="two-column">
            <label>
              Active characters per player
              <input name="maxRosterSize" type="number" min="1"
                     value="${campaign.characterRules.maxRosterSize}" />
            </label>
            <label>
              Activation
              <select name="activationPolicy">
                ${["AUTOMATIC", "GM_APPROVAL"]
                  .map(
                    (policy) =>
                      `<option value="${policy}"${policy === campaign.characterRules.activationPolicy ? " selected" : ""}>${policy === "AUTOMATIC" ? "Automatic" : "GM approval"}</option>`,
                  )
                  .join("")}
              </select>
            </label>
            <label>
              Downtime activities between expeditions
              <input name="maxActivitiesBetweenExpeditions" type="number" min="0"
                     value="${campaign.downtimeRules.maxActivitiesBetweenExpeditions}" />
            </label>
            <label>
              Travel duration (days)
              <input name="travelDurationDays" type="number" min="1"
                     value="${campaign.travelRules.durationDays}" />
            </label>
          </div>

          <fieldset class="checkbox-set">
            <legend>Starting settlements</legend>
            ${settlementBoxes || `<p class="empty-state">This campaign has no settlements yet.</p>`}
          </fieldset>

          <fieldset class="downtime-set">
            <legend>Downtime activities</legend>
            <p class="hint">
              What a player may schedule. Travel and expeditions are not listed: the rules behind
              them are the application's, not the campaign's.
            </p>
            <div id="downtime-types">
              ${campaign.downtimeRules.types.map(renderDowntimeType).join("")}
            </div>
            <button id="add-downtime-type" class="secondary" type="button">+ Add activity</button>
          </fieldset>

          <div class="form-actions">
            <button type="submit">Save settings</button>
          </div>
        </form>
      </section>

      ${renderMembersSection()}
    </main>
  `;
  bindMembersSection(sessionId);

  document.querySelector("#back-to-dashboard")?.addEventListener("click", () => {
    void loadDashboard(sessionId);
  });

  const form = document.querySelector<HTMLFormElement>("#campaign-settings-form");
  if (form) bindDowntimeTypes(form);
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleSaveSettings(sessionId, campaign, form);
  });
}

/** Add and remove activities and their details, without a round trip. */
function bindDowntimeTypes(form: HTMLFormElement): void {
  form.addEventListener("click", (event) => {
    const target = event.target as Element;

    if (target.closest("#add-downtime-type")) {
      form.querySelector("#downtime-types")?.insertAdjacentHTML(
        "beforeend",
        renderDowntimeType({
          id: "",
          name: "",
          description: "",
          usesAllowance: true,
          withdrawn: false,
          fields: [],
        }),
      );
      return;
    }

    const addField = target.closest("[data-add-field]");
    if (addField) {
      addField
        .closest("[data-downtime-type]")
        ?.querySelector(".downtime-fields")
        ?.insertAdjacentHTML(
          "beforeend",
          renderDowntimeField({ key: "", label: "", required: false }),
        );
      return;
    }

    if (target.closest("[data-remove-field]")) {
      target.closest("[data-downtime-field]")?.remove();
    }
  });
}

/**
 * Save only what changed.
 *
 * A patch of the whole form would overwrite a setting another Administrator
 * changed between this page loading and the save, and would send a
 * startingLocationIds list identical to the one already stored on every save.
 */
async function handleSaveSettings(
  sessionId: string,
  campaign: CampaignView,
  form: HTMLFormElement,
): Promise<void> {
  const values = new FormData(form);
  const patch: EditCampaignRequest = {};

  const name = formString(values, "name");
  if (name !== campaign.name) patch.name = name;

  const characterRules: EditCampaignRequest["characterRules"] = {};
  const rosterSize = formNumber(values, "maxRosterSize");
  if (rosterSize !== campaign.characterRules.maxRosterSize) {
    characterRules.maxRosterSize = rosterSize;
  }
  const policy = formString(values, "activationPolicy");
  if (policy !== campaign.characterRules.activationPolicy) {
    characterRules.activationPolicy = policy as CampaignView["characterRules"]["activationPolicy"];
  }
  const startingLocationIds = values.getAll("startingLocationIds").map(String);
  if (!sameMembers(startingLocationIds, campaign.characterRules.startingLocationIds ?? [])) {
    characterRules.startingLocationIds = startingLocationIds;
  }
  if (Object.keys(characterRules).length > 0) patch.characterRules = characterRules;

  const activities = formNumber(values, "maxActivitiesBetweenExpeditions");
  if (activities !== campaign.downtimeRules.maxActivitiesBetweenExpeditions) {
    patch.downtimeRules = { maxActivitiesBetweenExpeditions: activities };
  }

  const durationDays = formNumber(values, "travelDurationDays");
  if (durationDays !== campaign.travelRules.durationDays) {
    patch.travelRules = { durationDays };
  }

  // Sent whole, never merged: the route replaces the list, and a list has no
  // stable key to patch against (#112).
  const types = downtimeTypesFrom(form);
  if (JSON.stringify(types) !== JSON.stringify(campaign.downtimeRules.types)) {
    patch.downtimeRules = { ...patch.downtimeRules, types };
  }

  if (Object.keys(patch).length === 0) {
    void loadAdmin(sessionId, "Nothing to save - no setting changed.");
    return;
  }

  try {
    await api.editCampaign(sessionId, patch);
    void loadAdmin(sessionId, "Settings saved.");
  } catch (error) {
    void loadAdmin(sessionId, errorMessage(error), "error");
  }
}

/** Same ids, order disregarded: a checkbox list has no meaningful order. */
function sameMembers(a: string[], b: string[]): boolean {
  return a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
}

/**
 * One configured activity.
 *
 * A withdrawn one is marked rather than hidden: it stays in the list, keeps
 * every commitment that used it, and an Administrator needs to see it to
 * restore it (app ADR 007).
 *
 * The id is shown but never editable. It is the stable key a commitment
 * records, so renaming an activity must not move it.
 */
function renderDowntimeType(type: DowntimeType): string {
  return `
    <div class="downtime-type${type.withdrawn ? " withdrawn" : ""}" data-downtime-type="${escapeHtml(type.id)}">
      <input name="downtimeId" type="hidden" value="${escapeHtml(type.id)}" />
      <div class="downtime-head">
        <label>
          Name
          <input name="downtimeName" type="text" value="${escapeHtml(type.name)}" />
        </label>
        <label>
          Description
          <input name="downtimeDescription" type="text" value="${escapeHtml(type.description)}" />
        </label>
      </div>
      <div class="downtime-flags">
        <label class="checkbox">
          <input name="downtimeUsesAllowance" type="checkbox" ${type.usesAllowance ? "checked" : ""} />
          Uses a downtime allowance
        </label>
        <label class="checkbox">
          <input name="downtimeWithdrawn" type="checkbox" ${type.withdrawn ? "checked" : ""} />
          Withdrawn
        </label>
        <span class="downtime-id">${escapeHtml(type.id)}</span>
      </div>
      <div class="downtime-fields">
        ${
          type.fields.length > 0
            ? `<div class="downtime-field downtime-field-headers" aria-hidden="true">
                 <span>Key</span><span>What the player is asked</span><span></span><span></span>
               </div>`
            : ""
        }
        ${type.fields.map(renderDowntimeField).join("")}
      </div>
      <button class="secondary small" type="button" data-add-field>+ Add a detail</button>
    </div>
  `;
}

/** One detail a player must give when scheduling this activity. */
function renderDowntimeField(field: DowntimeTypeField): string {
  return `
    <div class="downtime-field" data-downtime-field>
      <input name="downtimeFieldKey" type="text" value="${escapeHtml(field.key)}" aria-label="Key" placeholder="key" />
      <input name="downtimeFieldLabel" type="text" value="${escapeHtml(field.label)}" aria-label="Label" placeholder="What the player is asked" />
      <label class="checkbox">
        <input name="downtimeFieldRequired" type="checkbox" ${field.required ? "checked" : ""} />
        Required
      </label>
      <button class="gear-remove" type="button" data-remove-field aria-label="Remove detail">×</button>
    </div>
  `;
}

/**
 * An id for a newly added activity, from its name.
 *
 * Derived once, when the activity is saved, and never again: the id is what a
 * commitment records, so renaming must not move it. An Administrator never
 * types one.
 */
function downtimeIdFrom(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** The activities as the form now holds them. */
function downtimeTypesFrom(form: HTMLFormElement): DowntimeType[] {
  return Array.from(form.querySelectorAll<HTMLElement>("[data-downtime-type]")).flatMap((block) => {
    const value = (name: string) =>
      block.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? "";
    const checked = (name: string) =>
      block.querySelector<HTMLInputElement>(`[name="${name}"]`)?.checked === true;

    const name = value("downtimeName").trim();
    if (name === "") return [];
    const id = value("downtimeId") === "" ? downtimeIdFrom(name) : value("downtimeId");

    const fields = Array.from(block.querySelectorAll<HTMLElement>("[data-downtime-field]")).flatMap(
      (row) => {
        const field = (fieldName: string) =>
          row.querySelector<HTMLInputElement>(`[name="${fieldName}"]`);
        const key = field("downtimeFieldKey")?.value.trim() ?? "";
        if (key === "") return [];
        return [
          {
            key,
            label: field("downtimeFieldLabel")?.value.trim() ?? key,
            required: field("downtimeFieldRequired")?.checked === true,
          },
        ];
      },
    );

    return [
      {
        id,
        name,
        description: value("downtimeDescription").trim(),
        usesAllowance: checked("downtimeUsesAllowance"),
        withdrawn: checked("downtimeWithdrawn"),
        fields,
      },
    ];
  });
}

async function loadCharacter(sessionId: string, characterId: string): Promise<void> {
  app.innerHTML = `
    <main class="loading-shell" aria-live="polite">
      <p class="eyebrow">Character ledger</p>
      <h1>Opening character…</h1>
    </main>
  `;

  try {
    const character = await api.getCharacter(sessionId, characterId);
    renderCharacterEditor(sessionId, character);
  } catch (error) {
    app.innerHTML = `
      <main class="loading-shell">
        <p class="eyebrow">Character ledger</p>
        <h1>We could not open that character.</h1>
        <p class="notice error">${escapeHtml(errorMessage(error))}</p>
        <button id="back-to-dashboard" type="button">Return to my characters</button>
      </main>
    `;
    document.querySelector("#back-to-dashboard")?.addEventListener("click", () => {
      void loadDashboard(sessionId);
    });
  }
}


function getString(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}

function getNumber(data: Record<string, unknown>, key: string, fallback = 0): number {
  const value = data[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function getRecord(data: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = data[key];
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function getStringArray(data: Record<string, unknown>, key: string): string[] {
  const value = data[key];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function shadowdarkModifier(score: number): string {
  const modifier = abilityModifier(score);
  return modifier >= 0 ? `+${modifier}` : String(modifier);
}

function renderStatInput(
  key: string,
  label: string,
  score: number,
  editable: boolean,
): string {
  const stepButton = (step: number, action: string, symbol: string): string =>
    editable
      ? `<button class="stat-step" type="button" data-stat-step="${step}" aria-label="${action} ${label}">${symbol}</button>`
      : "";
  return `
    <div class="stat-card">
      <label class="stat-label" for="stat-${key}">${label}</label>
      <div class="stat-stepper">
        ${stepButton(-1, "Decrease", "−")}
        <input
          id="stat-${key}"
          name="${key}"
          type="number"
          min="${MIN_ABILITY_SCORE}"
          max="${MAX_ABILITY_SCORE}"
          value="${score}"
          data-stat="${key}"
          ${editable ? "" : "disabled"}
        />
        ${stepButton(1, "Increase", "+")}
      </div>
      <span class="stat-mod" data-stat-mod="${key}">${shadowdarkModifier(score)}</span>
    </div>
  `;
}

/**
 * Wire the ability-score steppers: − and + move a score by one within its
 * range, and the modifier follows the score however it was changed.
 */
function bindStatSteppers(form: HTMLFormElement): void {
  form.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-stat-step]");
    const input = button?.parentElement?.querySelector<HTMLInputElement>("input[data-stat]");
    if (!button || !input) return;
    const stepped = (Number(input.value) || MIN_ABILITY_SCORE) + Number(button.dataset.statStep);
    input.value = String(Math.min(MAX_ABILITY_SCORE, Math.max(MIN_ABILITY_SCORE, stepped)));
    // Setting .value fires nothing, so anything else watching the form - the
    // carrying-capacity readout, for one - would show a stale number until the
    // next keystroke. Announce the change rather than updating one listener by
    // hand.
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  form.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.dataset.stat !== undefined) refreshStatModifier(form, input);
  });
}

/**
 * One carried item. Repeated field names let FormData read the list back with
 * getAll, so the rows need no index and removing one leaves no gap. The hidden
 * fields carry what the player does not edit: where the item came from, and
 * whether the first costs no slot.
 */
function renderGearRow(entry: GearEntry, editable: boolean): string {
  const off = editable ? "" : "disabled";
  return `
    <div class="gear-row" data-gear-row>
      <input name="gearName" type="text" value="${escapeHtml(entry.name)}" placeholder="Item" aria-label="Item name" ${off} />
      <input name="gearQuantity" type="number" min="0" value="${entry.quantity}" aria-label="Quantity" ${off} />
      <input name="gearSlots" type="number" min="0" value="${entry.slots}" aria-label="Slots each" ${off} />
      <input name="gearPerSlot" type="number" min="1" value="${entry.perSlot}" aria-label="How many share a slot" ${off} />
      <input name="gearCatalogId" type="hidden" value="${escapeHtml(entry.catalogId ?? "")}" />
      <input name="gearFirstFree" type="hidden" value="${entry.firstFree === true ? "true" : ""}" />
      ${editable ? '<button class="gear-remove secondary" type="button" data-gear-remove aria-label="Remove item">\u00d7</button>' : ""}
    </div>
  `;
}

/** The gear rows as entries, in the order they appear. */
function gearFromForm(form: HTMLFormElement): GearEntry[] {
  return Array.from(form.querySelectorAll<HTMLElement>("[data-gear-row]")).flatMap((row) => {
    const field = (name: string) =>
      row.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? "";
    const name = field("gearName").trim();
    if (name === "") return [];

    const entry: GearEntry = {
      name,
      quantity: Number(field("gearQuantity")) || 0,
      slots: Number(field("gearSlots")) || 0,
      perSlot: Number(field("gearPerSlot")) || 1,
    };
    if (field("gearFirstFree") === "true") entry.firstFree = true;
    const catalogId = field("gearCatalogId");
    if (catalogId !== "") entry.catalogId = catalogId;
    return [entry];
  });
}

/** The catalog names offered to search, narrowed to one category if chosen. */
function fillCatalogList(
  form: HTMLFormElement,
  catalog: readonly CatalogItem[],
  category: string,
): void {
  const list = form.querySelector<HTMLElement>("#gear-catalog");
  if (!list) return;
  list.innerHTML = catalog
    .filter((item) => category === "" || item.category === category)
    .map((item) => `<option value="${escapeHtml(item.name)}"></option>`)
    .join("");
}

/**
 * What adding `typed` should put on the sheet.
 *
 * A name the catalog knows is copied from it, mechanics and reference both; a
 * kit becomes its contents rather than one lump, because a character carries
 * seven things, not a bundle. Anything else is a plain one-slot item, which is
 * how a custom item is added - there is no separate mode to choose.
 */
function entriesFor(typed: string, catalog: readonly CatalogItem[]): GearEntry[] {
  const name = typed.trim();
  if (name === "") return [{ name: "", quantity: 1, slots: 1, perSlot: 1 }];

  const match = catalog.find(
    (item) => item.name.toLowerCase() === name.toLowerCase(),
  );
  if (!match) return [{ name, quantity: 1, slots: 1, perSlot: 1 }];

  if (match.kit) {
    return match.kit.contents.flatMap((content) => {
      const part = catalog.find((item) => item.id === content.itemId);
      return part ? [entryFrom(part, content.quantity)] : [];
    });
  }
  return [entryFrom(match, 1)];
}

/** A catalog entry copied onto a character, self-contained per ADR 008. */
function entryFrom(item: CatalogItem, quantity: number): GearEntry {
  const entry: GearEntry = {
    name: item.name,
    quantity,
    slots: item.slots,
    perSlot: item.perSlot,
    catalogId: item.id,
  };
  if (item.firstFree === true) entry.firstFree = true;
  return entry;
}

/** The sheet fields whose values the rules close off. */
const OPTION_FIELDS = ["ancestry", "class", "alignment"] as const;

type OptionField = (typeof OPTION_FIELDS)[number];

const OPTION_LISTS: Record<OptionField, (options: CharacterOptions) => readonly CharacterOption[]> =
  {
    ancestry: (options) => options.ancestries,
    class: (options) => options.classes,
    alignment: (options) => options.alignments,
  };

/** How a refusal or a flag names each field's options: "one of the game's classes". */
const OPTION_NOUNS: Record<OptionField, string> = {
  ancestry: "ancestries",
  class: "classes",
  alignment: "alignments",
};

function isOptionField(field: string): field is OptionField {
  return (OPTION_FIELDS as readonly string[]).includes(field);
}

/** The offered name a stored value stands for, ignoring case and spacing (#209). */
function matchOption(stored: string, names: readonly string[]): string | undefined {
  const wanted = stored.trim().toLowerCase();
  return names.find((name) => name.toLowerCase() === wanted);
}

/** "“Sea Wolf” isn't one of the game's classes." */
function unlistedSentence(field: OptionField, value: string): string {
  return `\u201c${value}\u201d isn't one of the game's ${OPTION_NOUNS[field]}.`;
}

/**
 * Flag a dropdown whose value is not one of the game's options. The draft may
 * keep it while being edited, but activation will refuse it (#211).
 */
function flagUnlistedOption(
  field: OptionField,
  select: HTMLSelectElement,
  offered: readonly CharacterOption[],
): void {
  document.querySelector(`#unlisted-${field}`)?.remove();
  const value = select.value;
  const names = offered.map((option) => option.name);
  if (value === "" || matchOption(value, names) !== undefined) return;

  const note = document.createElement("small");
  note.id = `unlisted-${field}`;
  note.className = "unlisted-note";
  note.textContent = `${unlistedSentence(field, value)} Choose one before activating.`;
  select.insertAdjacentElement("afterend", note);
}

/**
 * One dropdown's options.
 *
 * Rendered with the character's stored value before the served options arrive,
 * and again once they do. A stored value the options do not contain is kept and
 * stays selected: characters predate these dropdowns and hold free text, a
 * regional class is not served at all yet (#61), and defaulting to the first
 * option would quietly rewrite either on the next save. The empty option is
 * always offered so a field can be left unset.
 *
 * A stored value that differs from an offered name only in case or spacing
 * ("fighter") is that option, not an unrecognised one: the offered spelling is
 * selected, and saving corrects the record (#209).
 */
function renderOptions(stored: string, offered: readonly CharacterOption[]): string {
  const names = offered.map((option) => option.name);
  const match = matchOption(stored, names);
  const current = match ?? stored;
  const unrecognised = stored !== "" && match === undefined ? [stored] : [];
  return ["", ...unrecognised, ...names]
    .map((name) => {
      const selected = name === current ? " selected" : "";
      const label = name === "" ? "\u2014" : escapeHtml(name);
      return `<option value="${escapeHtml(name)}"${selected}>${label}</option>`;
    })
    .join("");
}

/**
 * Fill the sheet's dropdowns from the game system's served definitions.
 *
 * Like the item catalog, these are reference data the sheet asks for without a
 * session, and like the catalog a failure must not cost the fields: the stored
 * values are already rendered, so an unanswered request leaves the sheet
 * showing and saving exactly what the character had.
 */
function bindCharacterOptions(form: HTMLFormElement): void {
  const fields = OPTION_FIELDS.flatMap((field) => {
    const select = form.querySelector<HTMLSelectElement>(`select[name="${field}"]`);
    return select ? [{ field, select, stored: select.value }] : [];
  });
  if (fields.length === 0) return;

  void api
    .listCharacterOptions()
    .then((options) => {
      for (const { field, select, stored } of fields) {
        const offered = OPTION_LISTS[field](options);
        select.innerHTML = renderOptions(stored, offered);
        flagUnlistedOption(field, select, offered);
        select.addEventListener("change", () => {
          flagUnlistedOption(field, select, offered);
        });
      }
    })
    .catch(() => {
      /* the sheet keeps the values the character already had */
    });
}

/**
 * Keep "slots used / capacity" true as the sheet is edited.
 *
 * Capacity depends on Strength, Constitution and class, which are edited on
 * the same form, so this listens to the whole form rather than to the gear
 * rows alone. Over capacity is marked, never blocked: magic items and GM
 * rulings bend the rules (ADR 008).
 */
function bindGear(form: HTMLFormElement, gameData: Record<string, unknown>): void {
  let catalog: CatalogItem[] = [];
  const rows = form.querySelector<HTMLElement>("#gear-rows");
  const readout = form.querySelector<HTMLElement>("#gear-slots");
  if (!rows || !readout) return;

  const recount = (): void => {
    const capacity = carryCapacity({
      ...gameData,
      class: form.querySelector<HTMLSelectElement>('[name="class"]')?.value ?? gameData.class,
      stats: Object.fromEntries(
        ABILITIES.map((ability) => [
          ability,
          Number(form.querySelector<HTMLInputElement>(`[name="${ability}"]`)?.value) || 0,
        ]),
      ),
    });
    const used = slotsUsed(gearFromForm(form), {
      coins: {
        gp: Number(form.querySelector<HTMLInputElement>('[name="gp"]')?.value) || 0,
        sp: Number(form.querySelector<HTMLInputElement>('[name="sp"]')?.value) || 0,
        cp: Number(form.querySelector<HTMLInputElement>('[name="cp"]')?.value) || 0,
      },
    });
    readout.textContent = `${used} / ${capacity} slots`;
    readout.classList.toggle("over-capacity", used > capacity);
  };

  form.addEventListener("input", recount);
  form.addEventListener("click", (event) => {
    const target = event.target as Element;
    if (target.closest("[data-gear-remove]")) {
      target.closest("[data-gear-row]")?.remove();
      recount();
      return;
    }
    if (target.closest("#add-gear")) {
      const search = form.querySelector<HTMLInputElement>("#gear-search");
      for (const entry of entriesFor(search?.value ?? "", catalog)) {
        rows.insertAdjacentHTML("beforeend", renderGearRow(entry, true));
      }
      if (search) search.value = "";
      recount();
    }
  });

  const category = form.querySelector<HTMLSelectElement>("#gear-category");
  category?.addEventListener("change", () => fillCatalogList(form, catalog, category.value));

  // The catalog is a convenience, not a prerequisite: the sheet works without
  // it, so a failure here only costs the search list. It is also the one
  // request that needs no session (#120).
  void api
    .listItems()
    .then((loaded) => {
      catalog = loaded.items;
      fillCatalogList(form, catalog, category?.value ?? "");
    })
    .catch(() => {
      /* the sheet still takes items typed by hand */
    });

  recount();
}

function refreshStatModifier(form: HTMLFormElement, input: HTMLInputElement): void {
  const modifier = form.querySelector(`[data-stat-mod="${input.dataset.stat ?? ""}"]`);
  if (modifier) modifier.textContent = shadowdarkModifier(Number(input.value));
}

function renderCharacterEditor(
  sessionId: string,
  character: CharacterDetail,
  message?: string,
  messageKind: "success" | "error" = "success",
): void {
  const editable = character.lifecycleStatus === "DRAFT";
  const data = character.gameData;
  const hp = getRecord(data, "hp");
  const coins = getRecord(data, "coins");

  app.innerHTML = `
    <header class="site-header">
      <div>
        <p class="eyebrow">${escapeHtml(character.lifecycleStatus)} character</p>
        <h1>${escapeHtml(character.name)}</h1>
      </div>
      <button id="back-to-dashboard" class="secondary" type="button">← My characters</button>
    </header>

    <main class="editor-shell character-sheet">
      ${message ? `<p class="notice ${messageKind}">${escapeHtml(message)}</p>` : ""}
      ${editable ? renderActivationPanel(character) : renderStatusPanel(character)}

      <form id="edit-character-form">
        <section class="sheet-section panel">
          <div class="section-heading compact">
            <div>
              <p class="eyebrow">Identity</p>
              <h2>Character</h2>
            </div>
            <span class="status-pill">${escapeHtml(character.lifecycleStatus)}</span>
          </div>

          <div class="identity-grid">
            <label class="field-wide">
              Character name
              <input name="name" type="text" value="${escapeHtml(character.name)}" ${editable ? "" : "disabled"} required />
            </label>
            <label>
              Ancestry
              <select name="ancestry" ${editable ? "" : "disabled"}>
                ${renderOptions(getString(data, "ancestry"), [])}
              </select>
            </label>
            <label>
              Class
              <select name="class" ${editable ? "" : "disabled"}>
                ${renderOptions(getString(data, "class"), [])}
              </select>
            </label>
            <label>
              Level
              <input name="level" type="number" min="1" value="${getNumber(data, "level", 1)}" ${editable ? "" : "disabled"} />
            </label>
            <label>
              XP
              <input name="xp" type="number" min="0" value="${getNumber(data, "xp", 0)}" ${editable ? "" : "disabled"} />
            </label>
            <label>
              Title
              <input name="title" type="text" value="${escapeHtml(getString(data, "title"))}" ${editable ? "" : "disabled"} />
            </label>
            <label>
              Alignment
              <select name="alignment" ${editable ? "" : "disabled"}>
                ${renderOptions(getString(data, "alignment"), [])}
              </select>
            </label>
            <label>
              Background
              <input name="background" type="text" value="${escapeHtml(getString(data, "background"))}" ${editable ? "" : "disabled"} />
            </label>
            <label>
              Deity
              <input name="deity" type="text" value="${escapeHtml(getString(data, "deity"))}" ${editable ? "" : "disabled"} />
            </label>
          </div>
        </section>

        <section class="sheet-section panel">
          <p class="eyebrow">Core mechanics</p>
          <div class="stats-grid">
            ${ABILITIES.map((ability) =>
              renderStatInput(
                ability,
                ability.slice(0, 3).toUpperCase(),
                abilityScore(data, ability) ?? 10,
                editable,
              ),
            ).join("")}
          </div>

          <div class="combat-grid">
            <label>
              Current HP
              <input name="hpCurrent" type="number" min="0" value="${getNumber(hp, "current", 0)}" ${editable ? "" : "disabled"} />
            </label>
            <label>
              Max HP
              <input name="hpMax" type="number" min="0" value="${getNumber(hp, "max", 0)}" ${editable ? "" : "disabled"} />
            </label>
            <label>
              AC
              <input name="ac" type="number" min="0" value="${getNumber(data, "ac", 10)}" ${editable ? "" : "disabled"} />
            </label>
          </div>
        </section>

        <section class="sheet-section panel">
          <div class="two-column">
            <label>
              Attacks
              <textarea name="attacks" rows="7" ${editable ? "" : "disabled"}>${escapeHtml(getStringArray(data, "attacks").join("\n"))}</textarea>
              <small>One attack per line.</small>
            </label>
            <label>
              Talents
              <textarea name="talents" rows="7" ${editable ? "" : "disabled"}>${escapeHtml(getStringArray(data, "talents").join("\n"))}</textarea>
              <small>One talent per line.</small>
            </label>
          </div>
          <div class="two-column">
            <label>
              Spells
              <textarea name="spells" rows="7" ${editable ? "" : "disabled"}>${escapeHtml(getStringArray(data, "spells").join("\n"))}</textarea>
              <small>One spell per line.</small>
            </label>
            <label>
              Languages
              <textarea name="languages" rows="7" ${editable ? "" : "disabled"}>${escapeHtml(getStringArray(data, "languages").join("\n"))}</textarea>
              <small>One language per line.</small>
            </label>
          </div>
        </section>

        <section class="sheet-section panel">
          <p class="eyebrow">Possessions</p>
          <div class="coin-grid">
            <label>GP<input name="gp" type="number" min="0" value="${getNumber(coins, "gp", 0)}" ${editable ? "" : "disabled"} /></label>
            <label>SP<input name="sp" type="number" min="0" value="${getNumber(coins, "sp", 0)}" ${editable ? "" : "disabled"} /></label>
            <label>CP<input name="cp" type="number" min="0" value="${getNumber(coins, "cp", 0)}" ${editable ? "" : "disabled"} /></label>
          </div>

          <div class="gear-field">
            <div class="gear-header">
              <span>Gear</span>
              <span id="gear-slots" class="gear-slots"></span>
            </div>
            <div class="gear-row gear-column-headers" aria-hidden="true">
              <span>Item</span><span>Qty</span><span>Slots</span><span>Per slot</span><span></span>
            </div>
            <div id="gear-rows">
              ${readGear(data).map((entry) => renderGearRow(entry, editable)).join("")}
            </div>
            ${
              editable
                ? `<div class="gear-add">
                     <select id="gear-category" aria-label="Filter by category">
                       <option value="">All categories</option>
                       <option value="gear">Gear</option>
                       <option value="armor">Armor</option>
                       <option value="weapon">Weapons</option>
                       <option value="kit">Kits</option>
                     </select>
                     <input id="gear-search" list="gear-catalog" type="text"
                            placeholder="Search the catalog, or type your own"
                            aria-label="Item to add" />
                     <datalist id="gear-catalog"></datalist>
                     <button id="add-gear" class="secondary" type="button">Add</button>
                   </div>`
                : ""
            }
            <small>Slots is what one fills; per slot is how many share one - 20 arrows, 3 rations.</small>
          </div>

          <label>
            Free to carry
            <textarea name="freeToCarry" rows="4" ${editable ? "" : "disabled"}>${escapeHtml(getStringArray(data, "freeToCarry").join("\n"))}</textarea>
            <small>Holy symbol, coin pouch, and anything else the GM is not counting.</small>
          </label>
        </section>

        <details class="panel advanced-panel">
          <summary>Advanced: raw gameData</summary>
          <p>Useful for unusual data the structured form does not support yet.</p>
          <textarea name="rawGameData" rows="18" spellcheck="false" ${editable ? "" : "disabled"}>${escapeHtml(JSON.stringify(character.gameData, null, 2))}</textarea>
        </details>

        <div class="character-meta">
          <span>ID: ${escapeHtml(character.id)}</span>
          <span>System: ${escapeHtml(character.gameSystem)}</span>
        </div>

        <div class="form-actions sticky-actions">
          ${editable ? '<button type="submit">Save draft</button>' : ""}
          <button id="cancel-edit" class="secondary" type="button">Back</button>
        </div>
      </form>
    </main>
  `;

  const back = (): void => {
    void loadDashboard(sessionId);
  };
  document.querySelector("#back-to-dashboard")?.addEventListener("click", back);
  document.querySelector("#cancel-edit")?.addEventListener("click", back);

  if (!editable) {
    bindStatusPanel(sessionId, character, (retired) => {
      const where = placeName(retired.currentLocation);
      renderCharacterEditor(
        sessionId,
        retired,
        where ? `${retired.name} has retired at ${where}.` : `${retired.name} has retired.`,
        "success",
      );
    });
    return;
  }

  void loadStartingLocations(sessionId);
  const activateForm = document.querySelector<HTMLFormElement>("#activate-form");
  activateForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleActivate(sessionId, character.id, activateForm);
  });

  const form = document.querySelector<HTMLFormElement>("#edit-character-form");
  if (form) {
    bindStatSteppers(form);
    bindCharacterOptions(form);
    bindGear(form, character.gameData);
  }
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleEditDraft(sessionId, character, form);
  });
}

/**
 * The draft's activation panel. Its choices load after the page renders
 * (loadStartingLocations), so the sheet appears at once.
 */
function renderActivationPanel(character: CharacterDetail): string {
  return `
    <section id="activate-panel" class="sheet-section panel">
      <div class="section-heading compact">
        <div>
          <p class="eyebrow">Ready to adventure?</p>
          <h2>Activate ${escapeHtml(character.name)}</h2>
        </div>
      </div>
      <p>Choose the settlement where ${escapeHtml(character.name)} enters the Western Reaches.</p>
      <form id="activate-form">
        <label>
          Starting settlement
          <select id="starting-location" name="startingLocation" required disabled>
            <option>Loading settlements…</option>
          </select>
        </label>
        <button type="submit" disabled>Activate</button>
      </form>
      <p id="activation-message" class="notice error" hidden></p>
    </section>
  `;
}

/** Fill the activation choice: each starting settlement, named with its region. */
async function loadStartingLocations(sessionId: string): Promise<void> {
  const select = document.querySelector<HTMLSelectElement>("#starting-location");
  const submit = document.querySelector<HTMLButtonElement>('#activate-form button[type="submit"]');
  try {
    const [locations, regions] = await Promise.all([
      api.listStartingLocations(sessionId),
      api.listRegions(sessionId),
    ]);
    const regionName = new Map(regions.map((region) => [region.id, region.name]));
    if (!select) return;
    select.innerHTML = locations
      .map((location) => {
        const label = `${location.name} — ${regionName.get(location.regionId) ?? location.regionId}`;
        return `<option value="${escapeHtml(location.id)}">${escapeHtml(label)}</option>`;
      })
      .join("");
    select.disabled = locations.length === 0;
    if (submit) submit.disabled = locations.length === 0;
    if (locations.length === 0) showActivationMessage("This campaign has no starting settlements yet.");
  } catch (error) {
    showActivationMessage(errorMessage(error));
  }
}

async function handleActivate(
  sessionId: string,
  characterId: string,
  form: HTMLFormElement,
): Promise<void> {
  const select = form.querySelector<HTMLSelectElement>("#starting-location");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!select) return;

  submit?.setAttribute("disabled", "true");
  try {
    const result = await api.activateCharacter(sessionId, characterId, select.value);
    const where = placeName(result.character.currentLocation) ?? "the campaign";
    renderCharacterEditor(
      sessionId,
      result.character,
      `${result.character.name} has entered the Western Reaches at ${where}.`,
      "success",
    );
  } catch (error) {
    showActivationMessage(activationErrorMessage(error));
    submit?.removeAttribute("disabled");
  }
}

function showActivationMessage(text: string): void {
  const message = document.querySelector<HTMLElement>("#activation-message");
  if (!message) return;
  message.textContent = text;
  message.hidden = false;
}

/**
 * An activation refusal for ancestry, class or alignment values that are not
 * the game's options, naming each one (#211). Undefined when the refusal is
 * about something else, such as missing fields.
 */
function unlistedOptionsMessage(details: Record<string, unknown> | undefined): string | undefined {
  const unlisted = Array.isArray(details?.unlistedFields) ? details.unlistedFields : [];
  const sentences = unlisted.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { field, value } = entry as { field?: unknown; value?: unknown };
    return typeof field === "string" && isOptionField(field)
      ? [unlistedSentence(field, String(value))]
      : [];
  });
  if (sentences.length === 0) return undefined;
  return `${sentences.join(" ")} Choose from the list, save the draft, then activate.`;
}

/** Activation refusals, in words a player can act on. */
function activationErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return errorMessage(error);
  switch (error.code) {
    case "ROSTER_LIMIT_REACHED":
      return "Your roster is full. Retire one of your active characters before activating another.";
    case "INVALID_GAME_DATA":
      return (
        unlistedOptionsMessage(error.details) ??
        "The character sheet is not complete yet. Fill in the missing details and save the draft first."
      );
    case "INVALID_STARTING_LOCATION":
      return "That is not one of the campaign's starting settlements. Choose another.";
    case "DOMAIN_VALIDATION_FAILED":
      return "This campaign asks a GM to approve new characters, so you cannot activate this one yourself.";
    case "CHARACTER_NOT_DRAFT":
      return "This character has already been activated.";
    default:
      return errorMessage(error);
  }
}

function formString(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

function formNumber(form: FormData, key: string): number {
  const value = Number(formString(form, key));
  return Number.isFinite(value) ? value : 0;
}

function createMergePatch(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(current), ...Object.keys(next)]);

  for (const key of keys) {
    if (!(key in next)) {
      patch[key] = null;
      continue;
    }

    const currentValue = current[key];
    const nextValue = next[key];

    if (
      isRecord(currentValue) &&
      isRecord(nextValue)
    ) {
      const nested = createMergePatch(currentValue, nextValue);
      if (Object.keys(nested).length > 0) {
        patch[key] = nested;
      }
      continue;
    }

    if (JSON.stringify(currentValue) !== JSON.stringify(nextValue)) {
      patch[key] = nextValue;
    }
  }

  return patch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function handleEditDraft(
  sessionId: string,
  character: CharacterDetail,
  form: HTMLFormElement,
): Promise<void> {
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  try {
    const values = new FormData(form);
    const raw = parseGameData(formString(values, "rawGameData"));

    const gameData: Record<string, unknown> = {
      ...raw,
      ancestry: formString(values, "ancestry"),
      class: formString(values, "class"),
      level: formNumber(values, "level"),
      xp: formNumber(values, "xp"),
      title: formString(values, "title"),
      alignment: formString(values, "alignment"),
      background: formString(values, "background"),
      deity: formString(values, "deity"),
      // No spread of the stored stats, unlike the sections below. The six
      // abilities are all `stats` holds, so there is no unknown field to
      // preserve - and leaving the old keys in is what let `str`, `STR` and
      // `strength` accumulate (#131). Omitting them makes createMergePatch
      // emit `null` for each, so saving a character corrects it.
      stats: Object.fromEntries(
        ABILITIES.map((ability) => [ability, formNumber(values, ability)]),
      ),
      hp: {
        ...getRecord(raw, "hp"),
        current: formNumber(values, "hpCurrent"),
        max: formNumber(values, "hpMax"),
      },
      ac: formNumber(values, "ac"),
      attacks: splitLines(formString(values, "attacks")),
      talents: splitLines(formString(values, "talents")),
      spells: splitLines(formString(values, "spells")),
      languages: splitLines(formString(values, "languages")),
      coins: {
        ...getRecord(raw, "coins"),
        gp: formNumber(values, "gp"),
        sp: formNumber(values, "sp"),
        cp: formNumber(values, "cp"),
      },
      gear: gearFromForm(form),
      freeToCarry: splitLines(formString(values, "freeToCarry")),
    };

    submit?.setAttribute("disabled", "true");
    if (submit) submit.textContent = "Saving…";

    const gameDataPatch = createMergePatch(character.gameData, gameData);
    const result = await api.editCharacter(
      sessionId,
      character.id,
      character.version,
      formString(values, "name"),
      gameDataPatch,
    );
    renderCharacterEditor(sessionId, result.character, "Draft saved.");
  } catch (error) {
    const message =
      error instanceof SyntaxError
        ? "Raw game data is not valid JSON."
        : error instanceof TypeError
          ? error.message
          : errorMessage(error);
    renderCharacterEditor(sessionId, character, message, "error");
  }
}

const existingSession = sessionStorage.getItem(SESSION_KEY);
if (existingSession) {
  void loadDashboard(existingSession);
} else {
  renderLanding();
}
