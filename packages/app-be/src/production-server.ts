import { buildAppServer, type AppServer, type AppServerOptions, type FirstAdministrator } from "./app-server.js";
import { MIN_PASSWORD_LENGTH } from "./auth/password-rule.js";

/**
 * The production Administrator's password is the first account exposed to the
 * internet. It meets the same rule as every other account (#109).
 */
export const MIN_ADMIN_PASSWORD_LENGTH = MIN_PASSWORD_LENGTH;

const ADMIN_EMAIL_VARIABLE = "APP_ADMIN_EMAIL";
const ADMIN_PASSWORD_VARIABLE = "APP_ADMIN_PASSWORD";

const KB_URL_VARIABLE = "KB_URL";

/**
 * Where the KB serves by default: the loopback address and the port
 * `packages/kb/src/config.ts` listens on unless `KB_PORT` says otherwise. The
 * KB refuses to be addressed as anything but localhost, so this is not a value
 * that can point at another machine.
 */
export const DEFAULT_KB_URL = "http://127.0.0.1:7390";

export interface ProductionServerOptions
  extends Omit<AppServerOptions, "firstAdministrator" | "seedCharacters" | "kb"> {
  /**
   * Where the first Administrator's credentials and the KB's address are read
   * from: process.env in start.ts.
   */
  env: Record<string, string | undefined>;
}

/**
 * The server for anything reachable from outside, such as a playtest through a
 * tunnel. Unlike the dev server it has no committed Administrator password and
 * seeds no test character. A new database takes its first Administrator from
 * APP_ADMIN_EMAIL and APP_ADMIN_PASSWORD and refuses to start without them; an
 * existing database needs neither and is never overwritten by them.
 *
 * World knowledge comes from the KB service, never a stand-in: the KB must be
 * running, with the map imported, before a character can be placed. See
 * doc/PLAYTEST.md.
 */
export function buildProductionServer(options: ProductionServerOptions): Promise<AppServer> {
  const { env, ...paths } = options;
  return buildAppServer({
    ...paths,
    kb: { kind: "service", baseUrl: env[KB_URL_VARIABLE]?.trim() || DEFAULT_KB_URL },
    firstAdministrator: () => administratorFrom(env),
  });
}

function administratorFrom(env: Record<string, string | undefined>): FirstAdministrator {
  const email = env[ADMIN_EMAIL_VARIABLE]?.trim();
  const password = env[ADMIN_PASSWORD_VARIABLE];
  const missing = [
    ...(email ? [] : [ADMIN_EMAIL_VARIABLE]),
    ...(password ? [] : [ADMIN_PASSWORD_VARIABLE]),
  ];
  if (missing.length > 0 || email === undefined || password === undefined) {
    throw new Error(
      `A new database needs its first Administrator: set ${missing.join(" and ")}. ` +
        "They are read only to create the database, never to change an existing one.",
    );
  }
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `${ADMIN_PASSWORD_VARIABLE} must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`,
    );
  }
  return { email, password };
}
