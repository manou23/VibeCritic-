import { json, readJson, cleanText, validEmail, validUsername, randomToken, digest, passwordHash, requireSameOrigin, rateLimit, clientKey } from '../../../src/lib/community.js';

export async function onRequestPost({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const db = env.ENTERTAINMENT_DB; if (!db) return json({ error: 'خدمة الحسابات غير مهيأة.' }, 503);
  const ip = await clientKey(request);
  if (!await rateLimit(env, 'register:' + ip, 5, 60)) return json({ error: 'محاولات كثيرة. حاول بعد ساعة.' }, 429);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const username = cleanText(data.username, 24), email = cleanText(data.email, 254).toLowerCase();
  const displayName = cleanText(data.displayName || username, 40), password = String(data.password || '');
  if (!validUsername(username)) return json({ error: 'اسم المستخدم يجب أن يكون 3–24 حرفاً إنجليزياً أو رقماً أو _.' }, 400);
  if (!validEmail(email)) return json({ error: 'أدخل بريداً إلكترونياً صحيحاً.' }, 400);
  if (password.length < 10 || password.length > 128 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return json({ error: 'كلمة المرور يجب أن تحتوي 10 أحرف على الأقل وحرفاً ورقماً.' }, 400);
  if (cleanText(data.website, 100)) return json({ ok: true, message: 'تم استلام الطلب.' });
  const exists = await db.prepare('SELECT id FROM community_users WHERE email=? OR username=? COLLATE NOCASE LIMIT 1').bind(email, username).first();
  if (exists) return json({ error: 'البريد الإلكتروني أو اسم المستخدم مستخدم بالفعل.' }, 409);
  const fromEmail = env.COMMUNITY_FROM_EMAIL || env.NEWSLETTER_FROM_EMAIL;
  if (!env.RESEND_API_KEY || !fromEmail) return json({ error: 'التسجيل متوقف مؤقتاً حتى تهيئة خدمة إرسال رسائل التحقق.' }, 503);
  const id = randomToken(16), salt = randomToken(16), hash = await passwordHash(password, salt);
  const token = randomToken(), tokenHash = await digest(token);
  try {
    await db.batch([
      db.prepare("INSERT INTO community_users(id,username,email,password_hash,password_salt,display_name,status) VALUES(?,?,?,?,?,?,'pending')").bind(id, username, email, hash, salt, displayName || username),
      db.prepare("INSERT INTO community_email_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,'verify_email',datetime('now','+24 hours'))").bind(tokenHash, id)
    ]);
  } catch (error) {
    try {
      const duplicate = await db.prepare('SELECT id FROM community_users WHERE email=? OR username=? COLLATE NOCASE LIMIT 1').bind(email, username).first();
      if (duplicate) return json({ error: 'البريد الإلكتروني أو اسم المستخدم مستخدم بالفعل. تحقق من البيانات وحاول مجدداً.' }, 409);
    } catch {}
    console.error('Community account creation failed', error);
    return json({ error: 'تعذر إنشاء الحساب حالياً. حاول لاحقاً.' }, 503);
  }
  const base = env.SITE_URL || env.CF_PAGES_URL || 'https://vibecritic.pages.dev';
  const verifyUrl = base.replace(/\/$/, '') + '/api/community/verify?token=' + token;
  const html = '<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.9;color:#17131f"><h1>أهلاً بك في VibeCritic</h1><p>أكد بريدك الإلكتروني لتفعيل حسابك.</p><p><a href="' + verifyUrl + '" style="display:inline-block;background:#8d67f5;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px">تأكيد البريد الإلكتروني</a></p><p>ينتهي الرابط خلال 24 ساعة.</p></div>';
  let sent;
  try {
    sent = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: fromEmail, to: [email], subject: 'أكد بريدك الإلكتروني في VibeCritic', html }) });
  } catch {
    await db.prepare('DELETE FROM community_users WHERE id=?').bind(id).run();
    return json({ error: 'تعذر الاتصال بخدمة البريد حالياً. حاول لاحقاً.' }, 503);
  }
  if (!sent.ok) {
    await db.prepare('DELETE FROM community_users WHERE id=?').bind(id).run();
    return json({ error: 'تعذر إرسال رسالة التحقق. حاول لاحقاً.' }, 503);
  }
  return json({ ok: true, message: 'أنشأنا حسابك. افتح بريدك واضغط رابط التأكيد لتفعيله.' }, 201);
}
