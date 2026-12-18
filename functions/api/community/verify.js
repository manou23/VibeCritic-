import { json, digest } from '../../../src/lib/community.js';
export async function onRequestGet({ request, env }) {
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!/^[a-f0-9]{64}$/.test(token)) return new Response('رابط التفعيل غير صالح.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const db = env.ENTERTAINMENT_DB; if (!db) return json({ error: 'الخدمة غير مهيأة.' }, 503);
  const hash = await digest(token);
  const row = await db.prepare("SELECT user_id FROM community_email_tokens WHERE token_hash=? AND purpose='verify_email' AND expires_at>datetime('now')").bind(hash).first();
  if (!row) return new Response('انتهت صلاحية الرابط أو تم استخدامه مسبقاً. يمكنك التسجيل مجدداً.', { status: 410, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  await db.batch([
    db.prepare("UPDATE community_users SET status='active',email_verified_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='pending'").bind(row.user_id),
    db.prepare('DELETE FROM community_email_tokens WHERE token_hash=?').bind(hash)
  ]);
  return Response.redirect(new URL('/account/?verified=1', request.url), 303);
}
