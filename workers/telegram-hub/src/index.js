const SITE_URL = 'https://vibecritic.pages.dev';
const RSS_URL = SITE_URL + '/rss.xml';
const MAX_SEARCH_RESULTS = 5;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
});

export function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function decodeXml(value = '') {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .trim();
}

function tag(block, name) {
  const match = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return match ? decodeXml(match[1]) : '';
}

export function parseRssItems(xml = '') {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)]
    .map((match) => {
      const block = match[1];
      const title = tag(block, 'title');
      const link = tag(block, 'link');
      const description = tag(block, 'description');
      const pubDate = tag(block, 'pubDate');
      const timestamp = Date.parse(pubDate);
      return { title, link, description, pubDate, timestamp: Number.isFinite(timestamp) ? timestamp : 0 };
    })
    .filter((item) => item.title && /^https:\/\//i.test(item.link))
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function buildReviewMessage(item) {
  const description = item.description ? item.description.slice(0, 700) : 'مراجعة جديدة على VibeCritic.';
  return [
    '🎬 <b>مراجعة جديدة على VibeCritic</b>',
    '',
    '<b>' + escapeHtml(item.title.replace(/\s*[—-]\s*مراجعة VibeCritic\s*$/i, '')) + '</b>',
    escapeHtml(description),
    '',
    '⭐ <a href="' + escapeHtml(item.link) + '">اقرأ المراجعة والتقييم الكامل</a>',
  ].join('\n');
}

async function ensureSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS telegram_subscribers (
    chat_id TEXT PRIMARY KEY,
    username TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS telegram_published_items (
    link TEXT PRIMARY KEY,
    published_at TEXT NOT NULL,
    status TEXT NOT NULL
  )`).run();
}

async function telegram(env, method, payload) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('Missing TELEGRAM_BOT_TOKEN secret');
  const response = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error('Telegram API ' + method + ' failed: ' + (result.description || response.status));
  return result.result;
}

async function sendMessage(env, chatId, text, extra = {}) {
  return telegram(env, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: false,
    ...extra,
  });
}

async function fetchFeed(env) {
  const response = await fetch(env.RSS_URL || RSS_URL, {
    headers: { 'user-agent': 'VibeCritic-Telegram-Hub/1.0' },
    cf: { cacheTtl: 120, cacheEverything: true },
  });
  if (!response.ok) throw new Error('RSS feed returned HTTP ' + response.status);
  return parseRssItems(await response.text());
}

async function latestItems(env) {
  const items = await fetchFeed(env);
  return items.slice(-MAX_SEARCH_RESULTS).reverse();
}

function mainKeyboard(env) {
  const rows = [
    [{ text: '🆕 أحدث المراجعات', callback_data: 'latest' }, { text: '🔔 تفعيل التنبيهات', callback_data: 'subscribe' }],
  ];
  if (env.TELEGRAM_COMMUNITY_URL) rows.push([{ text: '👥 مجتمع VibeCritic', url: env.TELEGRAM_COMMUNITY_URL }]);
  rows.push([{ text: '🌐 زيارة الموقع', url: env.SITE_URL || SITE_URL }]);
  return { inline_keyboard: rows };
}

async function sendLatest(env, chatId) {
  const items = await latestItems(env);
  if (!items.length) return sendMessage(env, chatId, 'لا توجد مراجعات في الخلاصة حالياً.');
  for (const item of items) await sendMessage(env, chatId, buildReviewMessage(item));
}

async function subscribe(env, chat) {
  if (chat.type !== 'private') {
    return sendMessage(env, chat.id, 'افتح محادثة البوت الخاصة لتفعيل التنبيهات الشخصية.');
  }
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO telegram_subscribers (chat_id, username, active, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET username=excluded.username, active=1, updated_at=excluded.updated_at`)
    .bind(String(chat.id), chat.username || null, now, now).run();
  return sendMessage(env, chat.id, '✅ تم تفعيل إشعارات VibeCritic. ستصلك المراجعات الجديدة تلقائياً.', {
    reply_markup: mainKeyboard(env),
  });
}

async function unsubscribe(env, chatId) {
  await env.DB.prepare('UPDATE telegram_subscribers SET active=0, updated_at=? WHERE chat_id=?')
    .bind(new Date().toISOString(), String(chatId)).run();
  return sendMessage(env, chatId, 'تم إيقاف التنبيهات. يمكنك تفعيلها مجدداً في أي وقت عبر /subscribe.');
}

async function searchReviews(env, chatId, query) {
  if (!query) return sendMessage(env, chatId, 'اكتب كلمة البحث بعد الأمر، مثال: /search GTA VI');
  const items = (await fetchFeed(env)).slice().reverse()
    .filter((item) => (item.title + ' ' + item.description).toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    .slice(0, MAX_SEARCH_RESULTS);
  if (!items.length) return sendMessage(env, chatId, 'لم أعثر على مراجعة مطابقة في آخر 100 مراجعة. جرّب اسماً آخر أو زر الموقع.');
  for (const item of items) await sendMessage(env, chatId, buildReviewMessage(item));
}

async function handleMessage(env, message) {
  const chat = message.chat;
  const text = (message.text || '').trim();
  const [rawCommand = '', ...args] = text.split(/\s+/);
  const command = rawCommand.split('@')[0].toLowerCase();
  const query = args.join(' ');

  if (command === '/start') {
    return sendMessage(env, chat.id,
      'مرحباً بك في <b>VibeCritic</b> 🎬\nمنصتك العربية لمراجعات الألعاب والأفلام والمسلسلات.\n\nاستخدم الأزرار أو الأوامر للعثور على المراجعات وتفعيل التنبيهات.',
      { reply_markup: mainKeyboard(env) });
  }
  if (command === '/help') {
    return sendMessage(env, chat.id,
      '<b>أوامر VibeCritic</b>\n/latest — أحدث المراجعات\n/search كلمة — البحث في المراجعات المنشورة\n/subscribe — تفعيل الإشعارات\n/unsubscribe — إيقاف الإشعارات\n/community — رابط المجتمع');
  }
  if (command === '/latest') return sendLatest(env, chat.id);
  if (command === '/search') return searchReviews(env, chat.id, query);
  if (command === '/subscribe') return subscribe(env, chat);
  if (command === '/unsubscribe') return unsubscribe(env, chat.id);
  if (command === '/community') {
    return sendMessage(env, chat.id, env.TELEGRAM_COMMUNITY_URL
      ? '👥 <a href="' + escapeHtml(env.TELEGRAM_COMMUNITY_URL) + '">انضم إلى مجتمع VibeCritic</a>'
      : 'رابط المجتمع لم يُضبط بعد. تابع القناة الرسمية مؤقتاً.');
  }
}

async function handleCallback(env, callback) {
  const chat = callback.message?.chat;
  if (!chat) return;
  await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id });
  if (callback.data === 'latest') return sendLatest(env, chat.id);
  if (callback.data === 'subscribe') return subscribe(env, chat);
}

async function handleUpdate(env, update) {
  if (update.message) return handleMessage(env, update.message);
  if (update.callback_query) return handleCallback(env, update.callback_query);
}

async function getArticleImage(url) {
  try {
    const response = await fetch(url, { headers: { 'user-agent': 'VibeCritic-Telegram-Hub/1.0' } });
    if (!response.ok) return null;
    const html = await response.text();
    const match = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (!match) return null;
    const imageUrl = new URL(decodeXml(match[1]), url);
    return /^https?:$/.test(imageUrl.protocol) ? imageUrl.href : null;
  } catch {
    return null;
  }
}

async function publishOne(env, item) {
  const caption = buildReviewMessage(item).slice(0, 1000);
  const imageUrl = await getArticleImage(item.link);
  if (imageUrl) {
    try {
      await telegram(env, 'sendPhoto', {
        chat_id: env.TELEGRAM_CHANNEL_ID,
        photo: imageUrl,
        caption,
        parse_mode: 'HTML',
      });
      return;
    } catch (error) {
      console.log('Photo delivery failed; falling back to text:', error.message);
    }
  }
  await sendMessage(env, env.TELEGRAM_CHANNEL_ID, caption);
}

async function notifySubscribers(env, item) {
  const result = await env.DB.prepare('SELECT chat_id FROM telegram_subscribers WHERE active=1').all();
  for (const subscriber of result.results || []) {
    try {
      await sendMessage(env, subscriber.chat_id, buildReviewMessage(item));
    } catch (error) {
      console.log('Subscriber delivery failed:', subscriber.chat_id, error.message);
      if (/blocked|deactivated|chat not found/i.test(error.message)) {
        await env.DB.prepare('UPDATE telegram_subscribers SET active=0, updated_at=? WHERE chat_id=?')
          .bind(new Date().toISOString(), subscriber.chat_id).run();
      }
    }
  }
}

async function publishNewReviews(env) {
  if (!env.DB || !env.TELEGRAM_CHANNEL_ID || !env.TELEGRAM_BOT_TOKEN) {
    console.log('Telegram cron skipped: DB, TELEGRAM_CHANNEL_ID or TELEGRAM_BOT_TOKEN is missing.');
    return;
  }
  await ensureSchema(env.DB);
  const items = await fetchFeed(env);
  if (!items.length) return;

  const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM telegram_published_items').first();
  if (!count?.count) {
    const now = new Date().toISOString();
    for (const item of items) {
      await env.DB.prepare('INSERT OR IGNORE INTO telegram_published_items (link, published_at, status) VALUES (?, ?, ?)')
        .bind(item.link, now, 'baseline').run();
    }
    console.log('Telegram baseline created for', items.length, 'existing RSS items; no historical posts sent.');
    return;
  }

  const fresh = [];
  for (const item of items) {
    const exists = await env.DB.prepare('SELECT 1 AS found FROM telegram_published_items WHERE link=?')
      .bind(item.link).first();
    if (!exists) fresh.push(item);
  }

  for (const item of fresh) {
    try {
      await publishOne(env, item);
      await env.DB.prepare('INSERT OR IGNORE INTO telegram_published_items (link, published_at, status) VALUES (?, ?, ?)')
        .bind(item.link, new Date().toISOString(), 'posted').run();
      await notifySubscribers(env, item);
      console.log('Published Telegram review:', item.link);
    } catch (error) {
      console.log('Telegram review publish failed:', item.link, error.message);
      break;
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'vibecritic-telegram-hub', time: new Date().toISOString() });
    }
    if (request.method === 'POST' && url.pathname === '/telegram/webhook') {
      const supplied = request.headers.get('x-telegram-bot-api-secret-token');
      if (!env.TELEGRAM_WEBHOOK_SECRET || supplied !== env.TELEGRAM_WEBHOOK_SECRET) {
        return json({ ok: false, error: 'unauthorized' }, 401);
      }
      try {
        await ensureSchema(env.DB);
        await handleUpdate(env, await request.json());
        return json({ ok: true });
      } catch (error) {
        console.log('Telegram webhook error:', error.message);
        return json({ ok: false, error: 'webhook_failed' }, 500);
      }
    }
    return json({ ok: false, error: 'not_found' }, 404);
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(publishNewReviews(env));
  },
};
