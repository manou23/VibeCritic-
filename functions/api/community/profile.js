import { json, cleanText, validUsername } from '../../../src/lib/community.js';
export async function onRequestGet({ request, env }) {
  const username = cleanText(new URL(request.url).searchParams.get('username'), 24);
  if (!validUsername(username)) return json({ error: 'اسم المستخدم غير صالح.' }, 400);
  const db = env.ENTERTAINMENT_DB;
  const user = await db.prepare("SELECT id,username,display_name,bio,created_at FROM community_users WHERE username=? COLLATE NOCASE AND status='active' LIMIT 1").bind(username).first();
  if (!user) return json({ error: 'لم نعثر على هذا الملف الشخصي.' }, 404);
  const [comments, ratings, recent] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS total FROM community_comments WHERE user_id=? AND status='visible'").bind(user.id).first(),
    db.prepare('SELECT COUNT(*) AS total FROM community_ratings WHERE user_id=?').bind(user.id).first(),
    db.prepare("SELECT content_slug,content_type,body,created_at FROM community_comments WHERE user_id=? AND status='visible' ORDER BY created_at DESC LIMIT 8").bind(user.id).all()
  ]);
  return json({ profile: { username:user.username,displayName:user.display_name,bio:user.bio,joinedAt:user.created_at,commentCount:Number(comments?.total||0),ratingCount:Number(ratings?.total||0),recentComments:recent.results||[] } });
}
