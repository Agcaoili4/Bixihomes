// Optional Google Analytics 4. Entirely inactive unless VITE_GA_MEASUREMENT_ID
// is set at build time, and even then nothing loads until the visitor opts in.
//
// Privacy rules enforced here:
//   - no Google script, cookie or request before explicit consent;
//   - page URLs are sent without query string or fragment (the contact form can
//     be pre-filled through ?service=&message=);
//   - Google signals and ad personalisation are disabled;
//   - no form field values are ever sent; the only custom event carries no data.

const MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/;
export const CONSENT_STORAGE_KEY = "bixi:analytics-consent";
export const OPEN_PREFERENCES_EVENT = "bixi:open-analytics-preferences";

const rawId = String(import.meta.env.VITE_GA_MEASUREMENT_ID ?? "").trim();
export const MEASUREMENT_ID = MEASUREMENT_ID_PATTERN.test(rawId) ? rawId : "";
export const isAnalyticsConfigured = MEASUREMENT_ID !== "";

let loaded = false;

/** Origin + path only: drops ?query and #fragment, which may hold form text. */
export function sanitizePageLocation(href) {
  try {
    const url = new URL(href);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "";
  }
}

export function getStoredConsent() {
  try {
    const value = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    return null;
  }
}

function storeConsent(value) {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, value);
  } catch {
    // Storage blocked: the choice applies to this page view only.
  }
}

function enableAnalytics() {
  if (!isAnalyticsConfigured || typeof window === "undefined") return;
  window[`ga-disable-${MEASUREMENT_ID}`] = false;
  if (loaded) return;
  loaded = true;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments); // gtag requires the arguments object
  };
  window.gtag("js", new Date());
  window.gtag("config", MEASUREMENT_ID, {
    page_location: sanitizePageLocation(window.location.href),
    page_title: document.title,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`;
  document.head.appendChild(script);
}

function disableAnalytics() {
  if (!isAnalyticsConfigured || typeof window === "undefined") return;
  window[`ga-disable-${MEASUREMENT_ID}`] = true;

  // Remove GA cookies set under a previous "allow" (best effort: _ga, _ga_<id>).
  const domains = ["", window.location.hostname, `.${window.location.hostname.replace(/^www\./, "")}`];
  document.cookie
    .split(";")
    .map((cookie) => cookie.split("=")[0].trim())
    .filter((name) => name === "_ga" || name.startsWith("_ga_"))
    .forEach((name) => {
      domains.forEach((domain) => {
        document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
      });
    });
}

/** Applies a stored "granted" choice on page load. */
export function initAnalyticsFromStoredConsent() {
  if (getStoredConsent() === "granted") enableAnalytics();
}

export function setAnalyticsConsent(granted) {
  storeConsent(granted ? "granted" : "denied");
  if (granted) enableAnalytics();
  else disableAnalytics();
}

export function openAnalyticsPreferences() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_EVENT));
}

/** Counts a successful estimate request. Deliberately carries no parameters. */
export function trackLead() {
  if (!loaded || typeof window.gtag !== "function") return;
  if (window[`ga-disable-${MEASUREMENT_ID}`]) return;
  window.gtag("event", "generate_lead");
}
