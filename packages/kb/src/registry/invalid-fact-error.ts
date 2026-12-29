/** A fact the registry refuses. The message is for whoever sent it. */
export class InvalidFactError extends Error {
  override name = "InvalidFactError";
}
