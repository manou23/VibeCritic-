import { json, getUser, isModerator } from '../../../../src/lib/community.js';
export async function onRequestGet({ request, env }) {
  const user = await getUser(request, env);
  if (!isModerator(user)) return json({ error: 'غير مصرح.' }, 403);
  const db = env.ENTERTAINMENT_DB;
  const [members, active, comments, reports, ratings] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total FROM community_users').first(),
    db.prepare("SELECT COUNT(*) AS total FROM community_users WHERE status='active'").first(),
    db.prepare("SELECT COUNT(*) AS total FROM community_comments WHERE status='visible'").first(),
    db.prepare("SELECT COUNT(*) AS total FROM community_reports WHERE status='open'").first(),
    db.prepare('SELECT COUNT(*) AS total FROM community_ratings').first()
  ]);
  return json({ members: Number(members?.total || 0), activeMembers: Number(active?.total || 0), visibleComments: Number(comments?.total || 0), openReports: Number(reports?.total || 0), ratings: Number(ratings?.total || 0) });
}
