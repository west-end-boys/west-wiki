import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";

import { requireRole } from "./require-role.js";

function responseStub(): Response {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
  } as unknown as Response;
  vi.mocked(res.status).mockReturnValue(res);
  return res;
}

describe("requireRole", () => {
  it("allows a role at the required rank", () => {
    const req = {
      viewerContext: { userId: "gm-1", viewerRole: "GM" },
    } as Request;
    const res = responseStub();
    const next = vi.fn() as NextFunction;

    requireRole("GM")(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("allows a higher role than the required rank", () => {
    const req = {
      viewerContext: { userId: "admin-1", viewerRole: "ADMINISTRATOR" },
    } as Request;
    const res = responseStub();
    const next = vi.fn() as NextFunction;

    requireRole("GM")(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("rejects a lower role", () => {
    const req = {
      viewerContext: { userId: "player-1", viewerRole: "PLAYER" },
    } as Request;
    const res = responseStub();
    const next = vi.fn() as NextFunction;

    requireRole("GM")(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
  });
});

describe("requireRole with a role it does not recognise", () => {
  it("refuses it, rather than letting it through", () => {
    // The type says this cannot happen: req.viewerContext is a
    // MemberViewerContext. But the role is read from a database row, and the
    // two rank tables this check could use disagree about the unknown case -
    // one denies, the other admits. Pin the safe answer.
    const req = {
      viewerContext: { userId: "odd-1", viewerRole: "SUPERUSER" },
    } as unknown as Request;
    const res = responseStub();
    const next = vi.fn() as NextFunction;

    requireRole("PLAYER")(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
