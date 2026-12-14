// Pure helpers for the contact form, kept out of the component so they can be
// unit-tested without a browser.

// The backend accepts up to 7 days; a tab left open longer must still submit.
const MAX_ELAPSED_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Builds the JSON body for POST /api/contact. Only the fields the backend
 * accepts are sent; the consent checkbox is enforced client-side and never sent.
 */
export function buildContactPayload(formData, { startedAt, now = Date.now(), recaptchaToken } = {}) {
  const read = (name) => String(formData.get(name) ?? "").trim();

  const payload = {
    firstName: read("firstName"),
    lastName: read("lastName"),
    email: read("email"),
    phone: read("phone"),
    message: read("message"),
    // Honeypot: hidden from people, so it is empty unless a bot fills it in.
    website: String(formData.get("website") ?? ""),
    // How long the form was open; instant submissions are a bot signal.
    elapsedMs: Math.min(MAX_ELAPSED_MS, Math.max(0, Math.round(now - startedAt))),
  };

  const service = read("service");
  if (service) payload.service = service;
  if (recaptchaToken) payload.recaptchaToken = recaptchaToken;

  return payload;
}

/** Visitor-facing message for a failed submission. */
export function describeSubmitError(error) {
  if (error?.name === "AbortError") {
    return "The server is waking up. Please wait a moment and try again.";
  }
  if (error?.message === "Failed to fetch" || error?.message === "Load failed") {
    return "Could not reach the server. Please check your connection and try again.";
  }
  return error?.message || "Something went wrong. Please try again in a few minutes.";
}
