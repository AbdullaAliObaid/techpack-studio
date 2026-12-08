# Setting up the marketplace and shared projects

The app works without any of this. These steps switch on sign in, the Marketplace, selling with Stripe Connect and
shared projects. Use Stripe test mode first. Env var names are listed in `.env.example`.

## 1. Supabase project

1. Create a project at supabase.com. Pick a strong database password and keep it in a password manager.
2. Install the Supabase CLI, then in this repo run `supabase login`, `supabase init` (keep the existing `supabase/` folder) and `supabase link --project-ref YOUR_REF`.
3. Run `supabase db push`. This creates the tables, row level security, lock functions and the two storage buckets (`pattern-previews` public, `pattern-files` private).
4. Optional, needs Docker: `supabase start` then `npm run test:db` runs the policy tests in `supabase/tests`.
5. In Project Settings, API: copy the Project URL, the anon (publishable) key and the service role (secret) key.

## 2. Supabase Auth

1. Authentication, URL Configuration: set Site URL to your site (for example `https://your-site.vercel.app`) and add the same URL to Redirect URLs. Add `http://localhost:3000` too if you use `vercel dev`.
2. Authentication, Providers, Email: keep it on. Magic links work with no extra setup. Set up custom SMTP (Resend, Postmark or similar) before launch: the built in sender is rate limited and only for testing.
3. Optional OAuth: switch on Google, Apple or GitHub in Providers, then set `VITE_SUPABASE_OAUTH`, for example `google,apple`.
4. Authentication, Sign In / Providers: turn on leaked password protection (if you allow passwords) and switch on MFA (TOTP).
5. Authentication, Rate Limits: keep the defaults or lower them.

## 3. Stripe

1. Create a Stripe account and stay in test mode.
2. Connect, Get started: choose the platform model, and fill in the platform profile. Express accounts are used for creators.
3. Settings, Connect, Branding: add the app name and icon (shown during creator onboarding).
4. Developers, API keys: copy the secret key (`sk_test_...`). A restricted key (`rk_test_...`) with write access to Checkout Sessions, Accounts and Account Links also works and is safer.
5. Developers, Webhooks, Add endpoint: URL `https://YOUR-SITE/api/stripe-webhook`, listen to "Your account" events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`. Copy the signing secret (`whsec_...`).

## 4. Vercel environment variables

1. Vercel, Project, Settings, Environment Variables, Production: add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `SITE_URL`.
2. Mark the four secret ones as Sensitive. Never give them a `VITE_` prefix: anything starting with `VITE_` is shipped to every browser.
3. Recommended: add the Upstash Redis integration from the Vercel Marketplace and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, so rate limits are shared by every function instance.
4. If you use a custom domain, set `SITE_URL` to it and update the Supabase Site URL and the Stripe webhook URL to match.
5. If your Supabase project uses a custom domain (not `*.supabase.co`), add it to `img-src` and `connect-src` in the Content-Security-Policy in `vercel.json`.
6. Redeploy (merge to main). The build fails if a secret ends up in the browser bundle.

## 5. Vercel protection (recommended)

1. Firewall: switch on the Vercel Web Application Firewall with the OWASP managed rules, and add a rate limit rule for `/api/*`.
2. BotID: switch on BotID for `/api/checkout` and `/api/connect/onboard`.
3. Turn on Attack Challenge Mode if you ever see abuse.

## 6. Try it in test mode

1. Open the site, choose Marketplace, Sign in, and use the emailed link.
2. Open a project, choose Projects, Sell this pattern, and finish Stripe onboarding with Stripe's test data.
3. Publish the pattern. Sign in as a second user in another browser and buy it with card `4242 4242 4242 4242`.
4. After checkout the Buy button turns into Open within a few seconds (the webhook records the purchase).
5. Check Stripe: the payment shows a 15% application fee and a transfer to the creator's account.
6. Share a project with the second user as Can edit. Open it in both browsers: one edits, the other sees "Being edited by" and read only.

## 7. Going live

1. Run `npm run audit` and fix anything high or critical.
2. Switch Stripe to live mode: new live keys, a new live webhook endpoint and its new signing secret in Vercel.
3. Creators onboard again in live mode (test accounts do not carry over).
4. Read `docs/security.md` and go through its checklist.
