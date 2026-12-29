/**
 * Apply a JSON Merge Patch (RFC 7386) to an object, returning a new object.
 *
 * Character edits carry `gameData` changes as a merge patch
 * (doc/adr/006-kb-app-wire-contract.md, section 3), and every stand-in KB must
 * apply them identically. Hence one implementation, shared.
 *
 * - A `null` member removes that key.
 * - An object member merges into the target's object, recursively.
 * - Anything else - a scalar or an array - replaces the target's value whole.
 *
 * Neither argument is modified.
 */
export function applyMergePatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const result = structuredClone(target);

  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[key];
      continue;
    }

    if (isPlainObject(value)) {
      const current = isPlainObject(result[key]) ? result[key] : {};
      result[key] = applyMergePatch(current, value);
      continue;
    }

    result[key] = structuredClone(value);
  }

  return result;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
