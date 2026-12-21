import type { Express, NextFunction, Request, Response } from "express";

import type { CreateAccountRequest, LoginRequest } from "../../index.js";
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

/** Account management; requires an authenticated Administrator. */
export function registerAccountRoutes(app: Express, authService: AuthService): void {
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
