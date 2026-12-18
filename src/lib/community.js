const encoder = new TextEncoder();
const SESSION_COOKIE = 'vc_session';
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const USER_FIELDS = 'id, username, display_name, bio, avatar_url, role, status, created_at';

export const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }
});
export const readJson = async request => {
  try { return await request.json(); } catch { return null; }
};
export const cleanText = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 254;
export const validUsername = value => /^[a-zA-Z0-9_]{3,24}$/.test(value);
export const validSlug = value => /^[a-zA-Z0-9\u0600-\u06ff_-]{2,180}$/.test(value);
export const randomToken = (bytes = 32) => {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return [...value].map(byte => byte.toString(16).padStart(2, '0')).join('');
};
export const digest = async value => {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
};
export const passwordHash = async (password, salt) => {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 210000 }, key, 256);
  return [...new Uint8Array(bits)].map(byte => byte.toString(16).padStart(2, '0')).join('');
};
export const sameOrigin = request => {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin && (!request.headers.get('Sec-Fetch-Site') || request.headers.get('Sec-Fetch-Site') === 'same-origin'); }
  catch { return false; }
};
export const requireSameOrigin = request => sameOrigin(request) ? null : json({ error: 'طلب غير مسموح.' }, 403);
const cookieValue = (request, name) => {
  const header = request.headers.get('Cookie') || '';
  const item = header.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='));
  if (!item) return '';
  try { return decodeURIComponent(item.slice(name.length + 1)); } catch { return ''; }
};
export const sessionCookie = (token, maxAge = SESSION_SECONDS) => `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
export const clearSessionCookie = () => `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
export async function getUser(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token || !env.ENTERTAINMENT_DB) return null;
  const tokenHash = await digest(token);
  const row = await env.ENTERTAINMENT_DB.prepare(`SELECT u.${USER_FIELDS.split(', ').join(', u.')}, s.expires_at AS session_expires_at FROM community_sessions s JOIN community_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now') LIMIT 1`).bind(tokenHash).first();
  if (!row || row.status !== 'active') return null;
  return row;
}
export async function createSession(userId, env) {
  const token = randomToken();
  const tokenHash = await digest(token);
  await env.ENTERTAINMENT_DB.prepare("INSERT INTO community_sessions(token_hash,user_id,expires_at) VALUES(?,?,datetime('now','+30 days'))").bind(tokenHash, userId).run();
  return token;
}
export async function rateLimit(env, key, maxHits, windowMinutes) {
  const db = env.ENTERTAINMENT_DB;
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const row = await db.prepare('SELECT hits, window_started_at FROM community_rate_limits WHERE bucket_key=?').bind(key).first();
  if (!row || Date.parse(row.window_started_at.replace(' ', 'T') + 'Z') < Date.now() - windowMinutes * 60000) {
    await db.prepare('INSERT INTO community_rate_limits(bucket_key,hits,window_started_at) VALUES(?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET hits=1,window_started_at=excluded.window_started_at').bind(key, now).run();
    return true;
  }
  if (Number(row.hits) >= maxHits) return false;
  await db.prepare('UPDATE community_rate_limits SET hits=hits+1 WHERE bucket_key=?').bind(key).run();
  return true;
}
export const clientKey = async request => digest(request.headers.get('CF-Connecting-IP') || 'unknown');
export const isModerator = user => user && ['moderator', 'admin'].includes(user.role);
export async function audit(env, actorId, action, targetType, targetId, metadata = {}) {
  await env.ENTERTAINMENT_DB.prepare('INSERT INTO community_audit_log(actor_id,action,target_type,target_id,metadata) VALUES(?,?,?,?,?)').bind(actorId || null, action, targetType, targetId, JSON.stringify(metadata)).run();
}
