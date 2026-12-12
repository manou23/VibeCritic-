# VibeCritic weekly newsletter setup

The newsletter uses Cloudflare Pages Functions + the existing D1 database for double opt-in subscriptions, and Resend for confirmation and weekly delivery.

## Required GitHub Actions secrets

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` — scoped to the VibeCritic account with D1 read and edit permissions.
- `RESEND_API_KEY`
- `NEWSLETTER_FROM_EMAIL` — a sender address on a domain verified in Resend, e.g. `VibeCritic <newsletter@your-verified-domain.example>`.
- `NEWSLETTER_UNSUBSCRIBE_SECRET` — a long random secret (at least 32 random bytes).

The Pages project also needs the Cloudflare Pages environment variables:
- `TURNSTILE_SECRET_KEY` (existing secret used by the AI reviewer).
- `RESEND_API_KEY`.
- `NEWSLETTER_FROM_EMAIL`.
- `NEWSLETTER_UNSUBSCRIBE_SECRET`.

The build needs `PUBLIC_TURNSTILE_SITE_KEY` configured as a Pages build environment variable. The Turnstile widget action is `newsletter_subscribe`; the server validates that exact action and the current hostname.

## One-time activation

1. Verify a sending domain in Resend and add the DNS records Resend provides.
2. Add the secrets above to the GitHub repository and the runtime variables/secrets to Cloudflare Pages.
3. Ensure `PUBLIC_TURNSTILE_SITE_KEY` is available during the Pages build.
4. Merge the feature PR and deploy the Pages site.
5. Run **Actions → Apply VibeCritic newsletter database schema → Run workflow** once. This creates the subscriber and rate-limit tables in the existing remote D1 database.
6. Open `/newsletter/`, submit a test address, and confirm the double-opt-in email.
7. Run **Actions → Send VibeCritic weekly newsletter → Run workflow** for a controlled delivery test. The scheduled run is every Monday at 08:00 UTC (09:00 Algeria time).

No subscriber is mailed until they confirm their address. Each weekly message includes an unsubscribe link and one-click unsubscribe headers. The signup endpoint requires same-origin requests, Turnstile verification, and a maximum of five attempts per IP per hour.
