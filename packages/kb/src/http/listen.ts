import type { Server } from "node:http";

import type { Express } from "express";

export const LOOPBACK = "127.0.0.1";

/** Serve on the loopback interface, which is not configurable. Port 0 picks a free one. */
export function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, LOOPBACK, (error) => {
      if (error === undefined) resolve(server);
      else reject(error);
    });
  });
}
