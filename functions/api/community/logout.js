import { json, digest, requireSameOrigin, clearSessionCookie } from '../../../src/lib/community.js';
export async function onRequestPost({ request, env }) {
  const denied = requireSameOrigin(request); if (denied) return denied;
  const token = (request.headers.get('Cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith('vc_session='))?.slice(11);
  if (token && env.ENTERTAINMENT_DB) await env.ENTERTAINMENT_DB.prepare('DELETE FROM community_sessions WHERE token_hash=?').bind(await digest(decodeURIComponent(token))).run();
  return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });
}
