import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import { REJECTION_STATUS } from "@west-wiki/contract";

import { appendBatch } from "../append/append-batch.js";
import { BatchRejectedError } from "../append/batch-rejected-error.js";
import type { EventLog } from "../log/event-log.js";
import { listCharactersOwnedBy, readCharacter } from "../projection/character.js";
import { readHistory } from "../projection/history.js";
import { listLocations, listRegions, readLocation } from "../projection/place.js";
import { HttpError } from "./http-error.js";
import { readContextOf } from "./read-context.js";
import { requireLoopback } from "./require-loopback.js";

/** Room for a character's whole game data; an import does not come this way. */
const MAX_BODY = "1mb";

export interface KbAppOptions {
  /** Told of every unexpected fault, whose details are kept from the response. */
  onFault?: (error: unknown) => void;
}

/** The KB's HTTP API: doc/contract/KB-API.md, HTTP shape, and doc/kb/SPECS.md, HTTP. */
export function createKbApp(
  log: EventLog,
  { onFault = (error) => console.error(error) }: KbAppOptions = {},
): Express {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(requireLoopback);

  app.post("/batches", requireJson, express.json({ limit: MAX_BODY }), async (request, response) => {
    const { repeated, result } = await appendBatch(log, request.body);
    response.status(repeated ? 200 : 201).json(result);
  });

  app.get("/characters", async (request, response) => {
    const context = readContextOf(request);
    const { ownerUserId } = request.query;
    if (typeof ownerUserId !== "string" || ownerUserId === "") {
      throw new HttpError(400, "Give one ownerUserId");
    }
    response.json(await listCharactersOwnedBy(log, context, ownerUserId));
  });
  app.get("/characters/:id", async (request, response) => {
    const { id } = request.params;
    sendFound(response, await readCharacter(log, readContextOf(request), id));
  });
  app.get("/locations", async (request, response) => {
    response.json(await listLocations(log, readContextOf(request)));
  });
  app.get("/locations/:id", async (request, response) => {
    const { id } = request.params;
    sendFound(response, await readLocation(log, readContextOf(request), id));
  });
  app.get("/regions", async (request, response) => {
    response.json(await listRegions(log, readContextOf(request)));
  });
  app.get("/entities/:id/history", async (request, response) => {
    const { id } = request.params;
    sendFound(response, await readHistory(log, readContextOf(request), id));
  });

  app.use(() => {
    throw new HttpError(404, "There is no such route");
  });
  app.use(answerErrors(onFault));
  return app;
}

/** Browsers let any page send other content types, but not this one without permission. */
function requireJson(request: Request, _response: Response, next: NextFunction): void {
  if (request.is("application/json") !== "application/json") {
    throw new HttpError(415, "A batch must be sent as application/json");
  }
  next();
}

/** Say the same of an entity that is hidden as of one that does not exist. */
function sendFound(response: Response, found: object | null): void {
  if (found === null) throw new HttpError(404, "There is no such entity");
  response.json(found);
}

function answerErrors(onFault: (error: unknown) => void): ErrorRequestHandler {
  // Express knows an error handler by its four parameters.
  return (error: unknown, _request, response, _next) => {
    if (error instanceof BatchRejectedError) {
      response.status(REJECTION_STATUS[error.rejection.reason]).json(error.rejection);
      return;
    }
    const mistake = callerMistake(error);
    if (mistake !== undefined) {
      response.status(mistake.status).json({ message: mistake.message });
      return;
    }
    onFault(error);
    response.status(500).json({ message: "The KB failed to handle this request" });
  };
}

/** Our own refusals, and those Express makes of malformed bodies and paths. */
function callerMistake(error: unknown): { status: number; message: string } | undefined {
  if (!(error instanceof Error) || !("status" in error)) return undefined;
  const { status, message } = error;
  return typeof status === "number" && status >= 400 && status < 500
    ? { status, message }
    : undefined;
}
