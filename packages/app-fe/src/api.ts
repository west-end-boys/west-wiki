export interface LoginResult {
  sessionId: string;
  userId: string;
}

export interface CampaignView {
  id: string;
  name: string;
  gameSystem: string;
  timezone: string;
  /** Settings an Administrator may change (#167). */
  characterRules: {
    maxRosterSize: number;
    activationPolicy: "AUTOMATIC" | "GM_APPROVAL";
    /** Optional in older stored campaigns, which predate starting locations. */
    startingLocationIds?: string[];
  };
  downtimeRules: {
    maxActivitiesBetweenExpeditions: number;
    /** What a player may schedule, in the order they are offered (#112). */
    types: DowntimeType[];
  };
  travelRules: { durationDays: number };
}

/** A location, as the back end projects it (ADR 005's kind and scale; #100's region). */
export type LocationSummary =
  | { id: string; name: string; kind: "settlement"; scale: string; regionId: string }
  | { id: string; name: string; kind: "point-of-interest"; regionId: string };

/**
 * An item type from the game system's catalog - application-owned reference
 * data (ADR 008). `costCp` is the book's price in copper pieces and is null
 * where the book fixes none; `costQuantity` is how many units that price buys,
 * and `perSlot` how many share one gear slot.
 */
/** What a kit holds. Quantities are of the referenced item's own units. */
export interface KitContent {
  itemId: string;
  quantity: number;
}

export interface CatalogItem {
  id: string;
  name: string;
  category: "gear" | "armor" | "weapon" | "kit";
  costCp: number | null;
  costQuantity: number;
  slots: number;
  perSlot: number;
  firstFree?: boolean;
  /** Present on a kit: adding one adds each of these rather than the bundle. */
  kit?: { contents: KitContent[] };
  description: string;
}

export interface ItemCatalog {
  gameSystem: string;
  source: string;
  items: CatalogItem[];
}

/** One option a character sheet offers for a field the rules close off. */
export interface CharacterOption {
  id: string;
  name: string;
}

export interface CharacterOptions {
  gameSystem: string;
  source: string;
  alignments: CharacterOption[];
  ancestries: CharacterOption[];
  /** The core classes. Regional ones arrive with campaign availability (#61). */
  classes: CharacterOption[];
}

/** What a player must supply when scheduling an activity. */
export interface DowntimeTypeField {
  key: string;
  label: string;
  required: boolean;
}

/**
 * One downtime activity the campaign offers.
 *
 * Withdrawn, never deleted: an existing commitment keeps its type. The id is
 * the stable key and never changes once set, even when the name does.
 */
export interface DowntimeType {
  id: string;
  name: string;
  description: string;
  usesAllowance: boolean;
  withdrawn: boolean;
  fields: DowntimeTypeField[];
}

/** Who the caller is, so the front end can show or hide by role. */
export type MembershipRole = "PLAYER" | "GM" | "ADMINISTRATOR";

export interface MeView {
  userId: string;
  role: MembershipRole;
}

/** One campaign member, as an Administrator sees them. */
export interface MemberView {
  userId: string;
  email: string;
  role: MembershipRole;
  status: "ACTIVE" | "SUSPENDED";
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

/** Every earlier session has ended; this is the caller's new one. */
export interface ChangePasswordResult {
  sessionId: string;
}

export interface CreateAccountRequest {
  email: string;
  password: string;
  role: MembershipRole;
}

export interface CreateAccountResult {
  user: { id: string; email: string; createdAt: string };
  membership: { userId: string; campaignId: string; role: MembershipRole; status: MemberView["status"] };
}

/** A patch of campaign settings; only what changed is sent. */
export interface EditCampaignRequest {
  name?: string;
  characterRules?: Partial<CampaignView["characterRules"]>;
  /** `types` is sent whole, not merged: a list has no key to patch against. */
  downtimeRules?: Partial<CampaignView["downtimeRules"]>;
  travelRules?: Partial<CampaignView["travelRules"]>;
}

export interface RegionSummary {
  id: string;
  name: string;
}

export type CharacterLifecycleStatus =
  | "DRAFT"
  | "ACTIVE"
  | "MISSING"
  | "RETIRED"
  | "DEAD"
  | "ARCHIVED";

export interface CharacterSummary {
  id: string;
  version: number;
  name: string;
  lifecycleStatus: CharacterLifecycleStatus;
  /**
   * Absent when the character is nowhere. `{ disclosed: false }` when they are
   * somewhere the viewer may not see, which is a different thing.
   */
  currentLocation?: { disclosed: true; entity: LocationSummary } | { disclosed: false };
  countsAgainstRosterLimit: boolean;
}

export interface CharacterDetail extends CharacterSummary {
  campaignId: string;
  ownerUserId: string;
  gameSystem: string;
  gameData: Record<string, unknown>;
  createdAt: string;
  retiredAt?: string;
}

/** Retire at a place the viewer can see; the narrative is optional (#171). */
export interface RetireCharacterRequest {
  locationId: string;
  narrative?: string;
}

export interface CharacterCommandResult {
  character: CharacterDetail;
  eventIds?: string[];
}

interface ApiErrorBody {
  code?: string;
  message?: string;
  details?: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    /** What the server said about the failure beyond its code, e.g. which fields. */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const HTTP_NO_CONTENT = 204;

async function request<T>(
  path: string,
  init: RequestInit = {},
  sessionId?: string,
): Promise<T> {
  const headers = new Headers(init.headers);

  if (init.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (sessionId) {
    headers.set("Authorization", `Bearer ${sessionId}`);
  }

  const response = await fetch(`/api${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let body: ApiErrorBody = {};
    try {
      body = (await response.json()) as ApiErrorBody;
    } catch {
      // An HTTP status and generic message are still enough to report the failure.
    }

    throw new ApiError(
      response.status,
      body.code,
      body.message ?? `Request failed with status ${response.status}.`,
      body.details,
    );
  }

  // 204 No Content has no body to parse; the caller asked for nothing back.
  if (response.status === HTTP_NO_CONTENT) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  login(email: string, password: string): Promise<LoginResult> {
    return request<LoginResult>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  getCampaign(sessionId: string): Promise<CampaignView> {
    return request<CampaignView>("/campaign", {}, sessionId);
  },

  getCharacters(sessionId: string): Promise<CharacterSummary[]> {
    return request<CharacterSummary[]>("/characters", {}, sessionId);
  },

  /** Where a new character may start: campaign configuration (ADR 005). */
  listStartingLocations(sessionId: string): Promise<LocationSummary[]> {
    return request<LocationSummary[]>("/locations?startingLocation=true", {}, sessionId);
  },

  /**
   * The game system's item catalog. Takes no session: it is public rulebook
   * reference data, and the sheet may want it before anyone has logged in.
   */
  listItems(): Promise<ItemCatalog> {
    return request<ItemCatalog>("/items", {});
  },

  /**
   * The game system's character options - the values the sheet's dropdowns
   * offer. Public rulebook reference data, so it takes no session, same as the
   * item catalog.
   */
  listCharacterOptions(): Promise<CharacterOptions> {
    return request<CharacterOptions>("/character-options", {});
  },

  /**
   * Who the caller is. A display aid only: every route refuses on its own, so
   * a stale answer hides a button and grants nothing.
   */
  getMe(sessionId: string): Promise<MeView> {
    return request<MeView>("/me", {}, sessionId);
  },

  /** The caller's own password. The session sent ends; use the returned one. */
  changePassword(sessionId: string, change: ChangePasswordRequest): Promise<ChangePasswordResult> {
    return request<ChangePasswordResult>(
      "/account/password",
      { method: "POST", body: JSON.stringify(change) },
      sessionId,
    );
  },

  /**
   * Administrator-only: a new password for another member, whose sessions all
   * end. No email is sent, so the Administrator passes it on.
   */
  resetMemberPassword(sessionId: string, userId: string, newPassword: string): Promise<void> {
    return request<void>(
      `/members/${encodeURIComponent(userId)}/password`,
      { method: "POST", body: JSON.stringify({ newPassword }) },
      sessionId,
    );
  },

  /** Administrator-only; anyone else gets FORBIDDEN. */
  listMembers(sessionId: string): Promise<MemberView[]> {
    return request<MemberView[]>("/members", {}, sessionId);
  },

  /** Administrator-only. No email is sent yet, so the login must be passed on. */
  createAccount(sessionId: string, account: CreateAccountRequest): Promise<CreateAccountResult> {
    return request<CreateAccountResult>(
      "/accounts",
      { method: "POST", body: JSON.stringify(account) },
      sessionId,
    );
  },

  editCampaign(sessionId: string, patch: EditCampaignRequest): Promise<CampaignView> {
    return request<CampaignView>(
      "/campaign/edit",
      { method: "POST", body: JSON.stringify(patch) },
      sessionId,
    );
  },

  listRegions(sessionId: string): Promise<RegionSummary[]> {
    return request<RegionSummary[]>("/regions", {}, sessionId);
  },

  retireCharacter(
    sessionId: string,
    characterId: string,
    retirement: RetireCharacterRequest,
  ): Promise<CharacterCommandResult> {
    return request<CharacterCommandResult>(
      `/characters/${encodeURIComponent(characterId)}/retire`,
      {
        method: "POST",
        body: JSON.stringify(retirement),
      },
      sessionId,
    );
  },

  activateCharacter(
    sessionId: string,
    characterId: string,
    startingLocationId: string,
  ): Promise<CharacterCommandResult> {
    return request<CharacterCommandResult>(
      `/characters/${encodeURIComponent(characterId)}/activate`,
      {
        method: "POST",
        body: JSON.stringify({ startingLocationId }),
      },
      sessionId,
    );
  },

  getCharacter(sessionId: string, characterId: string): Promise<CharacterDetail> {
    return request<CharacterDetail>(
      `/characters/${encodeURIComponent(characterId)}`,
      {},
      sessionId,
    );
  },

  createCharacter(
    sessionId: string,
    name: string,
    gameData: Record<string, unknown>,
  ): Promise<CharacterCommandResult> {
    return request<CharacterCommandResult>(
      "/characters",
      {
        method: "POST",
        body: JSON.stringify({ name, gameData }),
      },
      sessionId,
    );
  },

  editCharacter(
    sessionId: string,
    characterId: string,
    expectedVersion: number,
    name: string,
    gameData: Record<string, unknown>,
  ): Promise<CharacterCommandResult> {
    return request<CharacterCommandResult>(
      `/characters/${encodeURIComponent(characterId)}/edit`,
      {
        method: "POST",
        body: JSON.stringify({ expectedVersion, name, gameData }),
      },
      sessionId,
    );
  },
};
