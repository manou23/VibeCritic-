import { json, readJson, cleanText, validEmail, validUsername, passwordHash, digest, createSession, sessionCookie, requireSameOrigin, rateLimit, clientKey } from '../../../src/lib/community.js';
export async function onRequestPost({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const db = env.ENTERTAINMENT_DB; if (!db) return json({ error: 'خدمة الحسابات غير مهيأة.' }, 503);
  const ip = await clientKey(request); if (!await rateLimit(env, 'login:' + ip, 12, 15)) return json({ error: 'محاولات دخول كثيرة. انتظر قليلاً.' }, 429);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const identity = cleanText(data.identity, 254), password = String(data.password || '');
  if (!identity || password.length > 128) return json({ error: 'أدخل بيانات الدخول.' }, 400);
  const user = await db.prepare('SELECT id,username,email,password_hash,password_salt,status FROM community_users WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE LIMIT 1').bind(identity, identity).first();
  const salt = user?.password_salt || 'vibecritic-fixed-invalid-salt';
  const candidate = await passwordHash(password, salt);
  if (!user || candidate !== user.password_hash) return json({ error: 'بيانات الدخول غير صحيحة.' }, 401);
  if (user.status !== 'active') return json({ error: 'يجب تأكيد بريدك الإلكتروني قبل تسجيل الدخول.' }, 403);
  const token = await createSession(user.id, env);
  await db.prepare("UPDATE community_users SET last_login_at=datetime('now') WHERE id=?").bind(user.id).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token) });
}
