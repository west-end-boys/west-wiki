import type { Express, NextFunction, Request, Response } from "express";

import type { ApiError, ScheduleDowntimeRequest } from "../../index.js";
import type { TravelArrivalService } from "../../services/travel-arrival-service.js";
import { DomainError } from "../../domain/domain-error.js";
import { hasAtLeast } from "../../domain/role.js";
import type { KnowledgeBaseGateway } from "../../kb/knowledge-base-gateway.js";
import type { AvailabilityService } from "../../services/availability-service.js";
import type { CommitmentService } from "../../services/commitment-service.js";
import type { DowntimeService } from "../../services/downtime-service.js";
import { requireViewerContext } from "../auth-middleware.js";
import { requireCharacterId } from "../route-params.js";

export interface CommitmentRouteDependencies {
  kb: KnowledgeBaseGateway;
  availabilityService: AvailabilityService;
  commitmentService: CommitmentService;
  downtimeService: DowntimeService;
  travelArrivalService: TravelArrivalService;
}

/** A character's commitments, downtime and derived availability. */
export function registerCommitmentRoutes(app: Express, deps: CommitmentRouteDependencies): void {
  const { kb, availabilityService, commitmentService, downtimeService, travelArrivalService } = deps;

  app.get(
    "/characters/:characterId/availability",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const date = req.query.date;
        if (typeof date !== "string" || date.length === 0) {
          res.status(400).json({
            code: "INVALID_REQUEST",
            message: "A date query parameter in YYYY-MM-DD format is required.",
          } satisfies ApiError);
          return;
        }

        const result = await availabilityService.getCharacterAvailability(
          characterId,
          date,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.get(
    "/characters/:characterId/commitments",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const { date } = req.query;
        if (date !== undefined && typeof date !== "string") {
          throw new DomainError("INVALID_REQUEST", "date must be a single YYYY-MM-DD value.");
        }

        // Commitments are app-owned, so who may read them is the app's own
        // access check, not KB redaction (ADR 002). A player sees their own
        // characters' commitments; a GM sees everyone's.
        const context = requireViewerContext(req);
        const character = await kb.getCharacter(characterId, context);
        if (!character) {
          throw new DomainError("NOT_FOUND", "Character was not found.");
        }
        const isOwner = character.ownerUserId === context.userId;
        if (!isOwner && !hasAtLeast(context.viewerRole, "GM")) {
          throw new DomainError(
            "FORBIDDEN",
            "Only the character's owner or a GM may see its commitments.",
          );
        }

        // Apply any finished journey before listing, so a completed TRAVEL
        // commitment and the character's location never disagree on screen.
        await travelArrivalService.applyArrivals(characterId, requireViewerContext(req));
        res.status(200).json(await commitmentService.listForCharacter(characterId, date));
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/characters/:characterId/downtime",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const result = await downtimeService.scheduleDowntime(
          characterId,
          req.body as ScheduleDowntimeRequest,
          requireViewerContext(req),
        );
        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/characters/:characterId/commitments/:commitmentId/cancel",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const { commitmentId } = req.params;
        if (typeof commitmentId !== "string" || commitmentId.length === 0) {
          res.status(400).json({
            code: "INVALID_REQUEST",
            message: "Missing commitmentId route parameter.",
          } satisfies ApiError);
          return;
        }

        const result = await downtimeService.cancelScheduledDowntime(
          characterId,
          commitmentId,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/characters/:characterId/commitments/:commitmentId/end-early",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const { commitmentId } = req.params;
        if (typeof commitmentId !== "string" || commitmentId.length === 0) {
          throw new DomainError("INVALID_REQUEST", "Missing commitmentId route parameter.");
        }

        const result = await downtimeService.endDowntimeEarly(
          characterId,
          commitmentId,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );
}
