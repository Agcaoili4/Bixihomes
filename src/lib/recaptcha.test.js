import { describe, it, expect, vi } from "vitest";
import { createRecaptchaClient, RECAPTCHA_CONTACT_ACTION } from "./recaptcha";

const fakeEnterprise = (token = "tok_abc") => ({ execute: vi.fn(async () => token) });

describe("recaptcha client", () => {
  it("is disabled and loads nothing without a site key", async () => {
    const loadScript = vi.fn();
    const client = createRecaptchaClient({ siteKey: "  ", loadScript });

    expect(client.enabled).toBe(false);
    client.preload();
    await expect(client.getToken(RECAPTCHA_CONTACT_ACTION)).resolves.toBeUndefined();
    expect(loadScript).not.toHaveBeenCalled();
  });

  it("loads the script once and executes the contact action with the site key", async () => {
    const enterprise = fakeEnterprise();
    const loadScript = vi.fn(async () => enterprise);
    const client = createRecaptchaClient({ siteKey: "site-key-123", loadScript });

    client.preload();
    await expect(client.getToken(RECAPTCHA_CONTACT_ACTION)).resolves.toBe("tok_abc");
    await client.getToken(RECAPTCHA_CONTACT_ACTION);

    expect(loadScript).toHaveBeenCalledOnce();
    expect(loadScript).toHaveBeenCalledWith("site-key-123");
    expect(enterprise.execute).toHaveBeenCalledWith("site-key-123", { action: "contact_submit" });
    expect(enterprise.execute).toHaveBeenCalledTimes(2); // fresh token per submit
  });

  it("does not load anything until asked (consent comes first)", () => {
    const loadScript = vi.fn(async () => fakeEnterprise());
    createRecaptchaClient({ siteKey: "site-key-123", loadScript });
    expect(loadScript).not.toHaveBeenCalled();
  });

  it("surfaces a load failure and retries on the next attempt", async () => {
    const loadScript = vi
      .fn()
      .mockRejectedValueOnce(new Error("blocked"))
      .mockResolvedValueOnce(fakeEnterprise("tok_retry"));
    const client = createRecaptchaClient({ siteKey: "site-key-123", loadScript });

    await expect(client.getToken(RECAPTCHA_CONTACT_ACTION)).rejects.toThrow("blocked");
    await expect(client.getToken(RECAPTCHA_CONTACT_ACTION)).resolves.toBe("tok_retry");
  });

  it("times out instead of hanging the form", async () => {
    vi.useFakeTimers();
    try {
      const loadScript = vi.fn(() => new Promise(() => {}));
      const client = createRecaptchaClient({ siteKey: "site-key-123", loadScript, timeoutMs: 50 });
      const pending = client.getToken(RECAPTCHA_CONTACT_ACTION);
      const assertion = expect(pending).rejects.toThrow(/timed out/);
      await vi.advanceTimersByTimeAsync(60);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
