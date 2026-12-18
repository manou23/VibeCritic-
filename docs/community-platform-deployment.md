# VibeCritic Community Platform — deployment runbook

This branch adds the first community layer without changing the production D1 database or publishing to `main`.

## Included

- Email-verified member accounts; PBKDF2-SHA256 password hashing (210,000 iterations), random per-user salts, hashed opaque session tokens, HttpOnly/Secure/SameSite cookies.
- Community hub for latest discussions and top community-rated works.
- Editable member profiles plus public profile pages and recent public activity.
- Review-page comments with threaded replies, community ratings, and user reports.
- Admin dashboard statistics, moderator queue, admin-only member management (suspend/reactivate and member/moderator roles), and an audit log.
- Per-IP/per-user rate limits stored in D1. User roles are never accepted from public registration.

## Required Pages environment

Configure these in Cloudflare Pages **Preview** first, then Production only after acceptance:

- `ENTERTAINMENT_DB`: existing D1 binding.
- `RESEND_API_KEY`: Resend API key used only to send account verification. It is not currently configured in the Pages project.
- `COMMUNITY_FROM_EMAIL` or existing `NEWSLETTER_FROM_EMAIL`: verified sender, e.g. `VibeCritic <accounts@your-domain.example>`. Configure this only after the provider sender is verified.
- `SITE_URL`: optional; verification links default to the request origin, so preview links stay on the preview deployment.

No secrets are committed. Do not reuse the newsletter unsubscribe secret as an authentication secret.

## Isolated preview database

A dedicated D1 database named `vibecritic-community-preview` was created in the EU region. The Cloudflare Pages **preview-only** `ENTERTAINMENT_DB` binding now points to that database; the production binding remains on the existing `entertainment-db` database.

The migration `migrations/0008_community_platform.sql` has been applied to the isolated preview database and the eight `community_*` tables were verified. It has **not** been applied to production.

The migration is additive and creates only `community_*` tables and indexes. It does not alter the existing catalog, editorial cache, newsletter, or V3 publishing tables.

## First administrator bootstrap

Never promote the first registrant automatically. After the owner has registered and verified the intended account in preview, promote that exact username using the D1 console:

```sql
UPDATE community_users
SET role = 'admin', updated_at = datetime('now')
WHERE username = 'YOUR_EXACT_USERNAME'
  AND status = 'active';
```

Verify exactly one row changed. Keep the admin account protected by a unique strong password and a private email inbox. Use moderator role for routine review work.

## Smoke-test checklist

1. Anonymous visitor can read public comments and community aggregate rating.
2. Registration rejects weak passwords, invalid usernames, duplicate identities and excessive requests.
3. Verification token activates only its matching account and expires after 24 hours.
4. Unverified accounts cannot sign in; successful login sets a Secure, HttpOnly, SameSite=Lax cookie.
5. Logout invalidates the stored session.
6. Anonymous visitors cannot post, rate, report, or access moderation.
7. A member can edit only their own display name and bio.
8. A member cannot assign themselves a role or moderate content.
9. Moderator can hide a reported comment; hidden comments disappear from the public API.
10. Admin can list members, suspend/reactivate accounts, and change member/moderator roles; moderators cannot access member management.
11. Last active admin cannot be suspended or demoted through the UI.
12. Verify the audit log records moderation and account-management actions.

## Known v1 boundaries

- This release does not yet expose public profile pages, notifications, direct messages, social follows, or cross-device watchlist sync.
- The watchlist remains the existing browser-local feature; this work does not overwrite it.
- Comments are plain text rendered with DOM text nodes; no HTML or Markdown is interpreted.
- Email delivery depends on the environment secrets above. If they are absent, registration fails closed rather than creating unverifiable accounts.
- Do not deploy the account UI to production before the migration and email sender are configured.
