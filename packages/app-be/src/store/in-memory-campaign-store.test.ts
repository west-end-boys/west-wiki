import { describeCampaignStoreContract } from "./campaign-store.contract.js";
import { InMemoryCampaignStore } from "./in-memory-campaign-store.js";

describeCampaignStoreContract("InMemoryCampaignStore", () => new InMemoryCampaignStore());
