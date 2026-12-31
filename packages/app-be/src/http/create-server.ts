import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import type { ApiError } from "../index.js";
import type { CampaignClock } from "../domain/campaign-clock.js";
import { DomainError } from "../domain/domain-error.js";
import type { EmailGateway } from "../email/email-gateway.js";
import type { KnowledgeBaseGateway } from "../kb/knowledge-base-gateway.js";
import { AnnouncementService } from "../services/announcement-service.js";
import { AuthService } from "../services/auth-service.js";
import { AvailabilityService } from "../services/availability-service.js";
import { CampaignService } from "../services/campaign-service.js";
import { CharacterService } from "../services/character-service.js";
import { CommitmentService } from "../services/commitment-service.js";
import { DowntimeService } from "../services/downtime-service.js";
import type { CharacterOptions } from "../game-system/character-options.js";
import { shadowdarkCharacterOptions } from "../game-system/character-options.js";
import type { ItemCatalog } from "../game-system/item-catalog.js";
import { shadowdarkCatalog } from "../game-system/shadowdark-catalog.js";
import { registerCharacterOptionRoutes } from "./routes/character-options-routes.js";
import { registerItemRoutes } from "./routes/item-routes.js";
import { TravelArrivalService } from "../services/travel-arrival-service.js";
import type { CampaignStore } from "../store/campaign-store.js";
import type { CharacterCommitmentStore } from "../store/character-commitment-store.js";
import { createAuthMiddleware } from "./auth-middleware.js";
import { mapDomainErrorToStatus } from "./error-mapping.js";
import { registerAnnouncementRoutes } from "./routes/announcement-routes.js";
import {
  registerAccountRoutes,
  registerIdentityRoute,
  registerLoginRoute,
} from "./routes/auth-routes.js";
import { registerCampaignRoutes } from "./routes/campaign-routes.js";
import { registerCharacterRoutes } from "./routes/character-routes.js";
import { registerCommitmentRoutes } from "./routes/commitment-routes.js";
import type { SessionStore } from "./session-store.js";

export interface CreateServerDependencies {
  kb: KnowledgeBaseGateway;
  campaignStore: CampaignStore;
  emailGateway: EmailGateway;
  sessionStore: SessionStore;
  commitmentStore: CharacterCommitmentStore;
  /**
   * The game system's item catalog. Defaults to the Shadowdark catalog that
   * ships with the application, which is rules data rather than deployment
   * configuration - see game-system/shadowdark-catalog.ts.
   */
  itemCatalog?: ItemCatalog;
  /**
   * The game system's character options. Defaults to the Shadowdark options
   * that ship with the application - rules data, not deployment configuration.
   */
  characterOptions?: CharacterOptions;
  /** Today's date in the campaign timezone; tests pass a fixed date. */
  clock: CampaignClock;
}

/**
 * The app-be HTTP API. Builds the services and registers each area's routes,
 * which live in ./routes/. Order matters for the middleware: JSON parsing,
 * then login (before any session exists), then authentication for every route
 * after it, and the error handler last.
 */
export function createServer(deps: CreateServerDependencies): Express {
  const { kb, campaignStore, emailGateway, sessionStore, commitmentStore, clock } = deps;
  const characterOptions = deps.characterOptions ?? shadowdarkCharacterOptions();
  const characterService = new CharacterService(kb, campaignStore, characterOptions);
  const campaignService = new CampaignService(campaignStore, kb);
  const commitmentService = new CommitmentService(commitmentStore, clock);
  const availabilityService = new AvailabilityService(kb, commitmentService);
  const downtimeService = new DowntimeService(kb, commitmentService, campaignStore);
  const travelArrivalService = new TravelArrivalService(
    kb,
    commitmentStore,
    campaignStore,
    clock,
  );
  const authService = new AuthService(campaignStore, emailGateway, sessionStore);
  const announcementService = new AnnouncementService(campaignStore, emailGateway);
  const app = express();

  app.use(express.json());
  // Public, like login: both are registered before the auth middleware, which
  // 401s anything without a valid session.
  registerLoginRoute(app, authService);
  registerItemRoutes(app, deps.itemCatalog ?? shadowdarkCatalog());
  registerCharacterOptionRoutes(app, characterOptions);

  app.use(createAuthMiddleware(sessionStore, campaignStore));
  registerIdentityRoute(app);
  registerAccountRoutes(app, authService);
  registerCampaignRoutes(app, { kb, campaignStore, campaignService });
  registerCharacterRoutes(app, { kb, characterService, travelArrivalService });
  registerCommitmentRoutes(app, {
    kb,
    availabilityService,
    commitmentService,
    downtimeService,
    travelArrivalService,
  });
  registerAnnouncementRoutes(app, announcementService);

  app.use(handleError);
  return app;
}

/** DomainErrors become their mapped status and code; anything else is a 500. */
function handleError(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof DomainError) {
    const body: ApiError = {
      code: error.code,
      message: error.message,
      details: error.details,
    };
    res.status(mapDomainErrorToStatus(error.code)).json(body);
    return;
  }

  const body: ApiError = {
    code: "INTERNAL_ERROR",
    message: "Unexpected server error.",
  };
  res.status(500).json(body);
}
