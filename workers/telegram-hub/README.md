# VibeCritic Telegram Hub

An isolated Cloudflare Worker for the VibeCritic Telegram channel, bot, and opt-in notifications.

## Safety boundaries

- This Worker is deployed separately as `vibecritic-telegram-hub`.
- It does not edit, invoke, or depend on V3 publishing workflows or the publishing-heartbeat Worker.
- It reads only the public `/rss.xml` feed for new review announcements and bot search.
- It reuses the existing Entertainment D1 database but creates only two new, namespaced tables: `telegram_subscribers` and `telegram_published_items`.
- On its first cron run it records the current RSS entries as a baseline and does not blast historical reviews into the channel.
- Direct notifications are opt-in through `/subscribe`; users can stop them with `/unsubscribe`.

## Features

- Channel: posts new reviews automatically, preferably with the article's Open Graph image and a link to the full review.
- Bot: `/start`, `/help`, `/latest`, `/search <term>`, `/subscribe`, `/unsubscribe`, and `/community`.
- Notifications: sends new-review alerts to users who explicitly subscribed.
- Community: the bot can share the configured group invite link. Group moderation and user-generated content storage are intentionally out of scope for this first safe release.

## Required Telegram setup

1. Create the bot with Telegram's official `@BotFather`; keep its token private.
2. Create a public Telegram channel for VibeCritic and add the bot as an administrator with permission to post messages.
3. Create a discussion group/community and set its invite link. The bot does not need admin rights in the group for the features in this release.
4. Set the following Cloudflare Worker variables:
   - `TELEGRAM_CHANNEL_ID`: public channel username such as `@YourVibeCriticChannel`, or the numeric channel ID.
   - `TELEGRAM_COMMUNITY_URL`: the group's invite URL.
5. Add these Worker secrets (never commit them):
   - `TELEGRAM_BOT_TOKEN`
   - `TELEGRAM_WEBHOOK_SECRET`: 1-256 characters using only A-Z, a-z, 0-9, underscore, and hyphen.
6. Deploy this Worker, then register its webhook with Telegram using the exact Worker URL:
   `https://<your-worker-subdomain>.workers.dev/telegram/webhook`
   Call Telegram's `setWebhook` method with that URL and the same value as `secret_token`.
7. Open the bot, send `/start`, and test `/latest`, `/search GTA VI`, `/subscribe`, and `/unsubscribe`.

## Deploy

From the repository root:

```sh
npx wrangler deploy --config workers/telegram-hub/wrangler.jsonc
npx wrangler secret put TELEGRAM_BOT_TOKEN --config workers/telegram-hub/wrangler.jsonc
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET --config workers/telegram-hub/wrangler.jsonc
```

Set `TELEGRAM_CHANNEL_ID` and `TELEGRAM_COMMUNITY_URL` under the Worker Settings > Variables and Secrets page in Cloudflare, then deploy again if required by the dashboard.

The D1 binding points to the existing `entertainment-db` database. The Worker creates its own tables lazily; no V3 migration or publishing configuration change is required.

## Webhook registration

Use Telegram Bot API `setWebhook` with:
- `url`: `https://<your-worker-subdomain>.workers.dev/telegram/webhook`
- `secret_token`: the exact `TELEGRAM_WEBHOOK_SECRET` value

Do not paste the bot token or webhook secret into GitHub, chat, or public issues.

## Health check

Open `https://<your-worker-subdomain>.workers.dev/health`. A healthy response contains `ok: true`.

## Tests

```sh
node workers/telegram-hub/test.mjs
```
