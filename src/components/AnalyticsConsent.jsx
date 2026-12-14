import { useEffect, useState } from "react";
import {
  OPEN_PREFERENCES_EVENT,
  getStoredConsent,
  initAnalyticsFromStoredConsent,
  isAnalyticsConfigured,
  setAnalyticsConsent,
} from "../lib/analytics";
import { openPrivacyPolicy } from "./PrivacyPolicy";

// Small, non-blocking opt-in notice for Google Analytics. Renders nothing at
// all when analytics is not configured, so the default site is unchanged.
export default function AnalyticsConsent() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!isAnalyticsConfigured) return undefined;

    initAnalyticsFromStoredConsent();
    if (getStoredConsent() === null) setOpen(true);

    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_PREFERENCES_EVENT, reopen);
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, reopen);
  }, []);

  if (!isAnalyticsConfigured || !open) return null;

  const choose = (granted) => {
    setAnalyticsConsent(granted);
    setOpen(false);
  };

  return (
    <section
      aria-label="Analytics preferences"
      className="fixed inset-x-3 bottom-3 z-[110] mx-auto max-w-[560px] rounded-2xl bg-white p-4 sm:p-5 shadow-[0_20px_60px_-20px_rgba(17,17,17,0.45)] ring-1 ring-black/10"
    >
      <p className="font-body text-sm text-black/75 leading-relaxed">
        May we use Google Analytics cookies to see how visitors use this site? It
        is optional, and the details you type into our forms are never sent to
        analytics. See our{" "}
        <button
          type="button"
          onClick={openPrivacyPolicy}
          className="text-[#b9975b] font-semibold underline underline-offset-2 hover:text-[#111111]"
        >
          Privacy Policy
        </button>
        .
      </p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => choose(false)} className="ui-btn ui-btn-outline-dark">
          Decline
        </button>
        <button type="button" onClick={() => choose(true)} className="ui-btn ui-btn-primary">
          Allow analytics
        </button>
      </div>
    </section>
  );
}
