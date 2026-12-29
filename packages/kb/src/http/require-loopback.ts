import { BlockList, isIP } from "node:net";

import type { NextFunction, Request, Response } from "express";

import { HttpError } from "./http-error.js";

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addAddress("::1", "ipv6");

const LOCAL_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "[::1]"];

/**
 * Refuse anything from another machine, and anything a web page could send by
 * pointing its own domain at this one (DNS rebinding): the browser would treat
 * the KB as part of that page's site, but would still name the page's domain
 * in the Host header.
 */
export function requireLoopback(request: Request, _response: Response, next: NextFunction): void {
  if (!isLoopback(request.socket.remoteAddress)) {
    throw new HttpError(403, "The KB serves this machine only");
  }
  if (!LOCAL_HOSTS.includes(request.hostname)) {
    throw new HttpError(403, "The KB must be addressed as localhost");
  }
  next();
}

function isLoopback(address = ""): boolean {
  const family = isIP(address);
  // An IPv4 address mapped into IPv6 is checked against the IPv4 rule.
  return family !== 0 && LOOPBACK.check(address, family === 4 ? "ipv4" : "ipv6");
}
