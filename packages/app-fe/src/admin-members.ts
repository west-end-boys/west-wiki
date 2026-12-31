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
      <p id="reset-message" class="notice" hidden></p>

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

/**
 * A member's reset action (#217): a button, and the form it opens. Never on
 * the caller's own row - their own password goes through Change password,
 * which asks for the current one.
 */
function renderReset(member: MemberView): string {
  const id = escapeHtml(member.userId);
  return `
    <button class="secondary member-action" type="button" data-reset-password="${id}">
      Reset password
    </button>
    <form class="reset-form" data-reset-form="${id}" data-email="${escapeHtml(member.email)}" hidden>
      <label>
        New password for ${escapeHtml(member.email)}
        <input name="newPassword" type="text" autocomplete="off" minlength="12" required />
      </label>
      <button type="submit">Set password</button>
      <button class="secondary" type="button" data-reset-cancel>Cancel</button>
    </form>
  `;
}

function renderMember(member: MemberView, callerId: string | undefined): string {
  const suspended = member.status === "SUSPENDED";
  return `
    <li class="member${suspended ? " suspended" : ""}">
      <span class="member-email">${escapeHtml(member.email)}</span>
      <span class="member-role">${ROLE_LABELS[member.role]}</span>
      ${suspended ? '<span class="member-status">Suspended</span>' : ""}
      ${member.userId === callerId ? "" : renderReset(member)}
    </li>
  `;
}

async function loadMembers(sessionId: string): Promise<void> {
  const list = document.querySelector<HTMLElement>("#member-list");
  if (!list) return;
  try {
    const [members, me] = await Promise.all([api.listMembers(sessionId), api.getMe(sessionId)]);
    list.innerHTML =
      members.length > 0
        ? members.map((member) => renderMember(member, me.userId)).join("")
        : '<li class="empty-state">No members yet.</li>';
  } catch (error) {
    list.innerHTML = `<li class="notice error">${escapeHtml(errorMessage(error))}</li>`;
  }
}

function showResetMessage(text: string, kind: "success" | "error"): void {
  const message = document.querySelector<HTMLElement>("#reset-message");
  if (!message) return;
  message.textContent = text;
  message.className = `notice ${kind}`;
  message.hidden = false;
}

async function resetPassword(sessionId: string, form: HTMLFormElement): Promise<void> {
  const userId = form.dataset.resetForm ?? "";
  const email = form.dataset.email ?? "";
  const newPassword = String(new FormData(form).get("newPassword") ?? "");
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  submit?.setAttribute("disabled", "true");
  try {
    await api.resetMemberPassword(sessionId, userId, newPassword);
    form.reset();
    form.hidden = true;
    showResetMessage(
      `Set a new password for ${email}, and signed them out everywhere. Send them the new ` +
        "password, and ask them to change it after signing in.",
      "success",
    );
  } catch (error) {
    showResetMessage(errorMessage(error), "error");
  } finally {
    submit?.removeAttribute("disabled");
  }
}

/** Open, close and submit the reset forms, which come and go with the list. */
function bindResets(sessionId: string, list: HTMLElement): void {
  list.addEventListener("click", (event) => {
    const target = event.target as Element;
    const open = target.closest<HTMLElement>("[data-reset-password]");
    if (open) {
      const form = list.querySelector<HTMLFormElement>(
        `[data-reset-form="${CSS.escape(open.dataset.resetPassword ?? "")}"]`,
      );
      if (form) form.hidden = false;
      return;
    }
    const cancel = target.closest("[data-reset-cancel]")?.closest<HTMLFormElement>("form");
    if (cancel) cancel.hidden = true;
  });
  list.addEventListener("submit", (event) => {
    const form = (event.target as Element).closest<HTMLFormElement>("[data-reset-form]");
    if (!form) return;
    event.preventDefault();
    void resetPassword(sessionId, form);
  });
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
  const list = document.querySelector<HTMLElement>("#member-list");
  if (list) bindResets(sessionId, list);
  const form = document.querySelector<HTMLFormElement>("#create-account-form");
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void createAccount(sessionId, form);
  });
}
