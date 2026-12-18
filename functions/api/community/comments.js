import { json, readJson, cleanText, validSlug, getUser, requireSameOrigin, rateLimit, clientKey, randomToken, audit } from '../../../src/lib/community.js';
const TYPES = new Set(['game','movie','series']);
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url), slug = url.searchParams.get('slug') || '';
  if (!validSlug(slug)) return json({ error: 'معرّف المقال غير صالح.' }, 400);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 30));
  const rows = await env.ENTERTAINMENT_DB.prepare("SELECT c.id,c.parent_id,c.body,c.created_at,c.edited_at,u.username,u.display_name,u.avatar_url FROM community_comments c JOIN community_users u ON u.id=c.user_id WHERE c.content_slug=? AND c.status='visible' ORDER BY c.created_at ASC LIMIT ?").bind(slug, limit).all();
  return json({ comments: rows.results || [] });
}
export async function onRequestPost({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const user = await getUser(request, env); if (!user) return json({ error: 'سجّل الدخول للمشاركة في النقاش.' }, 401);
  const ip = await clientKey(request); if (!await rateLimit(env, 'comment:' + user.id + ':' + ip, 8, 10)) return json({ error: 'تكتب بسرعة كبيرة. انتظر قليلاً.' }, 429);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const slug = cleanText(data.slug, 180), type = cleanText(data.type, 10), body = cleanText(data.body, 1500), parentId = cleanText(data.parentId, 64);
  if (!validSlug(slug) || !TYPES.has(type) || body.length < 3) return json({ error: 'تحقق من نص التعليق والصفحة.' }, 400);
  if (parentId) {
    const parent = await env.ENTERTAINMENT_DB.prepare("SELECT id FROM community_comments WHERE id=? AND content_slug=? AND status='visible'").bind(parentId, slug).first();
    if (!parent) return json({ error: 'التعليق الأصلي غير متاح.' }, 404);
  }
  const id = randomToken(16);
  await env.ENTERTAINMENT_DB.prepare("INSERT INTO community_comments(id,user_id,content_slug,content_type,parent_id,body) VALUES(?,?,?,?,?,?)").bind(id, user.id, slug, type, parentId || null, body).run();
  await audit(env, user.id, 'comment.create', 'comment', id);
  return json({ ok: true, comment: { id, parent_id: parentId || null, body, username: user.username, display_name: user.display_name, created_at: new Date().toISOString() } }, 201);
}
