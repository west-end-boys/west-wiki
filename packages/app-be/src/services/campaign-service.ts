import type {
  ActivationPolicy,
  CampaignView,
  EditCampaignRequest,
  LocationId,
} from "../index.js";
import { DomainError } from "../domain/domain-error.js";
import { hasAtLeast } from "../domain/role.js";
import type { ActorContext, KnowledgeBaseGateway } from "../kb/knowledge-base-gateway.js";
import type { CampaignStore } from "../store/campaign-store.js";

const ACTIVATION_POLICIES: ReadonlySet<string> = new Set<ActivationPolicy>([
  "AUTOMATIC",
  "GM_APPROVAL",
]);
const MIN_ROSTER_SIZE = 1;
const MIN_DOWNTIME_ALLOWANCE = 0;
/** A journey has to span at least the day it starts on. */
const MIN_TRAVEL_DAYS = 1;

/** The settings an edit may name, by group. Anything else is refused. */
const EDITABLE_FIELDS = {
  campaign: new Set(["name", "characterRules", "downtimeRules", "travelRules"]),
  characterRules: new Set(["maxRosterSize", "activationPolicy", "startingLocationIds"]),
  downtimeRules: new Set(["maxActivitiesBetweenExpeditions"]),
  travelRules: new Set(["durationDays"]),
};

/**
 * Campaign configuration, which the application owns
 * (doc/adr/002-application-owned-identity-and-scheduling-state.md). Changing it
 * is the Administrator tier's (doc/app-be/adr/004-role-based-permission-tiers.md).
 */
export class CampaignService {
  constructor(
    private readonly campaignStore: CampaignStore,
    private readonly kb: KnowledgeBaseGateway,
  ) {}

  /**
   * An Administrator changes campaign settings. The request is untrusted JSON:
   * its shape and every value are checked before anything is merged, and a
   * refused edit writes nothing. Lowering the roster limit deactivates no one;
   * it only blocks new activations.
   */
  async editCampaign(request: unknown, context: ActorContext): Promise<CampaignView> {
    if (!hasAtLeast(context.viewerRole, "ADMINISTRATOR")) {
      throw new DomainError("FORBIDDEN", "Only an Administrator may change campaign settings.");
    }
    const campaign = await this.campaignStore.getCampaign();
    if (!campaign) {
      throw new DomainError("NOT_FOUND", "Campaign was not found.");
    }

    const edit = parseEdit(request);
    const startingLocationIds = edit.characterRules?.startingLocationIds;
    if (startingLocationIds) {
      await this.validateStartingLocations(startingLocationIds, context);
    }

    return this.campaignStore.updateCampaign({
      ...campaign,
      name: edit.name ?? campaign.name,
      characterRules: { ...campaign.characterRules, ...edit.characterRules },
      downtimeRules: { ...campaign.downtimeRules, ...edit.downtimeRules },
      travelRules: { ...campaign.travelRules, ...edit.travelRules },
    });
  }

  /** Every starting location must be one the KB knows, and none may repeat. */
  private async validateStartingLocations(
    startingLocationIds: LocationId[],
    context: ActorContext,
  ): Promise<void> {
    const known = new Set((await this.kb.listLocations(context)).map((location) => location.id));
    const seen = new Set<LocationId>();
    for (const locationId of startingLocationIds) {
      if (!known.has(locationId) || seen.has(locationId)) {
        throw new DomainError(
          "INVALID_STARTING_LOCATION",
          seen.has(locationId)
            ? "A starting location is listed more than once."
            : "A starting location is not a known location.",
          { startingLocationId: locationId },
        );
      }
      seen.add(locationId);
    }
  }
}

function refuse(field: string, message: string): never {
  throw new DomainError("DOMAIN_VALIDATION_FAILED", message, { field });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A record whose keys are all in `allowed`; refuses anything else. */
function fieldsOf(value: unknown, group: keyof typeof EDITABLE_FIELDS): Record<string, unknown> {
  if (!isRecord(value)) refuse(group, `${group} must be an object.`);
  for (const key of Object.keys(value)) {
    if (!EDITABLE_FIELDS[group].has(key)) {
      const path = group === "campaign" ? key : `${group}.${key}`;
      refuse(path, `${path} is not a campaign setting that can be changed.`);
    }
  }
  return value;
}

function wholeNumberAtLeast(value: unknown, minimum: number, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    refuse(field, `${field} must be a whole number of at least ${minimum}.`);
  }
  return value;
}

/** Check the request's shape and values, and return it typed. */
function parseEdit(request: unknown): EditCampaignRequest {
  const fields = fieldsOf(request, "campaign");
  const edit: EditCampaignRequest = {};

  if (fields.name !== undefined) {
    if (typeof fields.name !== "string" || fields.name.trim() === "") {
      refuse("name", "name must be a non-empty string.");
    }
    edit.name = fields.name.trim();
  }
  if (fields.characterRules !== undefined) {
    edit.characterRules = parseCharacterRules(fieldsOf(fields.characterRules, "characterRules"));
  }
  if (fields.downtimeRules !== undefined) {
    const downtime = fieldsOf(fields.downtimeRules, "downtimeRules");
    edit.downtimeRules = {};
    if (downtime.maxActivitiesBetweenExpeditions !== undefined) {
      edit.downtimeRules.maxActivitiesBetweenExpeditions = wholeNumberAtLeast(
        downtime.maxActivitiesBetweenExpeditions,
        MIN_DOWNTIME_ALLOWANCE,
        "downtimeRules.maxActivitiesBetweenExpeditions",
      );
    }
  }
  if (fields.travelRules !== undefined) {
    const travel = fieldsOf(fields.travelRules, "travelRules");
    edit.travelRules = {};
    if (travel.durationDays !== undefined) {
      edit.travelRules.durationDays = wholeNumberAtLeast(
        travel.durationDays,
        MIN_TRAVEL_DAYS,
        "travelRules.durationDays",
      );
    }
  }
  return edit;
}

function parseCharacterRules(rules: Record<string, unknown>): EditCampaignRequest["characterRules"] {
  const parsed: NonNullable<EditCampaignRequest["characterRules"]> = {};
  if (rules.maxRosterSize !== undefined) {
    parsed.maxRosterSize = wholeNumberAtLeast(
      rules.maxRosterSize,
      MIN_ROSTER_SIZE,
      "characterRules.maxRosterSize",
    );
  }
  if (rules.activationPolicy !== undefined) {
    if (typeof rules.activationPolicy !== "string" || !ACTIVATION_POLICIES.has(rules.activationPolicy)) {
      refuse(
        "characterRules.activationPolicy",
        `characterRules.activationPolicy must be one of ${[...ACTIVATION_POLICIES].join(", ")}.`,
      );
    }
    parsed.activationPolicy = rules.activationPolicy as ActivationPolicy;
  }
  if (rules.startingLocationIds !== undefined) {
    const ids = rules.startingLocationIds;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
      refuse("characterRules.startingLocationIds", "characterRules.startingLocationIds must be a list of location ids.");
    }
    parsed.startingLocationIds = ids as LocationId[];
  }
  return parsed;
}
