import type { Express, NextFunction, Request, Response } from "express";

import type { ApiError } from "../../index.js";
import type { KnowledgeBaseGateway } from "../../kb/knowledge-base-gateway.js";
import type { CampaignStore } from "../../store/campaign-store.js";
import { requireViewerContext } from "../auth-middleware.js";

export interface CampaignRouteDependencies {
  kb: KnowledgeBaseGateway;
  campaignStore: CampaignStore;
}

/** The campaign's configuration and its locations. */
export function registerCampaignRoutes(app: Express, deps: CampaignRouteDependencies): void {
  const { kb, campaignStore } = deps;

  app.get("/campaign", async (req: Request, res: Response, next: NextFunction) => {
    try {
      requireViewerContext(req);
      const campaign = await campaignStore.getCampaign();
      if (!campaign) {
        res.status(404).json({
          code: "NOT_FOUND",
          message: "Campaign was not found.",
        } satisfies ApiError);
        return;
      }
      res.status(200).json(campaign);
    } catch (error) {
      next(error);
    }
  });

  app.get("/locations", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const context = requireViewerContext(req);
      const startingLocationOnly = req.query.startingLocation === "true";
      const locations = startingLocationOnly
        ? await kb.listStartingLocations(context)
        : await kb.listLocations(context);
      res.status(200).json(locations);
    } catch (error) {
      next(error);
    }
  });
}
