import { describe, it, expect } from "vitest";
import { buildContactPayload, describeSubmitError } from "./contactSubmission";

const form = (fields) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
};

const filled = {
  firstName: "  Jane ",
  lastName: "Doe",
  email: " jane@example.com ",
  phone: "(403) 555-0100",
  service: "Roofing",
  message: " Leaking roof ",
  website: "",
  consent: "on",
};

describe("buildContactPayload", () => {
  it("sends trimmed contact fields plus honeypot, fill time and token", () => {
    const payload = buildContactPayload(form(filled), {
      startedAt: 1_000,
      now: 9_400.6,
      recaptchaToken: "tok_123",
    });

    expect(payload).toEqual({
      firstName: "Jane",
      lastName: "Doe",
      email: "jane@example.com",
      phone: "(403) 555-0100",
      service: "Roofing",
      message: "Leaking roof",
      website: "",
      elapsedMs: 8401,
      recaptchaToken: "tok_123",
    });
  });

  it("never sends the consent checkbox", () => {
    const payload = buildContactPayload(form(filled), { startedAt: 0, now: 5000 });
    expect(payload).not.toHaveProperty("consent");
  });

  it("omits service when none is chosen and token when reCAPTCHA is off", () => {
    const payload = buildContactPayload(form({ ...filled, service: "" }), { startedAt: 0, now: 5000 });
    expect(payload).not.toHaveProperty("service");
    expect(payload).not.toHaveProperty("recaptchaToken");
  });

  it("passes a filled honeypot through unchanged so the server can reject it", () => {
    const payload = buildContactPayload(form({ ...filled, website: "http://spam.example" }), {
      startedAt: 0,
      now: 5000,
    });
    expect(payload.website).toBe("http://spam.example");
  });

  it("never reports a negative fill time (clock changes)", () => {
    const payload = buildContactPayload(form(filled), { startedAt: 10_000, now: 9_000 });
    expect(payload.elapsedMs).toBe(0);
  });

  it("caps the fill time at the backend's 7-day maximum (tab left open)", () => {
    const tenDays = 10 * 24 * 60 * 60 * 1000;
    const payload = buildContactPayload(form(filled), { startedAt: 0, now: tenDays });
    expect(payload.elapsedMs).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe("describeSubmitError", () => {
  it("explains a cold-start timeout", () => {
    const error = new DOMException("aborted", "AbortError");
    expect(describeSubmitError(error)).toMatch(/waking up/);
  });

  it.each(["Failed to fetch", "Load failed"])("explains a network failure (%s)", (message) => {
    expect(describeSubmitError(new TypeError(message))).toMatch(/Could not reach the server/);
  });

  it("shows the server's own message, e.g. a spam-check retry prompt", () => {
    const serverMessage = "Our spam check is temporarily unavailable, so your request wasn't sent.";
    expect(describeSubmitError(new Error(serverMessage))).toBe(serverMessage);
  });

  it("falls back to a generic message", () => {
    expect(describeSubmitError(undefined)).toMatch(/Something went wrong/);
  });
});
