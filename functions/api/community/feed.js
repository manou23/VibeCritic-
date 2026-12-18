import { json } from '../../../src/lib/community.js';
export async function onRequestGet({ env }) {
  const db = env.ENTERTAINMENT_DB;
  const [recent, top] = await Promise.all([
    db.prepare("SELECT c.id,c.content_slug,c.content_type,c.body,c.created_at,u.username,u.display_name FROM community_comments c JOIN community_users u ON u.id=c.user_id WHERE c.status='visible' ORDER BY c.created_at DESC LIMIT 30").all(),
    db.prepare("SELECT content_slug,content_type,COUNT(*) AS count,ROUND(AVG(score),1) AS average FROM community_ratings GROUP BY content_slug,content_type HAVING COUNT(*)>=2 ORDER BY average DESC,count DESC LIMIT 8").all()
  ]);
  return json({ recent: recent.results || [], topRated: top.results || [] });
}
