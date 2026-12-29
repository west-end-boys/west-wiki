import type { Request } from "express";

import { CONTEXT_HEADERS, type ReadContext, TIERS } from "@west-wiki/contract";

import { InvalidFactError } from "../registry/invalid-fact-error.js";
import { parseOneOf, parseText } from "../registry/parse.js";
import { HttpError } from "./http-error.js";

const KINDS = ["system", "viewer"] as const;
const VIEWER_TIERS = ["ANONYMOUS", ...TIERS] as const;

/**
 * Who a read is for, from its headers. Anything missing or contradictory is
 * refused: nothing is ever taken to mean the system, which sees everything.
 */
export function readContextOf(request: Request): ReadContext {
  try {
    return parseContext(request);
  } catch (error) {
    if (error instanceof InvalidFactError) throw new HttpError(400, error.message);
    throw error;
  }
}

function parseContext(request: Request): ReadContext {
  const tier = headerOf(request, CONTEXT_HEADERS.viewerTier);
  const userId = headerOf(request, CONTEXT_HEADERS.viewerUserId);
  const kind = parseOneOf(
    headerOf(request, CONTEXT_HEADERS.context),
    CONTEXT_HEADERS.context,
    KINDS,
  );
  if (kind === "system") {
    if (tier !== undefined || userId !== undefined) {
      throw new HttpError(400, "The system context takes no viewer headers");
    }
    return { kind };
  }
  const viewerTier = parseOneOf(tier, CONTEXT_HEADERS.viewerTier, VIEWER_TIERS);
  if (viewerTier !== "ANONYMOUS") {
    return { kind, tier: viewerTier, userId: parseText(userId, CONTEXT_HEADERS.viewerUserId) };
  }
  if (userId !== undefined) throw new HttpError(400, "An anonymous viewer has no user id");
  return { kind, tier: viewerTier };
}

function headerOf(request: Request, name: string): string | undefined {
  const values = request.headersDistinct[name.toLowerCase()] ?? [];
  if (values.length > 1) throw new HttpError(400, `${name} was given more than once`);
  return values[0];
}
