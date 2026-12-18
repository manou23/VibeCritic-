import { json, readJson, cleanText, getUser, requireSameOrigin, audit } from '../../../../src/lib/community.js';

export async function onRequestGet({ request, env }) {
  const actor = await getUser(request, env);
  if (!actor || actor.role !== 'admin') return json({ error: 'هذه العملية متاحة لمدير المنصة فقط.' }, 403);
  const rows = await env.ENTERTAINMENT_DB.prepare("SELECT id,username,email,display_name,role,status,created_at,last_login_at FROM community_users ORDER BY created_at DESC LIMIT 200").all();
  return json({ users: rows.results || [] });
}

export async function onRequestPatch({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const actor = await getUser(request, env);
  if (!actor || actor.role !== 'admin') return json({ error: 'هذه العملية متاحة لمدير المنصة فقط.' }, 403);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const targetId = cleanText(data.userId, 64), action = cleanText(data.action, 20);
  if (!targetId || !['suspend','activate','moderator','member'].includes(action)) return json({ error: 'الإجراء غير صالح.' }, 400);
  if (targetId === actor.id) return json({ error: 'لا يمكنك تغيير صلاحيات حسابك من هذه الشاشة.' }, 409);
  const target = await env.ENTERTAINMENT_DB.prepare('SELECT id,role,status FROM community_users WHERE id=?').bind(targetId).first();
  if (!target) return json({ error: 'الحساب غير موجود.' }, 404);
  const affectsAdmin = target.role === 'admin' && (action === 'suspend' || action === 'moderator' || action === 'member');
  if (affectsAdmin) {
    const count = await env.ENTERTAINMENT_DB.prepare("SELECT COUNT(*) AS total FROM community_users WHERE role='admin' AND status='active' AND id<>?").bind(targetId).first();
    if (Number(count?.total || 0) < 1) return json({ error: 'لا يمكن تعطيل أو تخفيض صلاحية آخر مدير نشط.' }, 409);
  }
  if (action === 'suspend') {
    await env.ENTERTAINMENT_DB.batch([
      env.ENTERTAINMENT_DB.prepare("UPDATE community_users SET status='suspended',updated_at=datetime('now') WHERE id=?").bind(targetId),
      env.ENTERTAINMENT_DB.prepare('DELETE FROM community_sessions WHERE user_id=?').bind(targetId)
    ]);
  } else if (action === 'activate') {
    await env.ENTERTAINMENT_DB.prepare("UPDATE community_users SET status='active',updated_at=datetime('now') WHERE id=? AND email_verified_at IS NOT NULL").bind(targetId).run();
  } else {
    await env.ENTERTAINMENT_DB.prepare("UPDATE community_users SET role=?,updated_at=datetime('now') WHERE id=?").bind(action, targetId).run();
  }
  await audit(env, actor.id, 'user.' + action, 'user', targetId);
  return json({ ok: true });
}
