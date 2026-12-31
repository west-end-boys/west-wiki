import { api, type MemberView, type MembershipRole } from "./api.js";
import { errorMessage, escapeHtml } from "./text.js";

/**
 * The Members section of the Administrator area (#110): who belongs to the
 * campaign, and a form to add someone.
 *
 * A second section of the one area rather than a page of its own, as decided
 * on #167. The API refuses both the list and account creation to anyone below
 * Administrator, so hiding the area from them is a courtesy, not the guard.
 */

const ROLE_LABELS: Record<MembershipRole, string> = {
  PLAYER: "Player",
  GM: "GM",
  ADMINISTRATOR: "Administrator",
};

const ROLES: readonly MembershipRole[] = ["PLAYER", "GM", "ADMINISTRATOR"];

/** The section's markup; the member list fills in once it arrives. */
export function renderMembersSection(): string {
  return `
    <section id="members-section" class="panel editor-panel">
      <p class="eyebrow">Members</p>
      <ul id="member-list" class="member-list" aria-live="polite">
        <li class="empty-state">Loading members…</li>
      </ul>

      <form id="create-account-form" class="create-account-form">
        <h3>Add a member</h3>
        <p class="hint">
          No email is sent yet, so pass the email address and password on to the new member
          yourself. They can sign in straight away.
        </p>
        <div class="two-column">
          <label>
            Email
            <input name="email" type="email" autocomplete="off" required />
          </label>
          <label>
            Initial password
            <input name="password" type="text" autocomplete="new-password" minlength="12" required />
            <small>At least 12 characters.</small>
          </label>
          <label>
            Role
            <select name="role">
              ${ROLES.map((role) => `<option value="${role}">${ROLE_LABELS[role]}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="form-actions">
          <button type="submit">Create account</button>
        </div>
        <p id="account-message" class="notice" hidden></p>
      </form>
    </section>
  `;
}

function renderMember(member: MemberView): string {
  const suspended = member.status === "SUSPENDED";
  return `
    <li class="member${suspended ? " suspended" : ""}">
      <span class="member-email">${escapeHtml(member.email)}</span>
      <span class="member-role">${ROLE_LABELS[member.role]}</span>
      ${suspended ? '<span class="member-status">Suspended</span>' : ""}
    </li>
  `;
}

async function loadMembers(sessionId: string): Promise<void> {
  const list = document.querySelector<HTMLElement>("#member-list");
  if (!list) return;
  try {
    const members = await api.listMembers(sessionId);
    list.innerHTML =
      members.length > 0
        ? members.map(renderMember).join("")
        : '<li class="empty-state">No members yet.</li>';
  } catch (error) {
    list.innerHTML = `<li class="notice error">${escapeHtml(errorMessage(error))}</li>`;
  }
}

function showAccountMessage(text: string, kind: "success" | "error"): void {
  const message = document.querySelector<HTMLElement>("#account-message");
  if (!message) return;
  message.textContent = text;
  message.className = `notice ${kind}`;
  message.hidden = false;
}

async function createAccount(sessionId: string, form: HTMLFormElement): Promise<void> {
  const values = new FormData(form);
  const email = String(values.get("email") ?? "").trim();
  const password = String(values.get("password") ?? "");
  const role = String(values.get("role") ?? "PLAYER") as MembershipRole;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  submit?.setAttribute("disabled", "true");
  try {
    await api.createAccount(sessionId, { email, password, role });
    form.reset();
    showAccountMessage(
      `Created ${email} as ${ROLE_LABELS[role]}. Send them their email and password to sign in.`,
      "success",
    );
    await loadMembers(sessionId);
  } catch (error) {
    showAccountMessage(errorMessage(error), "error");
  } finally {
    submit?.removeAttribute("disabled");
  }
}

/** Wire the section rendered by renderMembersSection. */
export function bindMembersSection(sessionId: string): void {
  void loadMembers(sessionId);
  const form = document.querySelector<HTMLFormElement>("#create-account-form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void createAccount(sessionId, form);
  });
}
