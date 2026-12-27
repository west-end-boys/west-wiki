import { buildAppServer, type AppServer, type AppServerOptions, type FirstAdministrator } from "./app-server.js";

/**
 * The production Administrator's password is the first account exposed to the
 * internet, so it has a floor. Account creation has no password rule yet;
 * #109 decides one for every account.
 */
export const MIN_ADMIN_PASSWORD_LENGTH = 12;

const ADMIN_EMAIL_VARIABLE = "APP_ADMIN_EMAIL";
const ADMIN_PASSWORD_VARIABLE = "APP_ADMIN_PASSWORD";

export interface ProductionServerOptions
  extends Omit<AppServerOptions, "firstAdministrator" | "seedCharacters"> {
  /** Where the first Administrator's credentials are read from: process.env in start.ts. */
  env: Record<string, string | undefined>;
}

/**
 * The server for anything reachable from outside, such as a playtest through a
 * tunnel. Unlike the dev server it has no committed Administrator password and
 * seeds no test character. A new database takes its first Administrator from
 * APP_ADMIN_EMAIL and APP_ADMIN_PASSWORD and refuses to start without them; an
 * existing database needs neither and is never overwritten by them.
 */
export function buildProductionServer(options: ProductionServerOptions): Promise<AppServer> {
  const { env, ...paths } = options;
  return buildAppServer({ ...paths, firstAdministrator: () => administratorFrom(env) });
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
