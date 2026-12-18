import { json, readJson, cleanText, validSlug, getUser, requireSameOrigin, randomToken, audit, rateLimit } from '../../../src/lib/community.js';
const TYPES = new Set(['game','movie','series']);
export async function onRequestGet({ request, env }) {
  const slug = new URL(request.url).searchParams.get('slug') || '';
  if (!validSlug(slug)) return json({ error: 'معرّف العمل غير صالح.' }, 400);
  const row = await env.ENTERTAINMENT_DB.prepare('SELECT COUNT(*) AS count, ROUND(AVG(score),1) AS average FROM community_ratings WHERE content_slug=?').bind(slug).first();
  const user = await getUser(request, env);
  const own = user ? await env.ENTERTAINMENT_DB.prepare('SELECT score FROM community_ratings WHERE user_id=? AND content_slug=?').bind(user.id, slug).first() : null;
  return json({ count: Number(row?.count || 0), average: row?.average == null ? null : Number(row.average), ownScore: own?.score ?? null });
}
export async function onRequestPost({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const user = await getUser(request, env); if (!user) return json({ error: 'سجّل الدخول لتقييم هذا العمل.' }, 401);
  if (!await rateLimit(env, 'rating:' + user.id, 20, 60)) return json({ error: 'وصلت إلى حد التقييمات المؤقت. حاول لاحقاً.' }, 429);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const slug = cleanText(data.slug, 180), type = cleanText(data.type, 10), score = Number(data.score);
  if (!validSlug(slug) || !TYPES.has(type) || !Number.isInteger(score) || score < 1 || score > 10) return json({ error: 'اختر تقييماً من 1 إلى 10.' }, 400);
  await env.ENTERTAINMENT_DB.prepare("INSERT INTO community_ratings(user_id,content_slug,content_type,score) VALUES(?,?,?,?) ON CONFLICT(user_id,content_slug) DO UPDATE SET score=excluded.score,content_type=excluded.content_type,updated_at=datetime('now')").bind(user.id,slug,type,score).run();
  await audit(env,user.id,'rating.save','work',slug,{score});
  const row=await env.ENTERTAINMENT_DB.prepare('SELECT COUNT(*) AS count, ROUND(AVG(score),1) AS average FROM community_ratings WHERE content_slug=?').bind(slug).first();
  return json({ok:true,count:Number(row?.count||0),average:row?.average==null?null:Number(row.average),ownScore:score});
}
