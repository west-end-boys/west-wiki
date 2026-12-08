import { ApiError, api, type CampaignView, type CharacterSummary } from "./api.js";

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

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "INVALID_CREDENTIALS") {
      return "That email and password did not match a campaign account.";
    }
    return error.message;
  }
  return "West Wiki could not reach the campaign server.";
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
    renderDashboard(campaign, characters);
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
              <article class="character-card">
                <div>
                  <p class="status">${escapeHtml(character.lifecycleStatus)}</p>
                  <h3>${escapeHtml(character.name)}</h3>
                  <p>${escapeHtml(location)}</p>
                </div>
                <span class="character-id">${escapeHtml(character.id)}</span>
              </article>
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
          <button type="button" disabled>+ Create character — next</button>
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
}

const existingSession = sessionStorage.getItem(SESSION_KEY);
if (existingSession) {
  void loadDashboard(existingSession);
} else {
  renderLanding();
}
