import { describe, it, expect } from "vitest";
import { isAnalyticsConfigured, sanitizePageLocation } from "./analytics";

describe("analytics", () => {
  it("is off unless VITE_GA_MEASUREMENT_ID is set at build time", () => {
    expect(isAnalyticsConfigured).toBe(false);
  });

  it.each([
    ["https://www.bixihomes.com/?service=Roofing&message=Call%20me%20at%20403", "https://www.bixihomes.com/"],
    ["https://www.bixihomes.com/gallery#contact", "https://www.bixihomes.com/gallery"],
    ["https://www.bixihomes.com/gallery?utm_source=x", "https://www.bixihomes.com/gallery"],
  ])("strips query strings and fragments from %s", (href, expected) => {
    expect(sanitizePageLocation(href)).toBe(expected);
  });

  it("returns an empty string for an unparsable URL", () => {
    expect(sanitizePageLocation("not a url")).toBe("");
  });
});
