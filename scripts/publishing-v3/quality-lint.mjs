// Deterministic editorial lint; no AI or external requests.
const META_LEAK=/(ملف الأدلة|الأدلة المقدمة|المواد المقدمة|المصادر المقدمة|البيانات المقدمة|خلاصة البحث|ملف البحث|في الملف\\b|ضمن الملف|هذا الملف)/giu;
const CAVEAT=/(لا (?:يمكن|تثبت|تكشف|تتيح|تسمح|توجد|تتوفر|تقدم|تحسم|يصح|ينبغي)|غير محسوم|يظل غير|لا تضمن|لا نعرف|لا تؤكد)/giu;
const DISCLAIMER=/ليست درجة تحريرية|ليس تقييماً تحريرياً|ليس درجة تحريرية/giu;
const words=v=>String(v||"").match(/[\\p{L}\\p{N}]+/gu)||[];
const norm=v=>String(v||"").toLocaleLowerCase("ar").normalize("NFKD").replace(/\\p{M}/gu,"").replace(/[أإآٱ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/[^\\p{L}\\p{N}\\s]/gu," ").replace(/\\s+/g," ").trim();
function shingles(v,n=4){const w=words(norm(v)),s=new Set();for(let i=0;i+n<=w.length;i++)s.add(w.slice(i,i+n).join(" "));return s;}
export function similarity(a,b){const A=shingles(a),B=shingles(b);if(!A.size||!B.size)return 0;let k=0;for(const x of A)if(B.has(x))k++;return k/Math.min(A.size,B.size);}
export function lintArticle(article,{maxCaveatsPer1000=6}={}){
 const issues=[],body=String(article?.body||""),all=[article?.headline,article?.summary,article?.verdict,body,...(article?.pros||[]),...(article?.cons||[])].join("\\n");
 const leaks=[...new Set(all.match(META_LEAK)||[])];if(leaks.length)issues.push("تسريب كواليس: "+leaks.join("، "));
 const count=(all.match(CAVEAT)||[]).length,per1000=Math.round(count/Math.max(1,words(body).length)*1000*10)/10;
 if(per1000>maxCaveatsPer1000)issues.push("كثافة عبارات التحفظ مرتفعة: "+per1000+" لكل 1000 كلمة");
 if((all.match(DISCLAIMER)||[]).length>2)issues.push("تكرار التنبيه بأن الدرجة ليست تحريرية");
 const ss=(body+"\\n"+String(article?.summary||"")+"\\n"+String(article?.verdict||"")).split(/(?<=[.!؟?؛])\\s+|\\n+/).map(norm).filter(x=>x.length>40),seen=new Set();let dup=0;
 for(const s of ss){if(seen.has(s))dup++;seen.add(s);}if(dup)issues.push("جمل مكررة حرفياً: "+dup);
 if(article?.summary&&article?.verdict&&similarity(article.summary,article.verdict)>.5)issues.push("summary وverdict متشابهان جداً");
 if(article?.hook&&article?.summary&&similarity(article.hook,article.summary)>.8)issues.push("hook يكرر summary");
 if(article?.sourceName&&!/imdb/i.test(article.sourceName)){
  // Attribute only when a rating term is directly attached to the IMDb mention.
  // A nearby historical/comparative mention must not be treated as the rating source.
  const ratingTerms=/(?:تقييم|متوسط|درجة|عدد\\s+الأصوات|rating|average|score|votes)/i;
  const imdbMentions=[...all.matchAll(/\\bIMDb\\b/gi)];
  const misattributed=imdbMentions.some(match=>{
   const start=Math.max(0,match.index-28),end=Math.min(all.length,match.index+match[0].length+28);
   return ratingTerms.test(all.slice(start,end));
  });
  if(misattributed)issues.push("نسبة تقييم إلى IMDb بينما مصدر التقييم "+article.sourceName);
 }
 const crew=(article?.crew||[]).map(norm);if(crew.length!==new Set(crew).size)issues.push("أسماء مكررة في crew");
 return {ok:!issues.length,issues,metrics:{words:words(body).length,caveatsPer1000:per1000,duplicateSentences:dup}};
}