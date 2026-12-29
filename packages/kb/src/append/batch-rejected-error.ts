import type { Rejection, RejectionReason } from "@west-wiki/contract";

import { InvalidFactError } from "../registry/invalid-fact-error.js";

/** A batch was refused and nothing was recorded. `rejection` is what its sender is told. */
export class BatchRejectedError extends Error {
  override name = "BatchRejectedError";

  constructor(readonly rejection: Rejection) {
    super(rejection.message);
  }
}

/** Refuse the batch, blaming one entry unless the fault is in the batch around them. */
export function reject(
  reason: Exclude<RejectionReason, "VERSION_CONFLICT">,
  message: string,
  entryIndex?: number,
): never {
  throw new BatchRejectedError({
    reason,
    message,
    ...(entryIndex !== undefined && { entryIndex }),
  });
}

/** Run a payload check, turning its complaint into a rejection of the batch. */
export function rejectingInvalid<T>(check: () => T, entryIndex?: number): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof InvalidFactError) reject("INVALID_ENTRY", error.message, entryIndex);
    throw error;
  }
}
