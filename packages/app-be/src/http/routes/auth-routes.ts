import type { Express, NextFunction, Request, Response } from "express";

import type { ChangePasswordRequest, CreateAccountRequest, LoginRequest, UserId } from "../../index.js";
import type { AuthService } from "../../services/auth-service.js";
import { requireViewerContext } from "../auth-middleware.js";
import { requireRole } from "../require-role.js";

/**
 * `POST /auth/login`. Register this before the auth middleware: no session
 * exists yet at the point of logging in.
 */
export function registerLoginRoute(app: Express, authService: AuthService): void {
  app.post("/auth/login", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.login(req.body as LoginRequest);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });
}

/**
 * `GET /me`. Who the caller is and what tier they hold.
 *
 * The front end cannot show or hide anything by role without this: a session id
 * says a caller is signed in, not what they may do. It is a display aid only -
 * every route still refuses on its own, so a stale or tampered answer gains
 * nobody anything.
 */
export function registerIdentityRoute(app: Express): void {
  app.get("/me", (req: Request, res: Response) => {
    const context = requireViewerContext(req);
    res.status(200).json({ userId: context.userId, role: context.viewerRole });
  });
}

/**
 * Account management. Every route needs a session; all but the caller's own
 * password change need an Administrator.
 */
export function registerAccountRoutes(app: Express, authService: AuthService): void {
  app.post("/account/password", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.changePassword(
        requireViewerContext(req).userId,
        req.body as ChangePasswordRequest,
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/members/:userId/password",
    requireRole("ADMINISTRATOR"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { newPassword } = (req.body ?? {}) as { newPassword?: unknown };
        await authService.resetMemberPassword(
          requireViewerContext(req),
          req.params.userId as UserId,
          newPassword,
        );
        res.status(204).end();
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/members", requireRole("ADMINISTRATOR"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(await authService.listMembers(requireViewerContext(req)));
    } catch (error) {
      next(error);
    }
  });

  app.post("/accounts", requireRole("ADMINISTRATOR"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await authService.createAccount(
        req.body as CreateAccountRequest,
        requireViewerContext(req),
      );
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });
}
