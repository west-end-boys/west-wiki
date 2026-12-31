import { DomainError } from "../domain/domain-error.js";

/**
 * The one rule a new password must meet, wherever it is set: account creation,
 * a password change, and the production server's first Administrator (#109).
 *
 * Length only. Composition rules (a digit, a symbol) mostly produce
 * "Password1!" and are not current guidance; length is what makes a password
 * hard to guess, and this server is reachable through a tunnel.
 */
export const MIN_PASSWORD_LENGTH = 12;

/**
 * Refuse a new password that breaks the rule. `field` names the request field
 * it came from, so a client can point at it.
 */
export function checkNewPassword(password: unknown, field: string): void {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new DomainError(
      "INVALID_REQUEST",
      `A password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
      { field, minLength: MIN_PASSWORD_LENGTH },
    );
  }
}
