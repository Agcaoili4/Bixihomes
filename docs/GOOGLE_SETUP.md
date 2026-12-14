# Google setup: reCAPTCHA, Search Console, Business Profile, Analytics

This guide covers the account and dashboard steps the site owner completes by
hand. The code is already in place; nothing here can be automated.

Contents:

1. [Configuration values](#1-configuration-values)
2. [reCAPTCHA (contact form bot protection)](#2-recaptcha-contact-form-bot-protection)
3. [Rolling out reCAPTCHA without breaking the live form](#3-rolling-out-recaptcha-without-breaking-the-live-form)
4. [Checking the client-IP (proxy) setting on Render](#4-checking-the-client-ip-proxy-setting-on-render)
5. [Google Search Console](#5-google-search-console)
6. [Google Business Profile](#6-google-business-profile)
7. [Google Analytics 4 (optional)](#7-google-analytics-4-optional)
8. [Structured data](#8-structured-data)
9. [Privacy Policy updates](#9-privacy-policy-updates)
10. [Free-tier limits and risks](#10-free-tier-limits-and-risks)

---

## 1. Configuration values

**Public values** are compiled into the website's JavaScript or HTML, so anyone
can read them. That is expected; they only work on the domains you allow.
**Secrets** must only ever be set on Render. Never put a secret in a `VITE_`
variable: everything with that prefix is published to every visitor.

### Vercel (frontend) — all public

Set under Vercel → Project → Settings → Environment Variables (Production), then
redeploy. Vite reads them at build time, so a change needs a new deploy.

| Variable | Required | Value |
|---|---|---|
| `VITE_API_BASE_URL` | yes (existing) | `https://bixihomes.onrender.com` |
| `VITE_RECAPTCHA_SITE_KEY` | for bot protection | reCAPTCHA **key ID** (site key) |
| `VITE_GOOGLE_SITE_VERIFICATION` | optional | Only the `content` value of Google's verification meta tag |
| `VITE_GA_MEASUREMENT_ID` | optional | GA4 measurement ID, `G-XXXXXXXXXX` |

### Render (backend)

Set under Render → bixihomes service → Environment.

| Variable | Secret? | Required | Value |
|---|---|---|---|
| `RECAPTCHA_API_KEY` | **SECRET** | for bot protection | Google Cloud API key restricted to the reCAPTCHA API |
| `RECAPTCHA_PROJECT_ID` | no | for bot protection | Google Cloud project ID (e.g. `bixi-homes-123456`) |
| `RECAPTCHA_SITE_KEY` | no (public) | for bot protection | Same key ID as `VITE_RECAPTCHA_SITE_KEY` |
| `RECAPTCHA_MODE` | no | see rollout | `monitor` during rollout, then `enforce` (the production default if unset) |
| `RECAPTCHA_MIN_SCORE` | no | optional | Default `0.5`. Free-tier scores are 0.1, 0.3, 0.7 or 0.9 |
| `RECAPTCHA_ALLOWED_HOSTNAMES` | no | optional | Default `www.bixihomes.com,bixihomes.com` |
| `RECAPTCHA_TIMEOUT_MS` | no | optional | Default `5000` |
| `CONTACT_MIN_FILL_MS` | no | optional | Default `3000` (faster submissions are rejected) |
| `TRUST_PROXY_HOPS` | no | optional | Default `2` in production; see section 4 |

The existing secrets (`RESEND_API_KEY`, `JWT_SECRET`, `ADMIN_PASSWORD_HASH`)
are unchanged.

---

## 2. reCAPTCHA (contact form bot protection)

The site uses Google's current reCAPTCHA product (score-based website key,
verified with the **CreateAssessment** API). Google's newer docs call the
product "Google Cloud Fraud Defense"; the console may still say reCAPTCHA. The
older `siteverify` endpoint is not used: Google lists it as legacy-only, and it
reports `success: true` once the free quota is exhausted.

### Steps

1. Go to <https://console.cloud.google.com/> and create a project (or pick an
   existing one) for Bixi Homes. Note its **project ID**.
2. **Leave billing disabled** unless you have decided otherwise (see section 10).
   Without billing the project is on the free *Essentials* tier.
3. Open **Security → reCAPTCHA** (search "reCAPTCHA" in the console). Enable
   the API if prompted (`recaptchaenterprise.googleapis.com`).
4. **Create key**:
   - Display name: `bixihomes.com contact form`
   - Platform: **Website**
   - Domains: `www.bixihomes.com` and `bixihomes.com` (do not add
     `localhost` to the production key; create a separate test key if needed)
   - Use a **score-based** key (no checkbox challenge)
   - Leave domain verification **on**
   - Copy the **key ID**: this is both `VITE_RECAPTCHA_SITE_KEY` and
     `RECAPTCHA_SITE_KEY`.
5. Create the backend credential: **APIs & Services → Credentials → Create
   credentials → API key**. Then **Edit API key**:
   - API restrictions: **Restrict key** → select only the reCAPTCHA API.
   - Optional: application restriction **IP addresses** using the outbound IPs
     shown in Render → service → *Connect* → *Outbound*.
   - Copy the key into Render as `RECAPTCHA_API_KEY`. Treat it as a password:
     never paste it into the frontend, Git, chat or email.

### What the backend checks on every submission

In order, before any email is sent:

1. Per-IP rate limit (5 contact requests per 15 minutes; 100 requests overall).
2. Field validation (Zod), as before.
3. Honeypot field must be empty.
4. The form must have been open for at least `CONTACT_MIN_FILL_MS`.
5. reCAPTCHA assessment: token present and valid, not expired (2 minutes), not
   reused, created for the `contact_submit` action, solved on an allowed
   hostname, score ≥ `RECAPTCHA_MIN_SCORE`.
6. Duplicate protection: the same request resent within 10 minutes is answered
   with success without sending a second email.

If Google cannot be reached, times out, or returns an error (including the
free-quota 429), the form **does not** send. The visitor gets an accessible,
retryable message that also points to the phone number and email.

---

## 3. Rolling out reCAPTCHA without breaking the live form

The backend refuses to **start** in production when reCAPTCHA is enabled but
its variables are missing, rather than silently running unprotected. Render's
docs say a deploy whose new instance never becomes healthy is cancelled and the
previous deploy keeps serving traffic, so a missing variable should show up as
a failed deploy, not a broken form. Render's docs do not say whether this also
holds on free instances, so **set the variables before pushing the code**.

1. Complete section 2 (key ID, API key, project ID).
2. **Render → Environment**: add `RECAPTCHA_PROJECT_ID`, `RECAPTCHA_API_KEY`,
   `RECAPTCHA_SITE_KEY`, and `RECAPTCHA_MODE=monitor`. Save.
3. Push the code to `main` (Render and Vercel both auto-deploy). Open Render →
   Events and confirm the deploy is **live**, not failed.
   The order of frontend and backend deploys does not matter: the old backend
   ignores the new fields and the new backend accepts forms without a token
   while in `monitor` mode.
4. **Vercel → Environment Variables**: add `VITE_RECAPTCHA_SITE_KEY`
   (Production) and redeploy. The form now shows "This site is protected by
   reCAPTCHA."
5. Send one real test through the form. In Render → Logs you should see
   `reCAPTCHA passed {"score":…}` and `Contact form submitted`.
6. **Wait at least 48 hours.** Google warns that new keys can return
   low-confidence scores at first. Review the `reCAPTCHA passed` /
   `reCAPTCHA check failed` lines for real enquiries.
7. Switch on blocking: set `RECAPTCHA_MODE=enforce` on Render (or delete the
   variable; `enforce` is the production default). Save and let it redeploy.
8. Send another test.

**Roll back** at any time by setting `RECAPTCHA_MODE=monitor` on Render.
`RECAPTCHA_MODE=off` disables the reCAPTCHA check entirely (honeypot, timing,
duplicate and rate limits stay on) and logs a warning on every start; use it
only in an emergency.

Do not leave `monitor` on permanently: in that mode failed checks are logged
but not blocked.

---

## 4. Checking the client-IP (proxy) setting on Render

Rate limits and reCAPTCHA need the visitor's real IP. On Render, requests pass
through Cloudflare (`server: cloudflare`, `cf-ray` headers) and then Render's
proxy. Measured on 2026-12-13, with the old setting of one trusted hop, an
IPv4 and an IPv6 request from the same machine shared one rate-limit bucket.
That means the server was counting a proxy address, not the visitor, so many
visitors could share one 5-per-15-minutes contact limit. Forged
`X-Forwarded-For` headers did not change the bucket.

The default is now `TRUST_PROXY_HOPS=2`. After deploying, verify with any
machine that has both IPv4 and IPv6 (`curl` only; no email is sent):

```bash
B=https://bixihomes.onrender.com/api/health
# 1. Different client IPs should get separate buckets (independent counters):
curl -4 -sI $B | grep -i ratelimit-remaining
curl -6 -sI $B | grep -i ratelimit-remaining
curl -4 -sI $B | grep -i ratelimit-remaining
# 2. Forged headers must NOT reset the counter (it keeps counting down):
curl -4 -sI -H 'X-Forwarded-For: 203.0.113.7' $B | grep -i ratelimit-remaining
curl -4 -sI -H 'X-Forwarded-For: 198.51.100.9, 203.0.113.8' $B | grep -i ratelimit-remaining
```

- IPv4 and IPv6 counters independent **and** forged headers ignored → correct.
- Counters still shared → there is another proxy; try `TRUST_PROXY_HOPS=3`
  and repeat.
- A forged header produces a fresh counter (e.g. 99) → too many hops; set
  `TRUST_PROXY_HOPS=1` and investigate. Never use `trust proxy = true`.

---

## 5. Google Search Console

Search Console shows whether Google has indexed the pages and which real
searches show the site. It does not improve rankings by itself.

### Verify ownership (choose one)

- **Recommended: Domain property** (covers `www`, apex and `http/https`).
  1. <https://search.google.com/search-console> → Add property → **Domain** →
     `bixihomes.com`.
  2. Google shows a `TXT` record. Add it where the domain's DNS is managed
     (Vercel → Domains if Vercel hosts the DNS, otherwise the registrar). Host
     / Name: `@` or blank.
  3. Click Verify. DNS can take up to 2–3 days. **Keep the record** afterwards.
- **Alternative: URL-prefix property** `https://www.bixihomes.com/`, *HTML tag*
  method. Copy only the `content="…"` value into Vercel as
  `VITE_GOOGLE_SITE_VERIFICATION`, redeploy, then click Verify. The tag is
  written into the static HTML of every page at build time.

Never commit a verification token to the repository.

### After verification

1. **Sitemaps** → submit `https://www.bixihomes.com/sitemap.xml`.
2. **URL inspection** → inspect `https://www.bixihomes.com/` and
   `https://www.bixihomes.com/gallery` → *Request indexing*.
3. Check **Pages** (indexing) after a few days. Unknown URLs show the
   "Page not found" screen with `noindex`, so they may appear as "Excluded by
   noindex"; that is intended.
4. Use **Performance** to watch real queries, clicks and impressions.

The sitemap and `robots.txt` are generated at build time from `seo/site.js`.
Home-page sections (`#services`, `#gallery`, `#contact`) are not separate pages
and are deliberately not listed. Add a page there only when it has its own URL.

---

## 6. Google Business Profile

A Business Profile is what appears on Google Maps and the local results. Follow
Google's rules exactly; violations can get a profile suspended.
Guidelines: <https://support.google.com/business/answer/3038177>

**Before you start, check eligibility:**

- The business must make in-person contact with customers during its stated
  hours, either at its location or by travelling to them. A construction
  contractor that travels to job sites is a **service-area business**.
- **Do not show a home address.** If customers are not served at
  192 Marquis Common SE (for example, it is a residence or an unstaffed
  office), it must be hidden from the profile and a service area set instead.
  Show it only if it is staffed and receives customers during the listed hours.
- The service area should not extend beyond roughly 2 hours' drive from where
  the business is based.
- Virtual offices or mailboxes are not eligible.

**Steps:**

1. Search Google Maps for "Bixi Homes" first. If a listing exists, **claim it**
   (*Own this business?*) instead of creating a new one. Only one profile per
   business is allowed; duplicates cause problems and can be removed.
2. Otherwise go to <https://www.google.com/business/> and sign in with the
   business's Google account (keep access shared with a second owner).
3. Business name: exactly **Bixi Homes** (or the registered legal name). Do not
   add keywords or cities to the name.
4. Category: the fewest that describe the core business (for example
   *Roofing contractor*, and *General contractor* if accurate).
5. Choose "I deliver goods and services to my customers", enter the service
   area (e.g. Calgary and the surrounding towns you really serve), and hide the
   address unless it is customer-facing.
6. Phone `+1 403-991-2631`, website `https://www.bixihomes.com/`, and hours
   matching the site (currently Mon–Fri 9:00–17:00, closed weekends).
7. Complete Google's verification yourself (video, phone, email or mail,
   whatever Google offers). Do not use third-party services or tools to
   automate or "speed up" verification.
8. Keep name, phone, hours and service area identical on the website, the
   profile and social pages.

---

## 7. Google Analytics 4 (optional)

Analytics is **off** unless `VITE_GA_MEASUREMENT_ID` is set. When it is set:

- A small notice asks visitors to allow or decline analytics. **Nothing from
  Google Analytics loads until the visitor clicks "Allow analytics".** A footer
  link, *Analytics Preferences*, lets them change their choice; declining
  deletes the `_ga` cookies.
- Page URLs are sent without query strings or fragments (the contact form can
  be pre-filled through the URL).
- Google signals and ad personalisation are disabled in code.
- No form field (name, email, phone, message, service) is ever sent. The only
  custom event is `generate_lead`, with no parameters, after a successful send.

Setup:

1. <https://analytics.google.com/> → Admin → Create property → *Bixi Homes*,
   time zone America/Edmonton, currency CAD.
2. Data streams → Web → `https://www.bixihomes.com` → copy the **Measurement
   ID** (`G-…`).
3. Admin → Data collection: keep **Google signals off**. Admin → Data
   retention: choose the shortest period that meets your needs (2 months).
4. Optional: in the stream's *Enhanced measurement*, turn off "Form
   interactions" if you prefer; it reports only form IDs, not field values.
5. Do not link Google Ads or enable advertising features unless the Privacy
   Policy is updated for it.
6. Vercel → add `VITE_GA_MEASUREMENT_ID` → redeploy.

---

## 8. Structured data

The site publishes `Organization` and `WebSite` JSON-LD in `index.html`, built
only from facts already shown on the site: name, phone, email, logo, and the
Facebook and Instagram profiles.

`LocalBusiness` markup (shown in Google's local results) requires a physical
address, and should match the Business Profile. It has **not** been added
because these facts still need to be confirmed:

- [ ] Is 192 Marquis Common SE, Calgary AB T3M 1N6 a staffed, customer-facing
      business address, or a home / mailing address? (If not customer-facing,
      do not publish it in structured data or the Business Profile.)
- [ ] Registered legal name. The Privacy Policy uses both "BixiHomes and
      Renovations inc." and "BixiHomes & Renovations inc."
- [ ] Service area (towns or regions actually served).
- [ ] Business hours (site currently shows Mon–Fri 9:00–17:00, closed weekends).
- [ ] Public contact email (the site shows `bixihr@gmail.com`).
- [ ] Support for the on-site claims "20+ Years" and "Licensed & Insured"
      (licence or insurer details on file).

Once confirmed, replace the `Organization` node in `index.html` with the most
specific truthful type, for example:

```json
{
  "@type": ["RoofingContractor", "GeneralContractor"],
  "@id": "https://www.bixihomes.com/#organization",
  "name": "Bixi Homes",
  "legalName": "<confirmed legal name>",
  "url": "https://www.bixihomes.com/",
  "logo": "https://www.bixihomes.com/logo.png",
  "image": "https://www.bixihomes.com/og-image.jpg",
  "telephone": "+1-403-991-2631",
  "email": "<confirmed email>",
  "address": {
    "@type": "PostalAddress",
    "streetAddress": "<only if customer-facing>",
    "addressLocality": "Calgary",
    "addressRegion": "AB",
    "postalCode": "<postal code>",
    "addressCountry": "CA"
  },
  "areaServed": ["<confirmed area>"],
  "openingHoursSpecification": [{
    "@type": "OpeningHoursSpecification",
    "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "opens": "09:00",
    "closes": "17:00"
  }],
  "sameAs": [
    "https://www.facebook.com/profile.php?id=61576423253668",
    "https://www.instagram.com/bixihomes/"
  ]
}
```

Rules: never add reviews or ratings about your own business, awards, or
credentials you cannot show. Every value must also appear on the visible page.
Test with <https://search.google.com/test/rich-results> and
<https://validator.schema.org/> after each change.

---

## 9. Privacy Policy updates

The Privacy Policy (`src/data/privacy-policy.html`, generated with Termly)
should be updated in Termly and re-exported. Editing the HTML by hand would be
lost on the next export.

- **Name Google reCAPTCHA** as a service used for security, fraud and abuse
  prevention on the contact form. Google's FAQ asks site owners to make sure
  their disclosures cover this purpose. Since 2 April 2026 Google acts as a
  processor and recommends **removing** references to Google's own Privacy
  Policy and Terms of Service; the form therefore says only "This site is
  protected by reCAPTCHA."
- The policy already says Google Analytics may be used. If GA4 is enabled,
  mention that it is opt-in and that advertising features are not used (the
  current text mentions Google Display Network reporting, which this site
  disables).
- Contact-form submissions still are not stored in a database; they are
  emailed via Resend. Server logs no longer contain the visitor's email
  address.

---

## 10. Free-tier limits and risks

- **reCAPTCHA free tier (Essentials):** up to 10,000 assessments per calendar
  month **per Google Cloud organisation**, shared across all projects and sites
  in it. One assessment is used per form submission that passes the cheaper
  checks.
- **Without billing:** there are no charges. Above the allowance Google returns
  429 errors until the 1st of the next month. The form then refuses
  submissions with the retry / call-us message. A sustained bot attack with
  fresh tokens could, in theory, use up the allowance; the rate limits,
  honeypot and timing check are there to make that expensive.
- **With billing enabled:** the project moves to the paid tier automatically
  and requests above 10,000 keep working **and are charged** (Google's pricing
  page: $8 flat fee for 10,001–100,000 per month, then $0.001 each). Budget
  alerts in Cloud Billing warn but do not cap spending. Do not enable billing
  unless you accept that.
- **Scores:** without billing, scores come in four levels (0.1, 0.3, 0.7, 0.9).
  The default threshold 0.5 blocks 0.1 and 0.3.
- **Duplicate protection** is kept in memory and resets on restart or
  redeploy. Fine for one Render instance; add a shared store if you scale out.
- **Fill-time check** is reported by the browser and can be faked; it only
  stops simple bots. reCAPTCHA and the rate limits are the real controls.
- **Content blockers** can block reCAPTCHA. Those visitors see a message asking
  them to retry or call/email, which is why the phone number and email stay
  visible next to the form.
