import {
  ApiError,
  api,
  type CampaignView,
  type CharacterDetail,
  type CharacterSummary,
} from "./api.js";

const SESSION_KEY = "west-wiki.session-id";

function requireAppRoot(): HTMLElement {
  const element = document.querySelector<HTMLElement>("#app");
  if (!element) {
    throw new Error("West Wiki root element was not found.");
  }
  return element;
}

const app = requireAppRoot();

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "INVALID_CREDENTIALS") {
      return "That email and password did not match a campaign account.";
    }
    return error.message;
  }
  return "West Wiki could not reach the campaign server.";
}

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
    const [campaign, characters] = await Promise.all([
      api.getCampaign(sessionId),
      api.getCharacters(sessionId),
    ]);
    renderDashboard(sessionId, campaign, characters);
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

function renderDashboard(
  sessionId: string,
  campaign: CampaignView,
  characters: CharacterSummary[],
): void {
  const characterCards =
    characters.length === 0
      ? `<p class="empty-state">You do not have any characters yet.</p>`
      : characters
          .map((character) => {
            const location = character.currentLocation?.name ?? "Not yet in the campaign";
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
      <button id="logout" class="secondary" type="button">Log out</button>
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
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleCreateDraft(sessionId, form);
  });
}

async function handleCreateDraft(sessionId: string, form: HTMLFormElement): Promise<void> {
  const nameInput = form.elements.namedItem("name");
  const gameDataInput = form.elements.namedItem("gameData");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  if (!(nameInput instanceof HTMLInputElement) || !(gameDataInput instanceof HTMLTextAreaElement)) {
    return;
  }

  try {
    const gameData = parseGameData(gameDataInput.value);
    submit?.setAttribute("disabled", "true");
    if (submit) submit.textContent = "Creating draft…";

    const result = await api.createCharacter(sessionId, nameInput.value, gameData);
    renderCharacterEditor(sessionId, result.character, "Draft created.");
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

function renderCharacterEditor(
  sessionId: string,
  character: CharacterDetail,
  message?: string,
  messageKind: "success" | "error" = "success",
): void {
  const editable = character.lifecycleStatus === "DRAFT";
  const gameData = escapeHtml(JSON.stringify(character.gameData, null, 2));

  app.innerHTML = `
    <header class="site-header">
      <div>
        <p class="eyebrow">${escapeHtml(character.lifecycleStatus)} character</p>
        <h1>${escapeHtml(character.name)}</h1>
      </div>
      <button id="back-to-dashboard" class="secondary" type="button">← My characters</button>
    </header>

    <main class="editor-shell">
      <section class="panel editor-panel">
        ${message ? `<p class="notice ${messageKind}">${escapeHtml(message)}</p>` : ""}
        ${
          editable
            ? `<p>
                 This character is still a draft, so you can freely revise player-managed
                 character data before activation.
               </p>`
            : `<p class="notice">
                 This character is <strong>${escapeHtml(character.lifecycleStatus)}</strong>.
                 Ordinary editing stops after activation; campaign-state changes use explicit
                 character actions.
               </p>`
        }

        <form id="edit-character-form">
          <label>
            Character name
            <input
              name="name"
              type="text"
              value="${escapeHtml(character.name)}"
              ${editable ? "" : "disabled"}
              required
            />
          </label>

          <label>
            Game data
            <textarea
              name="gameData"
              rows="24"
              spellcheck="false"
              ${editable ? "" : "disabled"}
            >${gameData}</textarea>
          </label>

          <div class="character-meta">
            <span>ID: ${escapeHtml(character.id)}</span>
            <span>System: ${escapeHtml(character.gameSystem)}</span>
          </div>

          <div class="form-actions">
            ${
              editable
                ? '<button type="submit">Save draft</button>'
                : ""
            }
            <button id="cancel-edit" class="secondary" type="button">Back</button>
          </div>
        </form>
      </section>
    </main>
  `;

  const back = (): void => {
    void loadDashboard(sessionId);
  };
  document.querySelector("#back-to-dashboard")?.addEventListener("click", back);
  document.querySelector("#cancel-edit")?.addEventListener("click", back);

  if (!editable) return;

  const form = document.querySelector<HTMLFormElement>("#edit-character-form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void handleEditDraft(sessionId, character, form);
  });
}

async function handleEditDraft(
  sessionId: string,
  character: CharacterDetail,
  form: HTMLFormElement,
): Promise<void> {
  const nameInput = form.elements.namedItem("name");
  const gameDataInput = form.elements.namedItem("gameData");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  if (!(nameInput instanceof HTMLInputElement) || !(gameDataInput instanceof HTMLTextAreaElement)) {
    return;
  }

  try {
    const gameData = parseGameData(gameDataInput.value);
    submit?.setAttribute("disabled", "true");
    if (submit) submit.textContent = "Saving…";

    const result = await api.editCharacter(
      sessionId,
      character.id,
      nameInput.value,
      gameData,
    );
    renderCharacterEditor(sessionId, result.character, "Draft saved.");
  } catch (error) {
    const message =
      error instanceof SyntaxError
        ? "Game data is not valid JSON."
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
