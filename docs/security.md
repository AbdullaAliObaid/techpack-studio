# Security: marketplace and shared projects

## What we protect

1. Paid pattern files: only the creator and buyers with a paid purchase can download them.
2. Money: prices, the 15% platform fee and who gets paid are decided on the server, never by the browser.
3. Accounts and shared projects: only members can see a project, only editors holding the lock can change it.
4. Secrets: the Supabase service role key, Stripe keys, the webhook secret and the Upstash token never reach a browser.

## Threats and controls

| Threat | Control |
|---|---|
| Downloading a pattern without paying | `pattern-files` is a private bucket with no read policy for buyers. `/api/pattern-file` checks the signed in user is the creator or has a `paid` purchase, then returns a signed URL that expires in 60 s. `patterns.file_path` is not granted to any browser role, so it cannot be read even by the creator through the API. |
| Faking a purchase | No insert, update or delete grant or policy on `purchases` for browser roles. Rows are written only by `record_purchase`, executable only by the service role, called from the webhook after the Stripe signature is verified. |
| Forged or replayed webhooks | `stripe.webhooks.constructEvent` on the raw body with `STRIPE_WEBHOOK_SECRET` and a 5 minute tolerance. Unsigned, tampered or old events get a 400. |
| Duplicate webhook deliveries, out of order events | Purchases are keyed on the Checkout Session id (unique). A paid row never goes back to pending or failed. A partial unique index allows one paid purchase per buyer and pattern; a second one is logged as `duplicate_paid` for a manual refund. |
| Tampered price or fee | `/api/checkout` reads the price from the database. The fee is `round(price x 15%)`, computed on the server. Prices are limited to $3 to $5 by a CHECK constraint, zod and the UI. |
| Double clicks creating many sessions | Stripe idempotency key per buyer, pattern, price and 15 minute window. Buying your own pattern or one you own is refused. |
| Paying a creator who is not set up | Checkout requires the creator's `stripe_onboarded`. Publishing requires it too (RLS). It is set only by the server after asking Stripe. Stripe account ids are never readable from the browser. |
| Uploading into someone else's folder | Storage policies require the first folder to be your user id. `patterns` insert and update policies require `file_path` and `preview_path` to be in your folder. Buckets limit file types and size (1 MB previews, 5 MB files). |
| Creator deleting a sold file | Storage delete is refused while a paid purchase exists. Patterns with purchases cannot be deleted (foreign key); creators unpublish instead. |
| Editing a shared project without the lock | Lock columns are changed only by `acquire_project_lock` and `release_project_lock` (SECURITY DEFINER, fixed `search_path`, membership checked). The update policy and a trigger both require the caller to hold a lock younger than 2 minutes. Viewers can never lock. |
| Finding out who has an account | Inviting by email answers the same way whether or not the email has an account (unknown emails become pending invites). |
| Reading other users' data | RLS is on for every table, and browser roles start with no privileges; only listed columns are granted. Profiles are visible only to yourself, people you share a project with, and buyers browsing a creator's published patterns. |
| Stolen or forged tokens on the API | Every `/api` call except the webhook requires `Authorization: Bearer <Supabase access token>`, checked on the server with `auth.getUser` (signature, expiry and revocation). User ids are never taken from the request body. |
| Cross site requests | `/api` answers CORS only for `SITE_URL` (and `ALLOWED_ORIGINS`) and refuses other origins. The webhook refuses any browser origin. Auth uses a bearer token, not cookies, so there is no cookie CSRF. |
| Abuse and brute force | Per user limits on each endpoint plus a per IP limit (hashed). Upstash Redis when configured, else memory per instance with a warning. Supabase Auth has its own limits. Recommended: Vercel Firewall rate limit rule and BotID. |
| XSS | React escapes output. Content-Security-Policy: `script-src 'self'` (no inline or eval), `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, connections only to this site and Supabase, forms only to this site and Stripe Checkout. The theme script is a file, not inline. Payment and onboarding links are checked to be Stripe hosts before redirecting. |
| Clickjacking | `frame-ancestors 'none'` and `X-Frame-Options: DENY`. |
| Downgrade and sniffing | `Strict-Transport-Security` (2 years, preload), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` turning off camera, microphone, location, payment, sensors and more. |
| Secrets in the bundle | Only `VITE_` vars reach the browser. The client refuses a Supabase key that is not anon or publishable. `npm run build` runs `scripts/check-bundle.mjs`, which fails on Stripe secret or restricted keys, webhook secrets, `sb_secret_` keys, service role JWTs, the names `SUPABASE_SERVICE_ROLE_KEY` and `UPSTASH_REDIS_REST_TOKEN`, and the actual secret values if they are set at build time. |
| Missing configuration | Server env vars are validated on each request (format included). Anything missing gives a 503 "not set up yet", never a half working endpoint. |
| Leaking internals | Errors return a code, a plain message and a request id. No stack traces or database messages. Logs are JSON with emails, tokens, keys and Stripe secrets scrubbed and IPs hashed. |
| Vulnerable dependencies | `npm run audit` (production dependencies, fails on high). Keep Dependabot or Renovate on. |

## Auth

Supabase Auth with email magic links and OAuth (Google, Apple, GitHub when switched on). The browser uses the PKCE
flow; supabase-js keeps the session in local storage and refreshes it. Recommended in the Supabase dashboard: MFA
(TOTP), leaked password protection if passwords are ever allowed, custom SMTP, and short JWT expiry (1 hour default).

## Known limits

1. Local storage sessions can be read by any script on the page, which is why the CSP blocks third party and inline scripts.
2. The memory rate limit is per function instance. Set the Upstash variables for a real shared limit.
3. Read only mode in the editor disables the pattern chart, panels and keyboard edits. The server is the real guard: saves without the lock are refused.
4. If a buyer pays twice for the same pattern through two open checkouts, the second is logged as `duplicate_paid` and must be refunded by hand in Stripe.
5. Refunds and disputes are not synced back to `purchases` yet (access stays after a refund).

## Checklist before going live

1. All secret env vars are set only in Vercel, marked Sensitive, and none start with `VITE_`.
2. `npm run build` passes (includes the bundle secret check) and `npm run audit` is clean.
3. `supabase test db` passes against a local stack.
4. Stripe live webhook endpoint created; live `STRIPE_WEBHOOK_SECRET` set.
5. Supabase: MFA on, custom SMTP on, Site URL and Redirect URLs list only your domains.
6. Vercel Firewall with OWASP rules, an `/api/*` rate limit rule and BotID on checkout and onboarding.
7. Upstash variables set.
8. Rotate any key that was ever pasted into chat, a ticket or a commit.
