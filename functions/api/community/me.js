import { json, readJson, getUser, cleanText, requireSameOrigin, audit } from '../../../src/lib/community.js';
export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  if (!user) return json({ user: null }, 200);
  return json({ user: { id: user.id, username: user.username, displayName: user.display_name, bio: user.bio, avatarUrl: user.avatar_url, role: user.role, createdAt: user.created_at } });
}
export async function onRequestPatch({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const user = await getUser(request, env); if (!user) return json({ error: 'سجّل الدخول أولاً.' }, 401);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const displayName = cleanText(data.displayName, 40), bio = cleanText(data.bio, 240);
  if (!displayName) return json({ error: 'اسم العرض مطلوب.' }, 400);
  await env.ENTERTAINMENT_DB.prepare("UPDATE community_users SET display_name=?,bio=?,updated_at=datetime('now') WHERE id=?").bind(displayName, bio, user.id).run();
  await audit(env, user.id, 'profile.update', 'user', user.id);
  return json({ ok: true, user: { username: user.username, displayName, bio, role: user.role } });
}
