export interface LoginResult {
  sessionId: string;
  userId: string;
}

export interface CampaignView {
  id: string;
  name: string;
  gameSystem: string;
  timezone: string;
}

export interface LocationSummary {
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
  currentLocation?: LocationSummary;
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

export interface CharacterCommandResult {
  character: CharacterDetail;
  eventIds?: string[];
}

interface ApiErrorBody {
  code?: string;
  message?: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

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
    );
  }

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
