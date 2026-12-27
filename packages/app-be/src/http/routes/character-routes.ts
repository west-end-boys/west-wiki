import type { Express, NextFunction, Request, Response } from "express";

import type {
  ActivateCharacterRequest,
  ApiError,
  CreateCharacterRequest,
  EditCharacterRequest,
  LifecycleOverrideRequest,
  RetireCharacterRequest,
} from "../../index.js";
import type { KnowledgeBaseGateway } from "../../kb/knowledge-base-gateway.js";
import type { CharacterService } from "../../services/character-service.js";
import { requireViewerContext } from "../auth-middleware.js";
import { requireRole } from "../require-role.js";
import type { TravelArrivalService } from "../../services/travel-arrival-service.js";
import { requireCharacterId } from "../route-params.js";

export interface CharacterRouteDependencies {
  kb: KnowledgeBaseGateway;
  characterService: CharacterService;
  travelArrivalService: TravelArrivalService;
}

/** Character projections and the character lifecycle workflows. */
export function registerCharacterRoutes(app: Express, deps: CharacterRouteDependencies): void {
  const { kb, characterService, travelArrivalService } = deps;

  app.get("/characters", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const context = requireViewerContext(req);
      const characters = await kb.listCharacters(context.userId, context);
      res.status(200).json(characters);
    } catch (error) {
      next(error);
    }
  });

  app.get(
    "/characters/:characterId",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const context = requireViewerContext(req);
        // Travel has no moment of its own - commitment status is derived from
        // dates - so a finished journey is applied the next time anyone looks.
        await travelArrivalService.applyArrivals(characterId, context);
        const character = await kb.getCharacter(characterId, context);
        if (!character) {
          res.status(404).json({
            code: "NOT_FOUND",
            message: "Character was not found.",
          } satisfies ApiError);
          return;
        }

        res.status(200).json(character);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/characters", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await characterService.createDraftCharacter(
        req.body as CreateCharacterRequest,
        requireViewerContext(req),
      );
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/characters/:characterId/edit",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const result = await characterService.editCharacter(
          characterId,
          req.body as EditCharacterRequest,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/characters/:characterId/activate",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const result = await characterService.activateCharacter(
          characterId,
          req.body as ActivateCharacterRequest,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/characters/:characterId/lifecycle-override",
    requireRole("GM"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const result = await characterService.overrideCharacterLifecycle(
          characterId,
          req.body as LifecycleOverrideRequest,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/characters/:characterId/retire",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const characterId = requireCharacterId(req, res);
        if (!characterId) return;

        const result = await characterService.retireCharacter(
          characterId,
          req.body as RetireCharacterRequest,
          requireViewerContext(req),
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );
}
