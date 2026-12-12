import { readFile } from 'node:fs/promises';

const required=['CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN','RESEND_API_KEY','NEWSLETTER_FROM_EMAIL','NEWSLETTER_UNSUBSCRIBE_SECRET'];
for(const key of required)if(!process.env[key])throw new Error('Missing required secret: '+key);
const databaseId=process.env.NEWSLETTER_D1_DATABASE_ID||'ec7b1c8f-c1e1-4f18-823c-de51ba468399';
const api='https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID+'/d1/database/'+databaseId+'/query';
async function d1(sql,params=[]){const r=await fetch(api,{method:'POST',headers:{authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN,'content-type':'application/json'},body:JSON.stringify({sql,params})});const data=await r.json();if(!r.ok||data.success!==true)throw new Error('Cloudflare D1 query failed: '+JSON.stringify(data.errors||data).slice(0,700));return data.result?.[0]?.results||[]}
const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Algiers',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
const localDate=parts.find(x=>x.type==='year').value+'-'+parts.find(x=>x.type==='month').value+'-'+parts.find(x=>x.type==='day').value;
const localDay=new Date(localDate+'T12:00:00Z').getUTCDay();
const monday=new Date(localDate+'T12:00:00Z');monday.setUTCDate(monday.getUTCDate()-((localDay+6)%7));
const issueKey=monday.toISOString().slice(0,10);
const rows=await d1("SELECT s.email FROM newsletter_subscribers s WHERE s.status='active' AND NOT EXISTS (SELECT 1 FROM newsletter_deliveries d WHERE lower(d.email)=lower(s.email) AND d.issue_key=?) ORDER BY s.id",[issueKey]);
if(!rows.length){console.log('No new confirmed subscribers for issue '+issueKey+'; weekly email skipped.');process.exit(0)}
const trending=JSON.parse(await readFile('src/data/trending.json','utf8')).slice(0,5);
const rssResponse=await fetch('https://vibecritic.pages.dev/rss.xml',{headers:{accept:'application/rss+xml'}});
if(!rssResponse.ok)throw new Error('Could not load published VibeCritic RSS feed: '+rssResponse.status);
const xml=await rssResponse.text();
const decode=s=>String(s||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'");
const reviews=[...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0,6).map(m=>{const field=n=>decode(m[1].match(new RegExp('<'+n+'>([\\s\\S]*?)<\\/'+n+'>'))?.[1]||'');return{title:field('title'),url:field('link'),description:field('description')}}).filter(x=>x.title&&x.url);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hmac=async email=>{const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(process.env.NEWSLETTER_UNSUBSCRIBE_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(email.toLowerCase())))].map(x=>x.toString(16).padStart(2,'0')).join('')};
const reviewHtml=reviews.length?reviews.map(x=>'<li style="margin:0 0 18px"><a href="'+esc(x.url)+'" style="color:#c1a5ff;font-weight:bold;text-decoration:none">'+esc(x.title)+'</a><p style="color:#c7c0d0;margin:5px 0">'+esc(x.description.slice(0,240))+'</p></li>').join(''):'<p>تابع أحدث مراجعاتنا على الموقع.</p>';
const trendHtml=trending.map(x=>'<li style="margin:0 0 10px"><strong>'+esc(x.title||x.name||'')+'</strong>'+(x.type?' — '+esc(x.type):'')+(x.sourceUrl?' · <a href="'+esc(x.sourceUrl)+'" style="color:#c1a5ff">التفاصيل</a>':'')+'</li>').join('');
const monday=new Intl.DateTimeFormat('ar-DZ',{dateStyle:'long',timeZone:'Africa/Algiers'}).format(new Date());
let sent=0,failed=0;
for(const row of rows){const email=String(row.email).toLowerCase(),token=await hmac(email),unsubscribe='https://vibecritic.pages.dev/api/newsletter?action=unsubscribe&email='+encodeURIComponent(email)+'&token='+token;
 const html='<div dir="rtl" style="background:#101016;padding:28px;color:#f7f4fb;font-family:Arial,sans-serif;line-height:1.9"><div style="max-width:640px;margin:auto"><p style="letter-spacing:3px;color:#b99aff;font-size:11px">VIBECRITIC / THE WEEKLY EDIT</p><h1 style="font-size:30px">أسبوعك الترفيهي، في رسالة واحدة.</h1><p style="color:#c8c0d1">'+monday+'</p><h2 style="border-bottom:1px solid #383342;padding-bottom:10px">أحدث المراجعات</h2><ul style="padding-right:20px">'+reviewHtml+'</ul><h2 style="border-bottom:1px solid #383342;padding-bottom:10px">مؤشرات الرواج</h2><ul style="padding-right:20px">'+trendHtml+'</ul><p style="margin-top:32px"><a href="https://vibecritic.pages.dev" style="background:#8e69f5;color:white;padding:12px 20px;border-radius:8px;text-decoration:none">زيارة VibeCritic</a></p><hr style="border-color:#383342;margin-top:30px"><p style="font-size:11px;color:#aaa2b5">تصلك هذه الرسالة لأنك أكدت الاشتراك في نشرة VibeCritic. <a href="'+unsubscribe+'" style="color:#c1a5ff">إلغاء الاشتراك</a>.</p></div></div>';
 try{const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:'Bearer '+process.env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:process.env.NEWSLETTER_FROM_EMAIL,to:[email],subject:'نشرة VibeCritic الأسبوعية — '+monday,html,headers:{'List-Unsubscribe':'<'+unsubscribe+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}})});if(!response.ok)throw new Error((await response.text()).slice(0,300));await d1("INSERT OR IGNORE INTO newsletter_deliveries(email,issue_key) VALUES(?,?)",[email,issueKey]);sent++;}catch(error){failed++;console.error('Newsletter send failed for one subscriber:',error.message)}
}
console.log(JSON.stringify({issueKey,subscribers:rows.length,sent,failed,reviews:reviews.length,trending:trending.length}));
if(failed)process.exitCode=1;
