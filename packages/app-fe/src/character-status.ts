import {
  ApiError,
  api,
  type CharacterDetail,
  type CharacterLifecycleStatus,
  type LocationSummary,
} from "./api.js";
import { errorMessage, escapeHtml } from "./text.js";

/**
 * The panel a character's page shows once the character has entered play:
 * their lifecycle state, where they are, and - for the owner of an active or
 * missing character - retirement.
 *
 * Retirement happens at the character's current place, because a retired
 * character keeps their last meaningful location (app ADR 002). So it is only
 * offered when the viewer may see that place; a character somewhere undisclosed
 * cannot be retired from here.
 */

const RETIREMENT_ELIGIBLE: ReadonlySet<CharacterLifecycleStatus> = new Set(["ACTIVE", "MISSING"]);

/** The place the viewer may be told about, if any. */
function disclosedPlace(character: CharacterDetail): LocationSummary | undefined {
  const current = character.currentLocation;
  return current?.disclosed === true ? current.entity : undefined;
}

function canRetire(character: CharacterDetail): boolean {
  return RETIREMENT_ELIGIBLE.has(character.lifecycleStatus) && disclosedPlace(character) !== undefined;
}

/** "village" or "point of interest" - what kind of place this is. */
function placeKind(place: LocationSummary): string {
  return place.kind === "settlement" ? place.scale : "point of interest";
}

/** The calendar date of an ISO timestamp, as the server recorded it. */
function dateOf(timestamp: string): string {
  return timestamp.slice(0, "YYYY-MM-DD".length);
}

function describePlace(place: LocationSummary): string {
  return `
    <strong>${escapeHtml(place.name)}</strong>
    <span class="place-kind">${escapeHtml(placeKind(place))}</span>
    <span class="place-region" data-region-id="${escapeHtml(place.regionId)}"></span>
  `;
}

/** One sentence on where the character stands, by lifecycle state. */
function whereaboutsLine(character: CharacterDetail): string {
  const place = disclosedPlace(character);
  const there = place ? describePlace(place) : "Somewhere unknown to you";
  switch (character.lifecycleStatus) {
    case "ACTIVE":
      return `Now at ${there}`;
    case "MISSING":
      return `Missing. Last known at ${there}`;
    case "RETIRED": {
      const when = character.retiredAt ? ` on ${escapeHtml(dateOf(character.retiredAt))}` : "";
      return `Retired at ${there}${when}`;
    }
    case "DEAD":
      return "Dead.";
    default:
      return `${escapeHtml(character.lifecycleStatus.toLowerCase())}.`;
  }
}

function renderRetirement(character: CharacterDetail, place: LocationSummary): string {
  const name = escapeHtml(character.name);
  return `
    <div class="form-actions">
      <button id="retire-start" class="secondary" type="button">Retire ${name}…</button>
    </div>
    <form id="retire-form" class="retire-form" hidden>
      <p>
        ${name} will retire at <strong>${escapeHtml(place.name)}</strong> and leave the active
        roster. This cannot be undone from here.
      </p>
      <label>
        How does ${name}'s adventuring end? <small>Optional</small>
        <textarea id="retire-narrative" name="narrative" rows="3"></textarea>
      </label>
      <div class="form-actions">
        <button type="submit">Retire at ${escapeHtml(place.name)}</button>
        <button id="retire-cancel" class="secondary" type="button">Cancel</button>
      </div>
      <p id="retire-message" class="notice error" hidden></p>
    </form>
  `;
}

/** The status panel's markup, for any character that is no longer a draft. */
export function renderStatusPanel(character: CharacterDetail): string {
  const place = disclosedPlace(character);
  return `
    <section id="character-status" class="sheet-section panel">
      <p class="eyebrow">Whereabouts</p>
      <p id="whereabouts" class="whereabouts">${whereaboutsLine(character)}</p>
      ${place && canRetire(character) ? renderRetirement(character, place) : ""}
    </section>
  `;
}

/** Retirement refusals, in words a player can act on. */
function retirementErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return errorMessage(error);
  switch (error.code) {
    case "CHARACTER_NOT_ELIGIBLE":
      return "This character can no longer be retired. Their state may have changed; reload the page.";
    case "FORBIDDEN":
      return "Only the character's own player can retire them.";
    case "INVALID_LOCATION":
      return "The place this character stands is not one you can retire them at. Ask a GM.";
    default:
      return errorMessage(error);
  }
}

/** Name the place's region, once the region list arrives. A withheld region stays unnamed. */
async function nameRegion(sessionId: string): Promise<void> {
  const slot = document.querySelector<HTMLElement>("#whereabouts [data-region-id]");
  if (!slot) return;
  try {
    const regions = await api.listRegions(sessionId);
    const region = regions.find((candidate) => candidate.id === slot.dataset.regionId);
    if (region) slot.textContent = `in ${region.name}`;
  } catch {
    // The region name is a courtesy; the place is already named without it.
  }
}

/**
 * Wire the panel rendered by renderStatusPanel. `onRetired` receives the
 * character as the server now has it.
 */
export function bindStatusPanel(
  sessionId: string,
  character: CharacterDetail,
  onRetired: (retired: CharacterDetail) => void,
): void {
  void nameRegion(sessionId);

  const place = disclosedPlace(character);
  const start = document.querySelector<HTMLButtonElement>("#retire-start");
  const form = document.querySelector<HTMLFormElement>("#retire-form");
  if (!place || !start || !form) return;

  start.addEventListener("click", () => {
    form.hidden = false;
    start.hidden = true;
  });
  form.querySelector("#retire-cancel")?.addEventListener("click", () => {
    form.hidden = true;
    start.hidden = false;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitRetirement(sessionId, character.id, place.id, form, onRetired);
  });
}

async function submitRetirement(
  sessionId: string,
  characterId: string,
  locationId: string,
  form: HTMLFormElement,
  onRetired: (retired: CharacterDetail) => void,
): Promise<void> {
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const message = form.querySelector<HTMLElement>("#retire-message");
  const narrative = form.querySelector<HTMLTextAreaElement>("#retire-narrative")?.value.trim() ?? "";

  submit?.setAttribute("disabled", "true");
  try {
    const result = await api.retireCharacter(sessionId, characterId, {
      locationId,
      ...(narrative === "" ? {} : { narrative }),
    });
    onRetired(result.character);
  } catch (error) {
    if (message) {
      message.textContent = retirementErrorMessage(error);
      message.hidden = false;
    }
    submit?.removeAttribute("disabled");
  }
}
