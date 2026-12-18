import { describe, expect, it } from "vitest";

import { SystemCampaignClock } from "./campaign-clock.js";

const CHICAGO = "America/Chicago";

const clockAt = (instant: string, timezone = CHICAGO) =>
  new SystemCampaignClock(timezone, () => new Date(instant));

describe("SystemCampaignClock", () => {
  it("should return the campaign's date when it is still yesterday there", () => {
    // 03:30 UTC on the 18th is 21:30 on the 17th in Chicago (UTC-6 in December).
    expect(clockAt("2026-12-18T03:30:00Z").today()).toBe("2026-12-17");
  });

  it("should roll over at the campaign's midnight, not UTC's", () => {
    expect(clockAt("2026-12-18T05:59:59Z").today()).toBe("2026-12-17");
    expect(clockAt("2026-12-18T06:00:00Z").today()).toBe("2026-12-18");
  });

  it("should use the timezone it was given", () => {
    // The same instant is already the 18th in Tokyo (UTC+9).
    expect(clockAt("2026-12-17T16:00:00Z", "Asia/Tokyo").today()).toBe("2026-12-18");
  });

  it("should read the current instant on each call", () => {
    let instant = "2026-12-18T12:00:00Z";
    const clock = new SystemCampaignClock(CHICAGO, () => new Date(instant));

    expect(clock.today()).toBe("2026-12-18");
    instant = "2026-12-19T12:00:00Z";
    expect(clock.today()).toBe("2026-12-19");
  });

  it("should refuse an invalid timezone when constructed", () => {
    expect(() => new SystemCampaignClock("America/Chicgo")).toThrow("America/Chicgo");
  });
});
