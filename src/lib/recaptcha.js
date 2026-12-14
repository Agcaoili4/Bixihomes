// reCAPTCHA (Google Cloud, score-based key) for the contact form.
//
// The script is loaded lazily, only after the visitor ticks the Privacy Policy
// consent box, so nothing is sent to Google before consent. The site key is
// public by design; the matching API key stays on the backend.
// Docs: https://docs.cloud.google.com/recaptcha/docs/instrument-web-pages

export const RECAPTCHA_CONTACT_ACTION = "contact_submit"; // must match the backend

const SCRIPT_URL = "https://www.google.com/recaptcha/enterprise.js";

const withTimeout = (promise, ms, label) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

const injectScript = (siteKey) =>
  new Promise((resolve, reject) => {
    const existing = window.grecaptcha?.enterprise;
    if (existing) {
      existing.ready(() => resolve(existing));
      return;
    }

    const script = document.createElement("script");
    script.src = `${SCRIPT_URL}?render=${encodeURIComponent(siteKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const enterprise = window.grecaptcha?.enterprise;
      if (!enterprise) {
        reject(new Error("reCAPTCHA did not initialise"));
        return;
      }
      enterprise.ready(() => resolve(enterprise));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("reCAPTCHA failed to load"));
    };
    document.head.appendChild(script);
  });

/**
 * @param {{ siteKey?: string, loadScript?: (siteKey: string) => Promise<any>, timeoutMs?: number }} options
 */
export const createRecaptchaClient = ({ siteKey, loadScript = injectScript, timeoutMs = 10000 } = {}) => {
  const key = typeof siteKey === "string" ? siteKey.trim() : "";
  let loading = null;

  const load = () => {
    if (!key) return Promise.resolve(null);
    if (!loading) {
      loading = withTimeout(loadScript(key), timeoutMs, "reCAPTCHA load").catch((error) => {
        loading = null; // allow a later retry, e.g. after a flaky connection
        throw error;
      });
    }
    return loading;
  };

  return {
    enabled: Boolean(key),
    /** Start loading early (best effort); errors surface again at submit time. */
    preload() {
      load().catch(() => {});
    },
    /** Fresh single-use token for `action`, or undefined when reCAPTCHA is not configured. */
    async getToken(action) {
      if (!key) return undefined;
      const enterprise = await load();
      return withTimeout(enterprise.execute(key, { action }), timeoutMs, "reCAPTCHA execute");
    },
  };
};

export const recaptcha = createRecaptchaClient({
  siteKey: import.meta.env.VITE_RECAPTCHA_SITE_KEY,
});
