const JSON_HEADERS = {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'same-origin'};
const encoder = new TextEncoder();
export const reply = (data,status=200,extra={}) => new Response(JSON.stringify(data),{status,headers:{...JSON_HEADERS,...extra}});
export const fail = (message,status=400) => reply({ok:false,error:message},status);
export const uuid = () => crypto.randomUUID();
export const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');
export const randomToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(v=>v.toString(16).padStart(2,'0')).join('');
export const validOrigin = request => {
  const origin=request.headers.get('Origin');
  if(!origin)return false;
  try{return new URL(origin).origin===new URL(request.url).origin && (!request.headers.get('Sec-Fetch-Site') || request.headers.get('Sec-Fetch-Site')==='same-origin')}catch{return false}
};
export const readBody = async request => {
  const type=request.headers.get('content-type')||'';
  if(!type.includes('application/json'))throw new Error('استخدم طلب JSON صالحاً.');
  const body=await request.json();
  if(!body || typeof body!=='object' || Array.isArray(body))throw new Error('بيانات الطلب غير صالحة.');
  return body;
};
export const cookieToken = request => {
  const cookie=request.headers.get('Cookie')||'';
  const pair=cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('vc_session='));
  return pair ? decodeURIComponent(pair.slice('vc_session='.length)) : '';
};
export const sessionCookie = (token,maxAge=60*60*24*14) => `vc_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export async function currentUser(request,env){
  const token=cookieToken(request);
  if(!token || !env.ENTERTAINMENT_DB)return null;
  const hash=await digest(token);
  const row=await env.ENTERTAINMENT_DB.prepare(`SELECT u.id,u.email,u.username,u.display_name,u.role,u.status,u.avatar_url,u.bio,s.id AS session_id FROM community_sessions s JOIN community_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now') LIMIT 1`).bind(hash).first();
  return row && row.status==='active' ? row : null;
}
export async function enforceRateLimit(db,bucket,subject,maxHits,minutes){
  const hash=await digest(subject||'unknown');
  const start=new Date(Math.floor(Date.now()/(minutes*60000))*minutes*60000).toISOString().slice(0,19).replace('T',' ');
  await db.prepare(`INSERT INTO community_rate_limits(bucket,subject_hash,window_started_at,hits) VALUES(?,?,?,1) ON CONFLICT(bucket,subject_hash,window_started_at) DO UPDATE SET hits=hits+1`).bind(bucket,hash,start).run();
  const row=await db.prepare('SELECT hits FROM community_rate_limits WHERE bucket=? AND subject_hash=? AND window_started_at=?').bind(bucket,hash,start).first();
  return Number(row?.hits||0)<=maxHits;
}
export async function hashPassword(password,salt){
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:310000,hash:'SHA-256'},key,256);
  return [...new Uint8Array(bits)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export async function issueSession(request,env,userId){
  const token=randomToken(),id=uuid(),hash=await digest(token),ip=await digest(request.headers.get('CF-Connecting-IP')||'unknown'),ua=await digest(request.headers.get('User-Agent')||'unknown');
  await env.ENTERTAINMENT_DB.prepare(`INSERT INTO community_sessions(id,user_id,token_hash,expires_at,ip_hash,user_agent_hash) VALUES(?,?,?,datetime('now','+14 days'),?,?)`).bind(id,userId,hash,ip,ua).run();
  await env.ENTERTAINMENT_DB.prepare(`UPDATE community_users SET last_login_at=datetime('now'),updated_at=datetime('now') WHERE id=?`).bind(userId).run();
  return sessionCookie(token);
}
export const publicUser = user => ({id:user.id,username:user.username,displayName:user.display_name,role:user.role,avatarUrl:user.avatar_url||null,bio:user.bio||''});
