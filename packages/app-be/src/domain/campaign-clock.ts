import type { LocalDate } from "../index.js";

/**
 * What day it is in the campaign.
 *
 * One campaign day equals one real-world day, measured in the campaign's
 * configured timezone (doc/app-be/REQUIREMENTS.md, "One day equals one day").
 * Services depend on this interface rather than on the system clock, so tests
 * can run on any date.
 */
export interface CampaignClock {
  /** Today's date in the campaign's timezone, as YYYY-MM-DD. */
  today(): LocalDate;
}

/** A CampaignClock reading the real time, or an injected `now` in tests. */
export class SystemCampaignClock implements CampaignClock {
  private readonly formatter: Intl.DateTimeFormat;

  /**
   * @param timezone - an IANA timezone, such as `Campaign.timezone`
   * @param now - the current instant; defaults to the system clock
   * @throws if `timezone` is not a timezone the runtime recognises, so a typo
   *   in campaign configuration fails at startup rather than on first use
   */
  constructor(
    timezone: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    try {
      this.formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch {
      throw new Error(`Unknown campaign timezone: ${timezone}`);
    }
  }

  today(): LocalDate {
    // formatToParts rather than format: locale output order and separators
    // vary, but the parts do not.
    const parts = this.formatter.formatToParts(this.now());
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  }
}
