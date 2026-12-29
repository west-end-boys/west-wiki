/** Checks shared by the fact types' payload parsers. */
import { InvalidFactError } from "./invalid-fact-error.js";

export type Fields = Record<string, unknown>;

/** `input` as an object with no fields but those `allowed`. */
export function parseFields(input: unknown, what: string, allowed: readonly string[]): Fields {
  const fields = parseObject(input, what);
  const unknown = Object.keys(fields).find((key) => !allowed.includes(key));
  if (unknown !== undefined) throw new InvalidFactError(`${what} has no field ${unknown}`);
  return fields;
}

export function parseText(input: unknown, what: string): string {
  if (typeof input !== "string" || input.trim() === "") {
    throw new InvalidFactError(`${what} must be a string that is not blank`);
  }
  return input;
}

export function parseOneOf<T extends string>(
  input: unknown,
  what: string,
  options: readonly T[],
): T {
  const match = options.find((option) => option === input);
  if (match === undefined) throw new InvalidFactError(`${what} must be one of ${options.join(", ")}`);
  return match;
}

/** Such as a hex column, a version, or a position. */
export function parseWholeNumber(input: unknown, what: string): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0) {
    throw new InvalidFactError(`${what} must be a whole number, 0 or more`);
  }
  return input;
}

const UNSAFE_KEY = "__proto__";

/** A JSON Merge Patch that is safe to apply. */
export function parsePatch(input: unknown, what: string): Fields {
  const patch = parseObject(input, what);
  // Assigning this key while applying the patch would replace an object's prototype.
  if (hasUnsafeKey(patch)) {
    throw new InvalidFactError(`${what} must not have a key named ${UNSAFE_KEY}`);
  }
  return patch;
}

function hasUnsafeKey(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return Object.hasOwn(value, UNSAFE_KEY) || Object.values(value).some(hasUnsafeKey);
}

export function parseObject(input: unknown, what: string): Fields {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new InvalidFactError(`${what} must be an object`);
  }
  return input as Fields;
}
