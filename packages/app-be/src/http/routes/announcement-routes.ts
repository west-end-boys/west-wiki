import type { Express, NextFunction, Request, Response } from "express";

import type { AnnouncementService } from "../../services/announcement-service.js";
import { requireViewerContext } from "../auth-middleware.js";
import { requireRole } from "../require-role.js";

/**
 * GM and Administrator announcements to campaign members. The service checks
 * the role again, so it stays safe whoever calls it.
 */
export function registerAnnouncementRoutes(app: Express, announcementService: AnnouncementService): void {
  app.post(
    "/announcements",
    requireRole("GM"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await announcementService.announce(req.body, requireViewerContext(req));
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );
}
