import { json, readJson, getUser, isModerator, requireSameOrigin, audit } from '../../../../src/lib/community.js';
export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env); if (!isModerator(user)) return json({ error: 'غير مصرح.' }, 403);
  const status = new URL(request.url).searchParams.get('status') === 'reviewed' ? 'reviewed' : 'open';
  const rows = await env.ENTERTAINMENT_DB.prepare("SELECT r.id,r.reason,r.details,r.created_at,c.id AS comment_id,c.body,c.content_slug,u.username AS reporter,author.username AS author FROM community_reports r JOIN community_comments c ON c.id=r.comment_id JOIN community_users u ON u.id=r.reporter_id JOIN community_users author ON author.id=c.user_id WHERE r.status=? ORDER BY r.created_at DESC LIMIT 100").bind(status).all();
  return json({ reports: rows.results || [] });
}
export async function onRequestPatch({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const user = await getUser(request, env); if (!isModerator(user)) return json({ error: 'غير مصرح.' }, 403);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const action = String(data.action || ''), reportId = String(data.reportId || ''), commentId = String(data.commentId || '');
  if (!['hide','restore','dismiss'].includes(action)) return json({ error: 'إجراء غير صالح.' }, 400);
  if (action === 'hide' || action === 'restore') {
    await env.ENTERTAINMENT_DB.prepare("UPDATE community_comments SET status=?,updated_at=datetime('now') WHERE id=?").bind(action === 'hide' ? 'hidden' : 'visible', commentId).run();
    await audit(env, user.id, 'comment.' + action, 'comment', commentId);
  }
  if (reportId) {
    await env.ENTERTAINMENT_DB.prepare("UPDATE community_reports SET status=?,reviewed_by=?,reviewed_at=datetime('now') WHERE id=?").bind(action === 'dismiss' ? 'dismissed' : 'reviewed', user.id, reportId).run();
    await audit(env, user.id, 'report.' + action, 'report', reportId);
  }
  return json({ ok: true });
}
