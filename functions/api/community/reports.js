import { json, readJson, cleanText, getUser, requireSameOrigin, randomToken, audit, rateLimit } from '../../../src/lib/community.js';
export async function onRequestPost({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const user = await getUser(request, env); if (!user) return json({ error: 'سجّل الدخول للإبلاغ.' }, 401);
  if (!await rateLimit(env, 'report:' + user.id, 10, 60)) return json({ error: 'وصلت إلى حد البلاغات المؤقت. حاول لاحقاً.' }, 429);
  const data = await readJson(request); if (!data) return json({ error: 'بيانات غير صالحة.' }, 400);
  const commentId = cleanText(data.commentId, 64), reason = cleanText(data.reason, 24), details = cleanText(data.details, 500);
  if (!['spam','abuse','spoiler','misinformation','other'].includes(reason) || !commentId) return json({ error: 'سبب الإبلاغ غير صالح.' }, 400);
  try {
    const id = randomToken(16);
    await env.ENTERTAINMENT_DB.prepare("INSERT INTO community_reports(id,reporter_id,comment_id,reason,details) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM community_comments WHERE id=? AND status='visible')").bind(id,user.id,commentId,reason,details,commentId).run();
    await audit(env, user.id, 'comment.report', 'comment', commentId, { reason });
    return json({ ok: true, message: 'وصل بلاغك إلى فريق الإشراف.' }, 201);
  } catch { return json({ error: 'سبق أن أبلغت عن هذا التعليق أو أنه غير متاح.' }, 409); }
}
