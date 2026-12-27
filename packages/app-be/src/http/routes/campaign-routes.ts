import type { Express, NextFunction, Request, Response } from "express";

import type { ApiError } from "../../index.js";
import type { KnowledgeBaseGateway } from "../../kb/knowledge-base-gateway.js";
import type { CampaignService } from "../../services/campaign-service.js";
import type { CampaignStore } from "../../store/campaign-store.js";
import { requireViewerContext } from "../auth-middleware.js";
import { requireRole } from "../require-role.js";

export interface CampaignRouteDependencies {
  kb: KnowledgeBaseGateway;
  campaignStore: CampaignStore;
  campaignService: CampaignService;
}

/** The campaign's configuration and its locations. */
export function registerCampaignRoutes(app: Express, deps: CampaignRouteDependencies): void {
  const { kb, campaignStore, campaignService } = deps;

  // Campaign settings are the Administrator tier's (app ADR 004); the service
  // checks again, so it stays safe whoever calls it.
  app.post(
    "/campaign/edit",
    requireRole("ADMINISTRATOR"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const campaign = await campaignService.editCampaign(req.body, requireViewerContext(req));
        res.status(200).json(campaign);
      } catch (error) {
        next(error);
      }
    },
  );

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

  // Regions are KB-owned (KB-PROJECTIONS.md, Region); clients need them to name
  // the region a location's regionId points at.
  app.get("/regions", async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(await kb.listRegions(requireViewerContext(req)));
    } catch (error) {
      next(error);
    }
  });

  app.get("/locations", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const context = requireViewerContext(req);
      const locations = await kb.listLocations(context);
      if (req.query.startingLocation !== "true") {
        res.status(200).json(locations);
        return;
      }

      // Starting locations are campaign configuration (ADR 005), in the
      // order the campaign offers them; the KB supplies what is known of each.
      const campaign = await campaignStore.getCampaign();
      const startingIds = campaign?.characterRules.startingLocationIds ?? [];
      const starting = startingIds.flatMap((id) => locations.filter((location) => location.id === id));
      res.status(200).json(starting);
    } catch (error) {
      next(error);
    }
  });
}
