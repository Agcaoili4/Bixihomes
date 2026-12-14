# Bixihomes Backend — Architecture & Flow

## Overview

Express 5 API server that handles contact form submissions and admin authentication for the Bixihomes website. All input is validated with Zod, emails are sent via Resend, and authentication uses stateless JWT tokens.

## How It Works

### Starting the Server

`server.js` imports the configured Express app from `app.js` and starts listening. This split lets you import `app.js` in tests without booting the server.

```
server.js  →  app.js  →  mounts middleware + routes  →  listens on PORT
```

### Request Lifecycle

Every request flows through this pipeline in order:

```
1. Helmet          → Sets 13 security headers (CSP, HSTS, X-Frame-Options, etc.)
2. CORS            → Checks origin against comma-separated allowlist
3. JSON Parser     → Parses body (max 10kb, rejects oversized payloads)
4. Rate Limiter    → Blocks if IP exceeded limit (100 req / 15 min global)
5. Router          → Matches the route
6. Validate        → Zod checks req.body, strips HTML, trims whitespace
7. Auth (if needed)→ Verifies JWT + role
8. Controller      → Handles request, calls service
9. Service         → Business logic (send email, sign JWT)
10. Response       → JSON back to client
```

If anything throws at any step, the **centralized error handler** catches it and returns a safe response. Stack traces and internal details are never exposed to the client in any environment.

### Contact Form Flow

```
Frontend form submit (after Privacy Policy consent; reCAPTCHA loads only after consent)
    ↓
POST /api/contact
    ↓
Rate limiter (5 req / 15 min per client IP)
    ↓
Zod validates: firstName, lastName, email, phone, service, message
             + spam fields: recaptchaToken, website (honeypot), elapsedMs
    ↓
HTML tags stripped, control chars (CR/LF/NUL) removed, whitespace trimmed, types enforced
    ↓
Spam guard (middleware/spamGuard.js):
    honeypot empty → form open ≥ CONTACT_MIN_FILL_MS → reCAPTCHA assessment
    ↓
Duplicate check (services/submissionGuard.js): same request within 10 min → 200, no second email
    ↓
Controller calls emailService.sendContactEmail() with the contact fields only
    ↓
Resend sends HTML email to business owner (CONTACT_EMAIL_TO)
    ↓
Client gets: { success: true, message: "Your message has been sent..." }
```

On email failure, the client gets a safe 503 error. Provider/internal details are logged server-side only.

**Bot protection (reCAPTCHA).** `services/recaptcha.service.js` calls Google's
CreateAssessment API (`https://recaptchaenterprise.googleapis.com/v1/projects/<id>/assessments`)
with a 5 s timeout. A submission passes only if the token is valid (not expired,
not reused), was created for the `contact_submit` action, was solved on an
allowed hostname, and scores at least `RECAPTCHA_MIN_SCORE`. The legacy
`siteverify` endpoint is not used because it answers `success: true` once the
free quota is exhausted.

| `RECAPTCHA_MODE` | Behaviour |
|---|---|
| `enforce` (production default) | Failed checks are blocked. Google errors, timeouts and quota (429) → 503 "temporarily unavailable, please retry or call/email". Missing token → 400 asking to refresh. Low score / invalid → 400 generic message. |
| `monitor` | Assessments run and are logged, nothing is blocked (rollout only). |
| `off` (default outside production) | No reCAPTCHA call. Honeypot, fill time, duplicate and rate limits still apply. |

In production the server refuses to start if the mode is not `off` and
`RECAPTCHA_PROJECT_ID`, `RECAPTCHA_API_KEY` or `RECAPTCHA_SITE_KEY` is missing,
and it logs a warning on every start when the mode is not `enforce`. Rollout
steps: [docs/GOOGLE_SETUP.md](../docs/GOOGLE_SETUP.md#3-rolling-out-recaptcha-without-breaking-the-live-form).

Spam rejections reuse one generic message so a bot cannot tell which check
failed. Logs record only the check name, reason and score: never the token, the
IP address, or anything the visitor typed.

### Client IP

`req.ip` feeds the rate limiters and reCAPTCHA. Express trusts exactly
`TRUST_PROXY_HOPS` proxies (production default `2`: Cloudflare, then Render's
proxy; measured on 2026-12-13, see
[docs/GOOGLE_SETUP.md](../docs/GOOGLE_SETUP.md#4-checking-the-client-ip-proxy-setting-on-render)).
With the previous value of 1, every visitor was counted as the proxy's address.
Never set `trust proxy` to `true`: the left-most `X-Forwarded-For` entry is
client-controlled.

**Email header-injection defense.** `firstName` and `lastName` flow into the email **subject** header, and `email` becomes the **Reply-To** header. CR/LF in a header value is the classic header-injection vector (smuggling `Bcc:`, extra subjects, etc.). Two independent layers neutralize this:

1. **Validator** (`contact.validator.js`) — single-line fields (names) have all ASCII control characters, including CR/LF and NUL, stripped before length checks. The `email` field rejects any value containing whitespace/control characters outright. The `message` field keeps newlines (for readability) but strips every other control character. `phone` only accepts digits and `()+.- ` characters.
2. **Email service** (`email.service.js`) — `sanitizeHeader()` strips control characters from the subject and Reply-To again at send time, so the email layer never trusts its caller even if invoked directly.

**Privacy & consent.** The frontend contact form requires the visitor to actively consent to the Privacy Policy (a required checkbox) before any personal data is transmitted. The Privacy Policy is available site-wide via a modal linked from the footer and the form. The backend collects only the fields needed to reply, sends them through Resend to the business inbox, and never persists them in a database.

**Cold-start UX.** The backend is deployed on Render's free tier, which sleeps after inactivity and can take up to ~60s to boot on the first request. The form sets a 60s client-side timeout, shows a standing notice that the first request may be slow, switches the button to "Waking the server…" and shows a live reassurance message after 5s — all to stop visitors from refreshing and double-submitting during a cold start.

The frontend now supports service-aware quote links. When a visitor clicks a quote action from the Services section, the frontend can prefill the Contact form with:

- a `service` value
- a suggested `message`

The backend still treats this as the same `POST /api/contact` flow. It validates the submitted `service` option and sanitizes the message before sending the email through Resend.

Current accepted `service` values are:

- `Roofing`
- `Siding`
- `Fascia & Gutters`
- `Window Replacement`
- `Fencing & Decking`
- `Repair & Renovation`
- `New Build`
- `Basement Development`
- `Bathroom Remodeling`
- `Garage Building`
- `Interior Finishing`

Legacy accepted `service` values are still supported for compatibility:

- `Fascia`
- `Gutters`
- `Home Renovation`
- `Flat Roofing`
- `Sloped Roofing`
- `Fencing`
- `Decking`
- `Outdoor Builds`

### Authentication Flow

```
POST /api/auth/login  { email, password }
    ↓
Rate limiter (10 req / 15 min per IP)
    ↓
Zod validates input
    ↓
Compare email against ADMIN_EMAIL env var
    ↓
bcrypt.compare(password, ADMIN_PASSWORD_HASH)
    ↓
Sign JWT: { email, role: 'admin' }, expires in JWT_EXPIRES_IN
    ↓
Client gets: { token: "eyJ..." }
```

Failed logins return the same generic message regardless of whether the email or password was wrong (prevents user enumeration).

### Protecting a Route

```js
import { authenticate, authorize } from './src/middleware/auth.js';

// Any logged-in user
router.get('/profile', authenticate, controller);

// Admin only
router.get('/admin/stats', authenticate, authorize('admin'), controller);
```

### Health Check

```
GET /api/health  →  { success: true, message: "OK" }
```

Useful for load balancers and uptime monitors.

## Folder Map

```
backend/
├── app.js                    # Express app (middleware stack, routes)
├── server.js                 # HTTP entry point (listen on PORT)
├── .env.example              # Documented env template
├── package.json
├── src/
│   ├── config/
│   │   └── env.js            # Zod-validated env config (fail-fast on bad vars)
│   ├── controllers/
│   │   ├── auth.controller.js
│   │   └── contact.controller.js
│   ├── middleware/
│   │   ├── auth.js           # JWT authenticate + role-based authorize
│   │   ├── errorHandler.js   # Centralized error handler (no stack leaks)
│   │   ├── rateLimiter.js    # Global, contact, and auth rate limiters
│   │   ├── spamGuard.js      # Honeypot, fill time, reCAPTCHA (off/monitor/enforce)
│   │   └── validate.js       # Generic Zod validation middleware
│   ├── routes/
│   │   ├── auth.routes.js    # POST /api/auth/login
│   │   └── contact.routes.js # POST /api/contact
│   ├── services/
│   │   ├── auth.service.js   # bcrypt + JWT signing
│   │   ├── email.service.js  # Resend email sending with HTML escaping
│   │   ├── recaptcha.service.js  # CreateAssessment verification (never throws)
│   │   └── submissionGuard.js    # In-memory duplicate-submit protection (HMAC fingerprints)
│   ├── validators/
│   │   ├── auth.validator.js
│   │   └── contact.validator.js # Contact schema + service list + control-char/header-injection sanitation
│   └── utils/
│       └── logger.js         # Structured logger (info, warn, error, debug)
├── vitest.config.js          # Keeps backend tests independent of the frontend Vite config
└── __tests__/                # 109 tests across 9 files
    ├── controllers/
    │   └── contact.controller.test.js
    ├── integration/
    │   └── contact.route.test.js   # Full Express pipeline, Google + Resend faked
    ├── middleware/
    │   ├── errorHandler.test.js
    │   └── spamGuard.test.js
    ├── services/
    │   ├── auth.service.test.js
    │   ├── recaptcha.service.test.js
    │   └── submissionGuard.test.js
    └── validators/
        ├── auth.validator.test.js
        └── contact.validator.test.js
```

## Security

| Layer | Protection |
|-------|-----------|
| HTTP headers | Helmet (CSP, HSTS, X-Frame-Options, X-Content-Type-Options, etc.) |
| CORS | Origin allowlist from env var (comma-separated, validated) |
| Body size | 10kb limit on JSON payloads |
| Rate limiting | Global 100/15m, contact 5/15m, auth 10/15m per client IP (`TRUST_PROXY_HOPS`, see "Client IP") |
| Bot protection | reCAPTCHA CreateAssessment (token, action, hostname, score; fails closed), honeypot, minimum fill time |
| Duplicate submits | Same request within 10 min answered without a second email |
| Input validation | Zod schemas enforce strict types — rejects objects in string fields |
| XSS | HTML tags stripped from all text inputs + HTML entity escaping in emails |
| Email header injection | CR/LF + control chars stripped from header-bound fields in both the validator and the email service (defense in depth) |
| NoSQL injection | Zod rejects non-string types in all fields |
| Prototype pollution | Zod strips unrecognized keys from request body |
| User enumeration | Same error message for wrong email vs wrong password |
| Error leakage | Stack traces never sent to client in any environment; production 4xx responses use fixed messages |
| Logging | No submitted content, reCAPTCHA tokens or visitor IPs in logs; 4xx parser errors logged by type only |
| Data minimization & consent | Only reply-necessary fields collected; explicit Privacy Policy consent required client-side before submission |
| Secrets | All credentials in `.env` (gitignored), validated at startup |

## Environment Variables

All configuration comes from `.env`. See `.env.example` for the full list. Never commit `.env` — it's gitignored.

| Variable | Purpose | Example |
|----------|---------|---------|
| `NODE_ENV` | Environment mode | `development` |
| `PORT` | Server port | `5050` |
| `CORS_ORIGIN` | Allowed frontend origins (comma-separated) | `http://localhost:5173` |
| `JWT_SECRET` | Signing key (min 32 chars, use crypto random) | `a0b1c2d3...` |
| `JWT_EXPIRES_IN` | Token expiry | `1h` |
| `ADMIN_EMAIL` | Admin login email | `admin@bixihomes.com` |
| `ADMIN_PASSWORD_HASH` | bcrypt hash of admin password | `$2a$12$...` |
| `RESEND_API_KEY` | Resend API key (must start with `re_`) | `re_xxxxx` |
| `RESEND_FROM_EMAIL` | Verified sender address in Resend | `onboarding@resend.dev` |
| `CONTACT_EMAIL_TO` | Where contact emails are delivered | `info@bixihomes.com` |
| `TRUST_PROXY_HOPS` | Proxies in front of the app (default 2 in production, 0 elsewhere) | `2` |
| `RECAPTCHA_MODE` | `off` / `monitor` / `enforce` (default enforce in production) | `monitor` |
| `RECAPTCHA_PROJECT_ID` | Google Cloud project ID | `bixi-homes-123456` |
| `RECAPTCHA_API_KEY` | **Secret.** API key restricted to the reCAPTCHA API | `AIza...` |
| `RECAPTCHA_SITE_KEY` | reCAPTCHA key ID (public; same as frontend) | `6Lc...` |
| `RECAPTCHA_MIN_SCORE` | Minimum score to accept (default 0.5) | `0.5` |
| `RECAPTCHA_ALLOWED_HOSTNAMES` | Hostnames tokens may come from (default bixihomes.com + www) | `www.bixihomes.com,bixihomes.com` |
| `RECAPTCHA_TIMEOUT_MS` | Google API timeout (default 5000) | `5000` |
| `CONTACT_MIN_FILL_MS` | Minimum time the form must be open (default 3000) | `3000` |

## Frontend Integration Notes

- The frontend is deployed on Vercel and the backend is deployed on Render.
- Frontend quote actions can send visitors to `/#contact` with query params for `service` and `message`.
- The Contact form reads those values client-side, prefills the form, and submits the final payload to `POST /api/contact`.
- The frontend Services section now uses a more compact responsive intro, but this did not change the backend API contract.
- No backend route change was needed for this. The existing contact endpoint remains the single entry point for estimate requests.

## Running the Server

```bash
cd backend
npm install
cp .env.example .env   # Then fill in your values
npm run dev             # Development with auto-reload
npm start               # Production
npm test                # Run all 109 tests
npm run test:watch      # Run tests in watch mode
```

## Generating an Admin Password Hash

```bash
node -e "import('bcryptjs').then(b => b.hash('your-password', 12).then(console.log))"
```

Copy the output into `ADMIN_PASSWORD_HASH` in your `.env`.
