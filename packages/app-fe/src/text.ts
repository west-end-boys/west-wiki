import { ApiError } from "./api.js";

/** Make a value safe to place inside HTML markup or a quoted attribute. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/** A failed request, in words a player can read. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "INVALID_CREDENTIALS") {
      return "That email and password did not match a campaign account.";
    }
    return error.message;
  }
  return "West Wiki could not reach the campaign server.";
}
