import { ApiError, api } from "./api.js";
import { errorMessage } from "./text.js";

/**
 * The signed-in member's own account page: changing their password (#109).
 *
 * Accounts are created by an Administrator, so a player's first password is
 * one somebody else chose; this is where they replace it.
 */

/** The shared rule the server applies (#109); checked here too, to save a round trip. */
const MIN_PASSWORD_LENGTH = 12;

export interface AccountPageHooks {
  /** Return to the dashboard with whichever session is now current. */
  back: (sessionId: string) => void;
  /** Keep the session the server issued after the change; the old one has ended. */
  replaceSession: (sessionId: string) => void;
}

export function renderAccountPage(root: HTMLElement, sessionId: string, hooks: AccountPageHooks): void {
  let currentSession = sessionId;

  root.innerHTML = `
    <header class="site-header">
      <div>
        <p class="eyebrow">Your account</p>
        <h1>Change your password</h1>
      </div>
      <button id="back-to-dashboard" class="secondary" type="button">← My characters</button>
    </header>

    <main class="editor-shell">
      <section class="panel editor-panel">
        <form id="password-form" class="password-form">
          <label>
            Current password
            <input name="currentPassword" type="password" autocomplete="current-password" required />
          </label>
          <label>
            New password
            <input name="newPassword" type="password" autocomplete="new-password" required />
            <small>At least ${MIN_PASSWORD_LENGTH} characters. A short phrase works well.</small>
          </label>
          <label>
            New password again
            <input name="confirmPassword" type="password" autocomplete="new-password" required />
          </label>
          <div class="form-actions">
            <button type="submit">Change password</button>
          </div>
          <p id="password-message" class="notice" hidden></p>
        </form>
      </section>
    </main>
  `;

  root.querySelector("#back-to-dashboard")?.addEventListener("click", () => {
    hooks.back(currentSession);
  });

  const form = root.querySelector<HTMLFormElement>("#password-form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitChange(form, currentSession, hooks).then((replaced) => {
      if (replaced) currentSession = replaced;
    });
  });
}

function showMessage(form: HTMLFormElement, text: string, kind: "success" | "error"): void {
  const message = form.querySelector<HTMLElement>("#password-message");
  if (!message) return;
  message.textContent = text;
  message.className = `notice ${kind}`;
  message.hidden = false;
}

/** A refusal before anything is sent, or undefined when the form is fit to send. */
function formProblem(newPassword: string, confirmPassword: string): string | undefined {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `Your new password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (newPassword !== confirmPassword) {
    return "The two new passwords do not match.";
  }
  return undefined;
}

function changeErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === "INVALID_CREDENTIALS") {
    return "Your current password is not right, so nothing was changed.";
  }
  return errorMessage(error);
}

/** Send the change; resolves to the new session id when it succeeded. */
async function submitChange(
  form: HTMLFormElement,
  sessionId: string,
  hooks: AccountPageHooks,
): Promise<string | undefined> {
  const values = new FormData(form);
  const currentPassword = String(values.get("currentPassword") ?? "");
  const newPassword = String(values.get("newPassword") ?? "");
  const confirmPassword = String(values.get("confirmPassword") ?? "");

  const problem = formProblem(newPassword, confirmPassword);
  if (problem) {
    showMessage(form, problem, "error");
    return undefined;
  }

  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  submit?.setAttribute("disabled", "true");
  try {
    const result = await api.changePassword(sessionId, { currentPassword, newPassword });
    hooks.replaceSession(result.sessionId);
    form.reset();
    showMessage(
      form,
      "Password changed. You are still signed in here; anywhere else you were signed in has been signed out.",
      "success",
    );
    return result.sessionId;
  } catch (error) {
    showMessage(form, changeErrorMessage(error), "error");
    return undefined;
  } finally {
    submit?.removeAttribute("disabled");
  }
}
