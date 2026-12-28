import fs from "node:fs/promises";
const ROOT = "src/content/reviews";
const env = process.env;

const TRUSTED_REVIEW_DOMAINS = [
  "ign.com","gamespot.com","eurogamer.net","pcgamer.com","polygon.com",
  "gamesradar.com","rockpapershotgun.com","theguardian.com","variety.com",
  "hollywoodreporter.com","indiewire.com","empireonline.com","rogerebert.com",
  "avclub.com","slantmagazine.com","vulture.com","bbc.com","nytimes.com",
  "deadline.com","time.com","videogameschronicle.com","destructoid.com","kotaku.com","theverge.com","techradar.com","digitaltrends.com","screenrant.com","collider.com","nintendolife.com","pushsquare.com","videogamer.com","gamesindustry.biz","venturebeat.com","arstechnica.com","cbr.com","tvguide.com","slate.com","washingtonpost.com","latimes.com",
  "gamingbolt.com","wccftech.com","thegamer.com","gameinformer.com","gamepressure.com","dualshockers.com","videogames.si.com","rpgsite.net","hardcoregamer.com","noisypixel.net","adventuregamers.com","adweek.com","thefilmverdict.com","filmcomment.com","filmstage.com","screendaily.com","sightandsound.com","totalfilm.com","littlewhitelies.co.uk","filmfreakcentral.net","theplaylist.net","cinemablend.com","slashfilm.com","pastemagazine.com","mubi.com","asianmoviepulse.com","bollywoodhungama.com","rediff.com","filmibeat.com","hindustantimes.com","timesofindia.indiatimes.com","espinof.com","fotogramas.es","sensacine.com","lesinrocks.com","ecranlarge.com","premiere.fr","allocine.fr","filmstarts.de","moviepilot.de","kinozeit.de"
];
export function isTrustedReviewUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./,"");
    return TRUSTED_REVIEW_DOMAINS.some(domain => host === domain || host.endsWith("." + domain));
  } catch { return false; }
}
function isTrustedReviewArticleUrl(value) {
  try {
    const url = new URL(value);
    return isTrustedReviewUrl(url.href) && url.protocol === "https:" &&
      url.pathname.split("/").filter(Boolean).length >= 1;
  } catch { return false; }
}
function extractTrustedReviewUrl(html,baseUrl) {
  const source = String(html || "");
  const candidates = [];
  const add = value => {
    if (!value) return;
    let decoded = decodeHtml(value).replace(/\\u0026/g,"&").trim();
    try { decoded = decodeURIComponent(decoded); } catch {}
    try {
      const url = new URL(decoded,baseUrl);
      if (url.protocol === "https:" && isTrustedReviewUrl(url.href) && url.pathname.length > 1) candidates.push(url.href);
    } catch {}
  };
  for (const pattern of [
    /data-n-au=["']([^"']+)["']/gi,
    /data-url=["']([^"']+)["']/gi,
    /data-href=["']([^"']+)["']/gi,
    /<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"']+)["']/gi
  ]) for (const match of source.matchAll(pattern)) add(match[1]);

  // Attribute order varies between Google News response templates.
  for (const match of source.matchAll(/<(?:link|meta)[^>]*>/gi)) {
    const tag = match[0];
    const rel = tag.match(/rel=["']([^"']+)["']/i)?.[1] || "";
    const property = tag.match(/property=["']([^"']+)["']/i)?.[1] || "";
    const name = tag.match(/name=["']([^"']+)["']/i)?.[1] || "";
    const contentValue = tag.match(/content=["']([^"']+)["']/i)?.[1];
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (/canonical/i.test(rel) && href) add(href);
    if (/^og:url$/i.test(property) && contentValue) add(contentValue);
    if (/^(?:url|og:url)$/i.test(name) && contentValue) add(contentValue);
  }
  if (candidates.length) return candidates[0];

  // Some aggregator responses embed publisher destinations in escaped JSON.
  const normalized = source.replaceAll("\\/","/").replace(/\\u0026/gi,"&").replace(/&amp;/gi,"&");
  for (const match of normalized.matchAll(/https:\/\/[^"'<> ]+/gi)) {
    add(match[0]);
    if (candidates.length) return candidates[0];
  }
  for (const match of normalized.matchAll(/href=["']([^"']+)["']/gi)) {
    add(match[1]);
    if (candidates.length) return candidates[0];
  }
  return "";
}
async function resolveGoogleNewsDestination(html,articleUrl) {
  let articleId = "";
  try {
    const url = new URL(articleUrl);
    const match = url.pathname.match(/\/(?:rss\/)?articles\/([^/]+)/);
    articleId = match?.[1] || "";
  } catch {}
  if (!articleId) return "";
  const source = String(html || "");
  const signature = source.match(/data-n-a-sg=["']([^"']+)["']/i)?.[1];
  const timestamp = Number(source.match(/data-n-a-ts=["'](\d+)["']/i)?.[1]);
  if (!signature || !Number.isFinite(timestamp) || timestamp <= 0) return "";
  const inner = JSON.stringify([
    "garturlreq",
    [["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],
    articleId,timestamp,signature
  ]);
  const outer = JSON.stringify([[["Fbv4je",inner]]]);
  const body = "f.req="+encodeURIComponent(outer);
  const response = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute",{
    method:"POST",
    headers:{
      "content-type":"application/x-www-form-urlencoded;charset=UTF-8",
      "origin":"https://news.google.com",
      "referer":"https://news.google.com/",
      "x-same-domain":"1",
      "user-agent":"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    },
    body,
    signal:AbortSignal.timeout(12000)
  });
  if (!response.ok) return "";
  const raw = await response.text();
  const payloadText = raw.split(/\r?\n\r?\n/).slice(1).join("\n").trim();
  if (!payloadText) return "";
  try {
    const frames = JSON.parse(payloadText);
    const frame = frames.find(item=>Array.isArray(item)&&item[0]==="wrb.fr"&&item[1]==="Fbv4je");
    if (!frame?.[2]) return "";
    const decoded = JSON.parse(frame[2]);
    const destination = decoded?.[1];
    return typeof destination==="string" && isTrustedReviewUrl(destination) ? destination : "";
  } catch { return ""; }
}
function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'")
    .replace(/&lt;/gi,"<").replace(/&gt;/gi,">")
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));
}
function xmlValue(block, tag) {
  const match = block.match(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i"));
  return match ? decodeHtml(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/<[^>]+>/g," ").trim()) : "";
}
function rssReviewItems(xml,provider="") {
  return [...String(xml || "").matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map(([_,block]) => {
    const source = block.match(/<source\b[^>]*url=["']([^"']+)["'][^>]*>([\s\S]*?)<\/source>/i);
    return {
      title:xmlValue(block,"title"),
      link:xmlValue(block,"link"),
      description:xmlValue(block,"description"),
      publishedAt:xmlValue(block,"pubDate"),
      publisher:source ? decodeHtml(source[2].replace(/<[^>]+>/g," ").trim()) : xmlValue(block,"news:source"),
      publisherUrl:source?.[1] || xmlValue(block,"news:sourceurl"),
      discoveryProvider:provider
    };
  }).filter(item=>item.title && item.link);
}
export function extractAmpHtmlUrl(html,baseUrl) {
  let base;
  try { base=new URL(baseUrl); } catch { return null; }
  for(const match of String(html||"").matchAll(/<link\b[^>]*>/gi)) {
    const tag=match[0];
    const rel=tag.match(/\brel=[\"']([^\"']+)[\"']/i)?.[1]||"";
    const href=tag.match(/\bhref=[\"']([^\"']+)[\"']/i)?.[1]||"";
    if(!rel.toLowerCase().split(/\s+/).includes("amphtml")||!href)continue;
    try {
      const target=new URL(decodeHtml(href),base);
      if(target.protocol==="https:"&&target.hostname.toLowerCase()===base.hostname.toLowerCase())return target.href;
    } catch {}
  }
  return null;
}

export function articleStructuredText(html,{allowMeta=false} = {}) {
  const values = [];
  const visit = value => {
    if (!value) return;
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== "object") return;
    if (typeof value.articleBody === "string" && value.articleBody.length > 100) values.push(value.articleBody);
    for (const child of Object.values(value)) if (child && typeof child === "object") visit(child);
  };
  for (const match of String(html || "").matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(match[1].trim())); } catch {}
  }
  const articleBody = values.sort((a,b)=>b.length-a.length)[0];
  if (articleBody) return clean(decodeHtml(articleBody)).slice(0,10000);

  const sourceHtml = String(html || "").replace(/<(script|style|nav|footer|header|aside|form)[^>]*>[\s\S]*?<\/\1>/gi," ");
  const scoped = sourceHtml.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1]
    || sourceHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]
    || sourceHtml;
  const paragraphs = [...scoped.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(match=>clean(decodeHtml(match[1].replace(/<[^>]+>/g," "))))
    .filter(value=>value.length>70 && !/cookie preferences|subscribe to our newsletter|sign up for|advertisement|all rights reserved/i.test(value));
  const uniqueParagraphs = [...new Set(paragraphs)];
  const meta = allowMeta ? (String(html || "").match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i)?.[1] || "") : "";
  return clean([meta,...uniqueParagraphs.slice(0,24)].join(" ")).slice(0,10000);
}

export function selectArticleExtract(primaryHtml,ampHtml="") {
  const primary=articleStructuredText(primaryHtml);
  if(primary.length>=500||!ampHtml)return {extract:primary,usedAmp:false};
  const amp=articleStructuredText(ampHtml);
  return amp.length>primary.length ? {extract:amp,usedAmp:amp.length>=500} : {extract:primary,usedAmp:false};
}
async function fetchOfficialSource(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:") return null;
  try {
    const response = await fetch(url.href,{redirect:"follow",headers:{"user-agent":"Mozilla/5.0 (compatible; VibeCriticPublisher/3.0)","accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(12000)});
    if (!response.ok || !response.url || new URL(response.url).protocol !== "https:") return null;
    const html = await response.text();
    const extract = articleStructuredText(html,{allowMeta:true});
    if (extract.length < 120) return null;
    return {name:"Official website — "+new URL(response.url).hostname,url:response.url,extract,kind:"official"};
  } catch { return null; }
}
export function hasIndependentReviewEvidence(sources, minimum = 2) {
  const domains = new Set();
  for (const source of sources || []) {
    if (source?.kind !== "independent-review" || String(source.extract || "").length < 500) continue;
    try {
      const url = new URL(source.url);
      if (isTrustedReviewUrl(url.href)) domains.add(url.hostname.toLowerCase().replace(/^www\./,""));
    } catch {}
  }
  return domains.size >= minimum;
}
export function determineReviewReadiness({preview=false,releaseDate="",today=new Date().toISOString().slice(0,10),votes=0,rating=0,editorialReviews=[]}={}) {
  const isPreview=preview===true && String(releaseDate)>String(today);
  const hasCriticalEvidence=hasIndependentReviewEvidence(editorialReviews,2);
  const hasAudienceEvidence=Number(votes)>=100 && Number(rating)>0;
  const reviewReadiness=isPreview ? "preview" : hasCriticalEvidence ? "review" : hasAudienceEvidence ? "audience" : "limited";
  return {isPreview,hasCriticalEvidence,hasAudienceEvidence,reviewReadiness};
}

export function buildReviewSearchFeeds(title,type) {
  const label = type === "game" ? "video game" : type === "series" ? "TV series" : "film";
  const localized = [
    {code:"es-ES",gl:"ES",ceid:"ES:es",query:'"'+title+'" crítica reseña'},
    {code:"fr-FR",gl:"FR",ceid:"FR:fr",query:'"'+title+'" critique test'},
    {code:"de-DE",gl:"DE",ceid:"DE:de",query:'"'+title+'" Kritik Rezension'},
    {code:"ar",gl:"EG",ceid:"EG:ar",query:'"'+title+'" مراجعة نقدية'},
    {code:"hi",gl:"IN",ceid:"IN:hi",query:'"'+title+'" फिल्म समीक्षा'}
  ];
  const variants = [
    '"'+title+'" '+label+' review',
    '"'+title+'" '+label+' critic review',
    '"'+title+'" '+label+' reviews analysis'
  ];
  const trustedSites = type === "game"
    ? ["ign.com","gamespot.com","eurogamer.net","pcgamer.com","polygon.com","gamesradar.com","rockpapershotgun.com","videogameschronicle.com","destructoid.com","nintendolife.com","pushsquare.com","gamingbolt.com","wccftech.com","thegamer.com","gameinformer.com","gamepressure.com","dualshockers.com","rpgsite.net","hardcoregamer.com","noisypixel.net","adventuregamers.com"]
    : ["variety.com","hollywoodreporter.com","indiewire.com","empireonline.com","rogerebert.com","theguardian.com","avclub.com","slantmagazine.com","vulture.com","bbc.com","deadline.com","collider.com","screendaily.com","filmcomment.com","filmstage.com","sightandsound.com","totalfilm.com","littlewhitelies.co.uk","theplaylist.net","slashfilm.com","cinemablend.com","asianmoviepulse.com","bollywoodhungama.com","rediff.com","filmibeat.com","espinof.com","fotogramas.es","sensacine.com","lesinrocks.com","ecranlarge.com","premiere.fr","filmstarts.de","moviepilot.de"];
  const targeted = trustedSites.map(domain => ({
    provider:"Google News — "+domain,
    query:'"'+title+'" site:'+domain+' review',
    url:"https://news.google.com/rss/search?q="+encodeURIComponent('"'+title+'" site:'+domain+' review')+"&hl=en-US&gl=US&ceid=US:en"
  }));
  return [
    ...variants.map(query=>({provider:"Google News",query,url:"https://news.google.com/rss/search?q="+encodeURIComponent(query)+"&hl=en-US&gl=US&ceid=US:en"})),
    ...variants.slice(0,2).map(query=>({provider:"Bing News",query,url:"https://www.bing.com/news/search?q="+encodeURIComponent(query)+"&format=rss&setlang=en-us"})),
    ...localized.map(item=>({provider:"Google News — "+item.code,query:item.query,url:"https://news.google.com/rss/search?q="+encodeURIComponent(item.query)+"&hl="+item.code+"&gl="+item.gl+"&ceid="+item.ceid})),
    ...targeted
  ];
}

export function matchesReviewIdentity(item,title,type,releaseDate = "") {
  const itemText = String(item?.title || "") + " " + String(item?.description || "");
  const titleTokens = [...new Set(normalizeWords(title))];
  const words = normalizeWords(itemText);
  const overlap = titleTokens.filter(token=>words.includes(token)).length;
  const normalizedItem = normalizeWorkTitle(itemText);
  const normalizedTitle = normalizeWorkTitle(title);
  const exactTitleMatch = Boolean(normalizedTitle) && normalizedItem.includes(normalizedTitle);
  // A one-word catalog title is highly ambiguous when it appears inside a
  // longer franchise/work title (e.g. "Banana" inside "Super Monkey Ball
  // Banana Rumble"). For these titles, accept only reviews whose headline
  // begins with the catalog title; description-only substring matches are
  // not sufficient evidence of work identity.
  const singleWordTitleMatchesHeadline = titleTokens.length > 2 ||
    matchesShortTitleHeadline(item?.title || "",title,{kind:"review",releaseDate});
  const releaseYear = String(releaseDate || "").slice(0,4);
  const titleHasReleaseYear = Boolean(releaseYear) &&
    new RegExp("(^|[^0-9])" + releaseYear + "([^0-9]|$)").test(itemText);
  const publishedYear = String(item?.publishedAt || "").match(/(?:^|\D)(20\d{2})(?:\D|$)/)?.[1] || "";
  const publishedYearIsCompatible = Boolean(releaseYear && publishedYear) &&
    Math.abs(Number(publishedYear) - Number(releaseYear)) <= 1;
  // Short/franchise-like titles are ambiguous (e.g. Snow White). Require either
  // the release year in the review headline/snippet or a publication date close
  // to the catalog release year; never accept decade-old reviews by title alone.
  const shortTitleHasYear = titleTokens.length > 2 || !releaseYear ||
    titleHasReleaseYear || publishedYearIsCompatible;
  const mediumMismatch = type === "movie"
    ? /\b(tv series|television series|episode|season [0-9]|the walking dead)\b/i.test(itemText)
    : type === "series"
      ? /\b(video game|game review|gameplay|playstation|xbox|nintendo switch)\b/i.test(itemText)
      : /\b(film review|movie review|tv series|television series|episode review)\b/i.test(itemText);
  const reviewSignal = /review|reviews|critic|critique|verdict|worth (?:playing|watching)|reseña|resena|crítica|critica|kritik|rezension|مراجعة|نقدية|समीक्षा|recensione|recensione|評論|レビュー|影评|影評/i.test(itemText);
  return reviewSignal && overlap >= Math.min(2,titleTokens.length) && exactTitleMatch &&
    singleWordTitleMatchesHeadline && shortTitleHasYear && !mediumMismatch;
}

async function collectIndependentReviews(title,type,releaseDate = "") {
  const feeds = buildReviewSearchFeeds(title,type);
  const feedResults = await Promise.all(feeds.map(async feed=>{
    try {
      const response = await fetch(feed.url,{headers:{"user-agent":"VibeCriticPublisher/3.0","accept":"application/rss+xml, application/xml, text/xml"},signal:AbortSignal.timeout(12000)});
      if (!response.ok) return [];
      return rssReviewItems(await response.text(),feed.provider);
    } catch { return []; }
  }));
  const titleTokens = [...new Set(normalizeWords(title))];
  if (!titleTokens.length) return {sources:[],feedsSearched:feeds.length,feedItems:feedResults.reduce((sum,items)=>sum+items.length,0),candidatesFound:0,articlesFetched:0};
  const aggregatorHost = host => ["news.google.com","www.bing.com","bing.com"].includes(host);
  // Merge duplicate RSS links without losing a trusted publisher URL discovered
  // by a targeted site feed. General feeds often list the same story first but
  // omit the publisher URL, which can otherwise starve targeted results.
  const mergedItems = new Map();
  for (const item of feedResults.flat()) {
    const existing = mergedItems.get(item.link);
    if (!existing) {
      mergedItems.set(item.link,item);
      continue;
    }
    if (!isTrustedReviewArticleUrl(existing.publisherUrl) && isTrustedReviewArticleUrl(item.publisherUrl)) {
      mergedItems.set(item.link,{...existing,...item});
    }
  }
  const candidates = [...mergedItems.values()].filter(item=>{
    const publisherTrusted = isTrustedReviewUrl(item.publisherUrl);
    let linkHost = "";
    try { linkHost = new URL(item.link).hostname.toLowerCase(); } catch {}
    return matchesReviewIdentity(item,title,type,releaseDate) &&
      (publisherTrusted || isTrustedReviewUrl(item.link) || aggregatorHost(linkHost));
  }).sort((a,b)=>{
    const priority = item => (isTrustedReviewArticleUrl(item.publisherUrl) ? 4 : 0)
      + (String(item.discoveryProvider || "").startsWith("Google News — ") ? 2 : 0)
      + (isTrustedReviewUrl(item.link) ? 1 : 0);
    return priority(b)-priority(a);
  }).slice(0,48);

  const fetched = [];
  const fetchDiagnostics = {attempted:0,httpErrors:0,untrustedFinalUrl:0,shortOrEmptyArticle:0,fetchExceptions:0,aggregatorResolved:0,resolutionFailed:0,ampFallbackAttempted:0,ampFallbackSucceeded:0,finalHosts:[]};
  for (let index=0; index<candidates.length; index+=8) {
    const batch = await Promise.all(candidates.slice(index,index+8).map(async item=>{
      fetchDiagnostics.attempted++;
      try {
        // RSS feeds often expose the original publisher URL separately from
        // the Google/Bing aggregator link. Prefer that trusted URL directly.
        const directPublisherUrl = isTrustedReviewArticleUrl(item.publisherUrl) ? item.publisherUrl : "";
        const initialUrl = directPublisherUrl || (isTrustedReviewUrl(item.link) ? item.link : item.link);
        let response = await fetch(initialUrl,{redirect:"follow",headers:{"user-agent":"Mozilla/5.0 (compatible; VibeCriticPublisher/3.0)","accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(15000)});
        if (!response.ok && directPublisherUrl && initialUrl !== item.link) {
          fetchDiagnostics.httpErrors++;
          response = await fetch(item.link,{redirect:"follow",headers:{"user-agent":"Mozilla/5.0 (compatible; VibeCriticPublisher/3.0)","accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(15000)});
        }
        if (!response.ok) { fetchDiagnostics.httpErrors++; return null; }
        let finalUrl = response.url || initialUrl;
        if (!isTrustedReviewUrl(finalUrl)) {
          let host = "";
          try { host = new URL(finalUrl).hostname.toLowerCase(); } catch {}
          if (["news.google.com","www.bing.com","bing.com"].includes(host)) {
            const aggregatorHtml = await response.text();
            const publisherUrl = extractTrustedReviewUrl(aggregatorHtml,finalUrl)
              || await resolveGoogleNewsDestination(aggregatorHtml,finalUrl);
            if (!publisherUrl) { fetchDiagnostics.resolutionFailed++; return null; }
            response = await fetch(publisherUrl,{redirect:"follow",headers:{"user-agent":"Mozilla/5.0 (compatible; VibeCriticPublisher/3.0)","accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(15000)});
            if (!response.ok) { fetchDiagnostics.httpErrors++; return null; }
            finalUrl = response.url || publisherUrl;
            fetchDiagnostics.aggregatorResolved++;
          }
        }
        if (!isTrustedReviewUrl(finalUrl)) { fetchDiagnostics.untrustedFinalUrl++; return null; }
        const finalHost = new URL(finalUrl).hostname.toLowerCase().replace(/^www\./,"");
        if (fetchDiagnostics.finalHosts.length < 12 && !fetchDiagnostics.finalHosts.includes(finalHost)) fetchDiagnostics.finalHosts.push(finalHost);
        const html = await response.text();
        let extract = articleStructuredText(html);
        if(extract.length<500) {
          const ampUrl=extractAmpHtmlUrl(html,finalUrl);
          if(ampUrl && isTrustedReviewUrl(ampUrl)) {
            fetchDiagnostics.ampFallbackAttempted++;
            try {
              const ampResponse=await fetch(ampUrl,{redirect:"follow",headers:{"user-agent":"Mozilla/5.0 (compatible; VibeCriticPublisher/3.0)","accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(12000)});
              const ampFinalUrl=ampResponse.url||ampUrl;
              if(ampResponse.ok && isTrustedReviewUrl(ampFinalUrl) && new URL(ampFinalUrl).hostname.toLowerCase().replace(/^www\\./,"")===finalHost) {
                const selected=selectArticleExtract(html,await ampResponse.text());
                extract=selected.extract;
                if(selected.usedAmp)fetchDiagnostics.ampFallbackSucceeded++;
              } else if(ampResponse.ok)fetchDiagnostics.untrustedFinalUrl++;
              else fetchDiagnostics.httpErrors++;
            } catch { fetchDiagnostics.fetchExceptions++; }
          }
        }
        if (extract.length < 500) { fetchDiagnostics.shortOrEmptyArticle++; return null; }
        return {name:item.publisher || finalHost,title:item.title,url:finalUrl,extract,publishedAt:item.publishedAt,discoveryProvider:item.discoveryProvider,kind:"independent-review"};
      } catch (error) {
        fetchDiagnostics.fetchExceptions++;
        return null;
      }
    }));
    fetched.push(...batch.filter(Boolean));
  }
  const unique = new Map();
  for (const source of fetched) {
    const host = new URL(source.url).hostname.toLowerCase().replace(/^www\./,"");
    if (!unique.has(host)) unique.set(host,source);
  }
  return {sources:[...unique.values()].slice(0,8),feedsSearched:feeds.length,feedItems:feedResults.reduce((sum,items)=>sum+items.length,0),candidatesFound:candidates.length,articlesFetched:fetched.length,fetchDiagnostics};
}

const clean = value => String(value ?? "").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
async function get(url) {
  const response = await fetch(url, { headers: { "user-agent":"VibeCriticPublisher/3.0", accept:"application/json" }, signal:AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Source HTTP " + response.status + " (" + new URL(url).hostname + ")");
  return response.json();
}
const tmdb = (endpoint, params={}) => {
  const url = new URL("https://api.themoviedb.org/3/" + endpoint);
  url.searchParams.set("api_key", env.TMDB_API_KEY);
  url.searchParams.set("language","en-US");
  for (const [key,value] of Object.entries(params)) if (value != null) url.searchParams.set(key,String(value));
  return url.toString();
};
const normalizeWorkTitle = value => String(value || "")
  .toLocaleLowerCase("ar")
  .normalize("NFKD")
  .replace(/\p{M}/gu, "")
  .replace(/[أإآٱ]/g, "ا")
  .replace(/ة/g, "ه")
  .replace(/ى/g, "ي")
  .replace(/[^\p{L}\p{N}]+/gu, "")
  .trim();
export function publishedIdentityKeys(type, sourceId, title, releaseDate = "", aliases = []) {
  const keys = [];
  for (const value of [sourceId, ...(Array.isArray(aliases) ? aliases : [aliases])]) {
    const id = String(value || "").trim();
    if (!id) continue;
    keys.push(id);
    const typed = id.match(/^(game|movie|series):(.+)$/);
    if (typed) keys.push(typed[1] + ":" + typed[2]);
    else if (/^\d+$/.test(id) && ["game","movie","series"].includes(type)) keys.push(type + ":" + id);
  }
  const normalizedTitle = normalizeWorkTitle(title);
  if (normalizedTitle) {
    keys.push("title:" + normalizedTitle);
    if (type && releaseDate) keys.push("work:" + type + ":" + normalizedTitle + ":" + String(releaseDate).trim());
  }
  return [...new Set(keys)];
}

// Exact catalog IDs and exact normalized titles are authoritative. For long
// titles only, allow a title-prefix match to catch manually titled pages that
// append an editorial hook (e.g. "Blade Runner 2099: ...") without conflating
// short franchise names or separately named seasons/sequels.
export function hasPublishedIdentity(candidate, published) {
  // Catalog adapters are not consistent: RAWG/TMDB may expose "name" or "title",
  // and some sources call the release date "releaseDate". Normalize both shapes.
  const candidateTitle = candidate?.name || candidate?.title || candidate?.originalTitle || "";
  const candidateDate = candidate?.date || candidate?.releaseDate || "";
  const candidateKeys = publishedIdentityKeys(candidate?.type,candidate?.id,candidateTitle,candidateDate,candidate?.aliases || []);
  if (candidateKeys.some(key=>published.has(key))) return true;
  const title = normalizeWorkTitle(candidateTitle);
  if (title.length < 14) return false;
  for (const key of published) {
    if (!key.startsWith("title:")) continue;
    const existing = key.slice(6);
    if (existing.length >= 14 && (existing.startsWith(title) || title.startsWith(existing))) return true;
  }
  return false;
}
export function readFrontmatterField(content, name) {
  const line = String(content || "").split(/\r?\n/).find(item => item.startsWith(name + ":"));
  if (!line) return "";
  const raw = line.slice(name.length + 1).trim();
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  return raw;
}
async function publishedKeys(excludeFile = "") {
  const keys = new Set();
  const excludedName = String(excludeFile || "").split("/").pop();
  for (const file of await fs.readdir(ROOT).catch(()=>[])) {
    if (!file.endsWith(".md") || (excludedName && file === excludedName)) continue;
    const content = await fs.readFile(ROOT + "/" + file,"utf8");
    const field = name => readFrontmatterField(content,name);
    const type = field("type").toLowerCase();
    const title = field("originalTitle") || field("title");
    const aliases = [field("rawgSourceId"),field("tmdbSourceId"),field("tmdbId")].filter(Boolean);
    for (const key of publishedIdentityKeys(type,field("sourceId"),title,field("releaseDate"),aliases)) keys.add(key);
  }
  return keys;
}
export async function isPublishedCandidate(candidate, { excludeFile = "" } = {}) {
  const used = await publishedKeys(excludeFile);
  return hasPublishedIdentity(candidate,used);
}
export function isWikipediaWorkIdentity(type,summary) {
  const text=String(summary||"").toLowerCase();
  if(type==="game")return /\b(video game|computer game|mobile game|game developed|game published|action-adventure game|role-playing game)\b/i.test(text);
  if(type==="movie")return /\b(film|movie|feature film|short film|cinema)\b/i.test(text);
  if(type==="series")return /\b(television series|tv series|web series|animated series|anime series|miniseries)\b/i.test(text);
  return false;
}
async function wikiEvidence(title,type) {
  const search = await get("https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srsearch=" + encodeURIComponent(title) + "&srlimit=5");
  const normalize = value => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"");
  const target = normalize(title);
  const hit = (search.query?.search || []).find(x => normalize(x.title) === target);
  if (!hit) return null;
  const page = await get("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(hit.title.replace(/ /g,"_")));
  if (normalize(page.title) !== target) return null;
  if (!isWikipediaWorkIdentity(type,[page.description,page.extract].filter(Boolean).join(" "))) return null;
  let extract = clean(page.extract);
  try {
    const full = await get("https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=6000&format=json&redirects=1&titles=" + encodeURIComponent(hit.title));
    const pages = Object.values(full.query?.pages || {});
    const fullExtract = clean(pages[0]?.extract);
    if (fullExtract.length > extract.length) extract = fullExtract;
  } catch { /* Keep the verified summary extract when the full article endpoint is unavailable. */ }
  if (extract.length < 100) return null;
  let receptionExtract = "";
  try {
    const sections = await get("https://en.wikipedia.org/w/api.php?action=parse&prop=sections&format=json&page=" + encodeURIComponent(hit.title));
    const reception = (sections.parse?.sections || []).find(section => /^(reception|critical reception|reviews)$/i.test(clean(section.line)));
    if (reception) {
      const sectionData = await get("https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&page=" + encodeURIComponent(hit.title) + "&section=" + encodeURIComponent(reception.index));
      receptionExtract = clean(sectionData.parse?.wikitext?.["*"] || sectionData.parse?.wikitext || "");
    }
  } catch { /* Reception is supplemental; retain the verified article summary if unavailable. */ }
  return { name:"Wikipedia", url:page.content_urls?.desktop?.page || "https://en.wikipedia.org/wiki/" + encodeURIComponent(hit.title.replace(/ /g,"_")), extract, receptionExtract };
}
async function publishedTypeCounts() {
  const counts = { game:0, movie:0, series:0 };
  for (const file of await fs.readdir(ROOT).catch(()=>[])) {
    if (!file.endsWith(".md")) continue;
    const text = await fs.readFile(ROOT + "/" + file,"utf8");
    const type = text.match(/^type:\s*(game|movie|series)\s*$/m)?.[1];
    if (type) counts[type]++;
  }
  return counts;
}
function normalizeWords(value) {
  return clean(value).toLowerCase().normalize("NFKD").replace(/\p{M}/gu,"").split(/[^\p{L}\p{N}]+/u).filter(word=>word.length>1);
}

// A one-word work title is not a safe substring key: "Banana Rumble" is not
// the same work as "Banana". For short titles, require the headline to move
// directly from the exact title into a review/trailer descriptor (optionally
// after a year or a harmless article). This guards RSS and YouTube matches.
export function matchesShortTitleHeadline(headline,title,{kind="review",releaseDate=""}={}) {
  const titleTokens=[...new Set(normalizeWords(title))];
  // Short titles (one or two words) are especially prone to franchise and
  // remake collisions. Require the headline to start with the complete
  // catalog title and then move directly into a year/format/review descriptor.
  if(titleTokens.length>2)return true;
  let words=normalizeWords(headline);
  if(!["a","an","the"].includes(titleTokens[0]) && ["a","an","the"].includes(words[0]))words=words.slice(1);
  if(titleTokens.some((token,index)=>words[index]!==token))return false;
  let tail=words.slice(titleTokens.length);
  const releaseYear=String(releaseDate||"").slice(0,4);
  if(/^20\d{2}$/.test(tail[0]||"")) {
    if(releaseYear && tail[0]!==releaseYear)return false;
    tail=tail.slice(1);
  }
  while(["a","an","the"].includes(tail[0]))tail=tail.slice(1);
  if(!tail.length)return true;
  const reviewDescriptors=new Set(["review","reviews","critique","critic","critics","analysis","verdict","impressions","test","reseña","resena","crítica","critica","kritik","rezension","مراجعة","نقدية","समीक्षा","recensione","評論","レビュー","影评","影評"].flatMap(value=>normalizeWords(value)));
  const trailerDescriptors=new Set(["official","trailer","teaser"].flatMap(value=>normalizeWords(value)));
  if(kind==="trailer")return trailerDescriptors.has(tail[0]) && tail.slice(0,2).every(word=>trailerDescriptors.has(word));
  return reviewDescriptors.has(tail[0]) || (["game","film","movie","tv","series","video"].includes(tail[0]) && reviewDescriptors.has(tail[1]));
}
async function findOfficialYoutubeTrailer(title,type) {
  const key = String(env.YOUTUBE_API_KEY || "").trim();
  if (!key) throw new Error("YOUTUBE_API_KEY is not configured; refusing to publish a final review without a verified video");
  const kind = type === "game" ? "game official trailer" : type === "series" ? "official TV series trailer" : "official movie trailer";
  const query = title + " " + kind;
  const params = new URLSearchParams({
    part:"snippet", q:query, type:"video", maxResults:"20", order:"relevance",
    videoEmbeddable:"true", videoSyndicated:"true", regionCode:"US", relevanceLanguage:"en", key
  });
  const search = await get("https://www.googleapis.com/youtube/v3/search?" + params);
  const candidates = (search.items || []).filter(item=>item.id?.videoId && item.snippet?.title);
  if (!candidates.length) throw new Error("No verified official YouTube trailer found for " + title);
  const ids = candidates.map(item=>item.id.videoId).join(",");
  const details = await get("https://www.googleapis.com/youtube/v3/videos?" + new URLSearchParams({part:"snippet,status",id:ids,key}));
  const byId = new Map((details.items || []).map(item=>[item.id,item]));
  const trustedChannel = /official|pictures|studios|films|hbo|netflix|prime video|disney|warner|paramount|sony|universal|20th century|lionsgate|bandai|capcom|nintendo|playstation|xbox|ubisoft|electronic arts|ea games|rockstar|bethesda|square enix|konami|sega|riot games|blizzard|activision|cd projekt|fromsoftware/i;
  const tokens = [...new Set(normalizeWords(title))];
  const ranked = candidates.map(candidate=>{
    const video = byId.get(candidate.id.videoId);
    if (!video || video.status?.privacyStatus !== "public" || video.status?.embeddable !== true) return null;
    const videoTitle = video.snippet?.title || candidate.snippet.title || "";
    const channel = video.snippet?.channelTitle || candidate.snippet.channelTitle || "";
    if (/fan.?made|concept trailer|reaction|review|parody|trailer breakdown|gameplay walkthrough|compilation|edit/i.test(videoTitle)) return null;
    if (!/\b(trailer|teaser)\b/i.test(videoTitle)) return null;
    if (!/\bofficial\b/i.test(videoTitle + " " + channel) && !trustedChannel.test(channel)) return null;
    const words = normalizeWords(videoTitle);
    const overlap = tokens.filter(token=>words.includes(token)).length;
    if (!overlap || overlap < Math.min(2,tokens.length)) return null;
    if (tokens.length<=2 && !matchesShortTitleHeadline(videoTitle,title,{kind:"trailer",releaseDate:candidate.releaseDate||candidate.date||""})) return null;
    return {
      id:candidate.id.videoId,
      title:videoTitle,
      channel,
      publishedAt:video.snippet?.publishedAt || "",
      score:overlap + (trustedChannel.test(channel)?3:0) + (/\bofficial\b/i.test(videoTitle + " " + channel)?2:0) + (/\btrailer\b/i.test(videoTitle)?1:0)
    };
  }).filter(Boolean).sort((a,b)=>b.score-a.score || String(b.publishedAt).localeCompare(String(a.publishedAt)));
  if (!ranked.length) throw new Error("No verified official YouTube trailer found for " + title);
  return ranked[0];
}
export function isEligibleReleaseDate(date, today = new Date().toISOString().slice(0,10), preview = false) {
  const value = String(date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00Z");
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0,10) !== value) return false;
  if (Number(value.slice(0,4)) < 2024) return false;
  return value <= today || preview === true;
}
export function selectEligibleCandidate(candidates, { used = new Set(), jobs = {}, counts = { game:0, movie:0, series:0 }, today = new Date().toISOString().slice(0,10) } = {}) {
  const unique = new Map();
  for (const candidate of candidates || []) {
    if (!candidate?.id || !candidate?.name) continue;
    const key = candidate.type + ":" + candidate.id;
    const previous = unique.get(key);
    if (!previous || Number(candidate.popularity || 0) > Number(previous.popularity || 0)) unique.set(key,candidate);
  }
  const eligible = [...unique.values()].filter(x =>
    ["game","movie","series"].includes(x.type) &&
    isEligibleReleaseDate(x.date,today,x.preview) &&
    !hasPublishedIdentity(x,used) &&
    !jobs[x.type + ":" + x.id]
  );
  // Strongly prioritize the newest releases: 2026, then 2025, then 2024.
  // Within each year, the actual release date outranks category balancing so
  // a more recent work is not skipped just because another category has fewer
  // published articles. Upcoming previews never displace released works.
  const releaseTier = candidate => {
    if (candidate.preview || String(candidate.date || "") > today) return 0;
    const year = Number(String(candidate.date || "").slice(0,4));
    if (year >= 2026) return 3;
    if (year >= 2025) return 2;
    return 1; // 2024 remains a supported fallback year.
  };
  eligible.sort((a,b) =>
    releaseTier(b) - releaseTier(a) ||
    String(b.date || "").localeCompare(String(a.date || "")) ||
    (counts[a.type] ?? 0) - (counts[b.type] ?? 0) ||
    Number(b.popularity || 0) - Number(a.popularity || 0)
  );
  return eligible[0] || null;
}
export async function discoverCandidate(state) {
  const [used,counts] = await Promise.all([publishedKeys(),publishedTypeCounts()]);
  const candidates = [];
  const now = new Date().toISOString().slice(0,10);
  const previewLimit = new Date(Date.now()+120*86400000).toISOString().slice(0,10);
  const addCatalogItems = (items,type) => {
    for (const x of items || []) {
      const date = type === "movie" ? x.release_date || "" : x.first_air_date || "";
      candidates.push({
        type,
        id:String(x.id),
        name:type === "movie" ? x.title : x.name,
        date,
        preview:Boolean(date && date > now && date <= previewLimit),
        popularity:Number(x.popularity)||0,
        source:"TMDB"
      });
    }
  };
  if (env.TMDB_API_KEY) {
    // Keep trending/popular for timely discovery, then scan several release-date pages so
    // already-published or rejected trending titles cannot exhaust the candidate pool.
    const tmdbRequests = [
      get(tmdb("trending/movie/week")).catch(()=>({results:[]})),
      get(tmdb("trending/tv/week")).catch(()=>({results:[]})),
      get(tmdb("movie/popular",{page:1})).catch(()=>({results:[]})),
      get(tmdb("tv/popular",{page:1})).catch(()=>({results:[]}))
    ];
    for (const page of [1,2,3,4,5,6,7,8]) {
      tmdbRequests.push(
        get(tmdb("discover/movie",{page,sort_by:"popularity.desc",include_adult:false,"primary_release_date.gte":"2024-01-01","primary_release_date.lte":previewLimit})).catch(()=>({results:[]})),
        get(tmdb("discover/tv",{page,sort_by:"popularity.desc","first_air_date.gte":"2024-01-01","first_air_date.lte":previewLimit})).catch(()=>({results:[]}))
      );
    }
    const [trendingMovies,trendingSeries,popularMovies,popularSeries,...releasePages] = await Promise.all(tmdbRequests);
    addCatalogItems(trendingMovies.results,"movie");
    addCatalogItems(popularMovies.results,"movie");
    addCatalogItems(trendingSeries.results,"series");
    addCatalogItems(popularSeries.results,"series");
    for (let index=0; index<releasePages.length; index++) {
      addCatalogItems(releasePages[index].results,index % 2 === 0 ? "movie" : "series");
    }
  }
  if (env.RAWG_API_KEY) {
    // RAWG's added ordering alone can be dominated by older releases. Bound results to
    // eligible release years and inspect multiple pages for a broader, fresher game pool.
    const gamePages = await Promise.all([1,2,3,4,5].map(page =>
      get("https://api.rawg.io/api/games?"+new URLSearchParams({
        key:env.RAWG_API_KEY,
        ordering:"-added",
        page_size:"40",
        page:String(page),
        dates:"2024-01-01,"+now
      })).catch(()=>({results:[]} ))
    ));
    for (const data of gamePages) {
      for (const x of data.results || []) candidates.push({
        type:"game", id:String(x.id), name:x.name, date:x.released || "",
        popularity:Number(x.added)||0, source:"RAWG"
      });
    }
  }
  return selectEligibleCandidate(candidates,{used,jobs:state.jobs||{},counts,today:now});
}
export async function fetchOmdbSupplement(imdbId, apiKey, fetcher = fetch) {
  if (!String(imdbId || "").trim() || !String(apiKey || "").trim()) return null;
  try {
    const url = "https://www.omdbapi.com/?i=" + encodeURIComponent(imdbId) + "&apikey=" + encodeURIComponent(apiKey);
    const response = await fetcher(url, {
      headers: { "user-agent":"VibeCriticPublisher/3.0", accept:"application/json" },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) return null;
    const omdb = await response.json();
    if (omdb?.Response === "False") return null;
    const externalRatings = (omdb.Ratings || [])
      .filter(item => ["Rotten Tomatoes","Metacritic","Internet Movie Database"].includes(item.Source))
      .map(item => ({ source:item.Source, value:item.Value }));
    const metadata = {
      externalRatings,
      omdbAwards: omdb.Awards || "",
      omdbBoxOffice: omdb.BoxOffice || "",
      omdbRated: omdb.Rated || ""
    };
    return {
      metadata,
      source: {
        name:"OMDb",
        url:"https://www.omdbapi.com/",
        extract:clean([
          "IMDb ID: "+imdbId,
          "External ratings: "+externalRatings.map(item=>item.source+" "+item.value).join("; "),
          "Awards: "+metadata.omdbAwards,
          "Box office: "+metadata.omdbBoxOffice,
          "Content rating: "+metadata.omdbRated
        ].join(". ")),
        kind:"catalog-metadata"
      }
    };
  } catch {
    // OMDb is optional; never block the existing TMDB research path.
    return null;
  }
}

// Prompt-only evidence packing. The original evidence object is never modified and
// remains attached to the published article. Keep enough independent criticism to
// support the editorial gate while avoiding provider TPM ceilings on fallback models.
export function compactEvidenceForPrompt(evidence) {
  const sources = Array.isArray(evidence?.sources) ? evidence.sources : [];
  const byKind = kind => sources.filter(source => source?.kind === kind);
  const independent = byKind("independent-review").slice(0, 3);
  const retained = [
    ...byKind("catalog-metadata").slice(0, 2),
    ...byKind("encyclopedia").slice(0, 1),
    ...byKind("encyclopedia-reception").slice(0, 1),
    ...byKind("official").slice(0, 1),
    ...byKind("promotional").slice(0, 1),
    ...independent,
    ...byKind("video-review-lead").slice(0, 2),
    ...sources.filter(source => ![
      "catalog-metadata","encyclopedia","encyclopedia-reception","official",
      "promotional","independent-review"
    ].includes(source?.kind)).slice(0, 1)
  ];
  const sourceLimit = source => {
    if (source?.kind === "independent-review") return 1100;
    if (source?.kind === "encyclopedia-reception") return 850;
    if (source?.kind === "encyclopedia") return 700;
    if (source?.kind === "official") return 550;
    if (source?.kind === "catalog-metadata") return 500;
    if (source?.kind === "promotional") return 220;
    return 250;
  };
  const researchSummary = evidence?.researchSummary ? {
    feedsSearched: evidence.researchSummary.feedsSearched,
    feedItems: evidence.researchSummary.feedItems,
    candidatesFound: evidence.researchSummary.candidatesFound,
    articlesFetched: evidence.researchSummary.articlesFetched,
    independentReviewCount: evidence.researchSummary.independentReviewCount,
    videoReviewLeads: evidence.researchSummary.videoReviewLeads || 0,
    distinctReviewPublishers: (evidence.researchSummary.distinctReviewPublishers || []).slice(0, 3),
    officialSourceCollected: evidence.researchSummary.officialSourceCollected,
    catalogSource: evidence.researchSummary.catalogSource,
    encyclopediaSource: evidence.researchSummary.encyclopediaSource,
    encyclopediaUnavailableReason: String(evidence.researchSummary.encyclopediaUnavailableReason || "").slice(0, 240)
  } : undefined;
  // Explicit allowlist prevents large diagnostics, raw API payloads, and unrelated
  // catalog fields from silently inflating the writer/editorial prompts.
  const compact = {
    title:evidence?.title, type:evidence?.type, collectedAt:evidence?.collectedAt,
    sourceId:evidence?.sourceId, sourceName:evidence?.sourceName, sourceUrl:evidence?.sourceUrl,
    overview:String(evidence?.overview || "").slice(0, 800),
    sources:retained.map(source => ({
      name:source?.name, title:source?.title, publishedAt:source?.publishedAt,
      url:source?.url, kind:source?.kind, transcriptStatus:source?.transcriptStatus,
      extract:String(source?.extract || "").slice(0, sourceLimit(source))
    })),
    editorialReviewSources:evidence?.editorialReviewSources,
    researchSummary,
    reviewReadiness:evidence?.reviewReadiness,
    reviewReadinessReason:String(evidence?.reviewReadinessReason || "").slice(0, 500),
    youtubeVideoId:evidence?.youtubeVideoId,
    youtubeVideoTitle:evidence?.youtubeVideoTitle,
    youtubeChannel:evidence?.youtubeChannel,
    homepage:evidence?.homepage, tagline:evidence?.tagline,
    releaseDate:evidence?.releaseDate, genres:(evidence?.genres || []).slice(0, 8),
    platforms:(evidence?.platforms || []).slice(0, 8),
    cast:(evidence?.cast || []).slice(0, 8), crew:(evidence?.crew || []).slice(0, 8),
    runtime:evidence?.runtime, episodeRuntime:(evidence?.episodeRuntime || []).slice(0, 3),
    seasons:evidence?.seasons, episodes:evidence?.episodes,
    status:evidence?.status, originalLanguage:evidence?.originalLanguage,
    rating:evidence?.rating, ratingScale:evidence?.ratingScale, votes:evidence?.votes,
    externalRatings:(evidence?.externalRatings || []).slice(0, 3),
    omdbAwards:String(evidence?.omdbAwards || "").slice(0, 300),
    omdbBoxOffice:evidence?.omdbBoxOffice, omdbRated:evidence?.omdbRated
  };
  return compact;
}

async function findYoutubeReviewLeads(title,type) {
  const key = String(env.YOUTUBE_API_KEY || "").trim();
  if (!key) return [];
  const label = type === "game" ? "game review" : type === "series" ? "TV series review" : "film review";
  const params = new URLSearchParams({
    part:"snippet",q:'"'+title+'" '+label,type:"video",maxResults:"12",
    order:"relevance",videoEmbeddable:"true",videoSyndicated:"true",
    videoDuration:"medium",regionCode:"US",relevanceLanguage:"en",key
  });
  const search = await get("https://www.googleapis.com/youtube/v3/search?"+params);
  const candidates = (search.items||[]).filter(item=>item.id?.videoId && item.snippet?.title);
  if (!candidates.length) return [];
  const ids = candidates.map(item=>item.id.videoId).join(",");
  const details = await get("https://www.googleapis.com/youtube/v3/videos?"+new URLSearchParams({part:"snippet,status,contentDetails",id:ids,key}));
  const byId = new Map((details.items||[]).map(item=>[item.id,item]));
  const titleTokens = [...new Set(normalizeWords(title))];
  const excluded = /trailer|teaser|reaction|reacts|gameplay|walkthrough|let.?s play|ending explained|recap|news|announcement|fan.?made|concept/i;
  return candidates.map(item=>{
    const video = byId.get(item.id.videoId);
    if (!video || video.status?.privacyStatus!=="public" || video.status?.embeddable!==true) return null;
    const videoTitle = video.snippet?.title || "";
    const description = String(video.snippet?.description||"");
    if (excluded.test(videoTitle) || !/review|critique|analysis|impressions|first look|worth playing|worth watching/i.test(videoTitle+" "+description.slice(0,1200))) return null;
    const words = normalizeWords(videoTitle+" "+description.slice(0,500));
    const overlap = titleTokens.filter(token=>words.includes(token)).length;
    if (overlap < Math.min(2,titleTokens.length)) return null;
    if (titleTokens.length===1 && !matchesShortTitleHeadline(videoTitle,title,{kind:"review"})) return null;
    return {
      name:"YouTube — "+(video.snippet?.channelTitle||"review channel"),
      title:videoTitle,
      url:"https://www.youtube.com/watch?v="+item.id.videoId,
      extract:clean("Video review lead. Channel: "+(video.snippet?.channelTitle||"unknown")+". Published: "+(video.snippet?.publishedAt||"unknown")+". Description: "+description).slice(0,1800),
      publishedAt:video.snippet?.publishedAt||"",
      videoId:item.id.videoId,
      kind:"video-review-lead",
      transcriptStatus:"not-accessed"
    };
  }).filter(Boolean).slice(0,6);
}

export async function collectEvidence(candidate) {
  let primary;
  let metadata = {};
  if (candidate.type === "game") {
    const data = await get("https://api.rawg.io/api/games/" + encodeURIComponent(candidate.id) + "?key=" + encodeURIComponent(env.RAWG_API_KEY));
    if (String(data.id||"")!==String(candidate.id) || normalizeWorkTitle(data.name)!==normalizeWorkTitle(candidate.name)) {
      throw new Error("Catalog identity mismatch: RAWG returned a different game than the discovered candidate");
    }
    primary = { name:"RAWG", url:data.slug ? "https://rawg.io/games/" + data.slug : "https://rawg.io", extract:clean(data.description_raw || data.description) };
    metadata = { homepage:data.website || "", releaseDate:data.released || "", genres:(data.genres||[]).map(x=>x.name), platforms:(data.platforms||[]).map(x=>x.platform?.name).filter(Boolean), developers:(data.developers||[]).map(x=>x.name), publishers:(data.publishers||[]).map(x=>x.name), tags:(data.tags||[]).slice(0,12).map(x=>x.name), metacritic:data.metacritic||null, esrbRating:data.esrb_rating?.name||"", playtime:data.playtime||null, rating:data.rating||null, ratingScale:5, votes:data.ratings_count||0, poster:data.background_image||"" };
  } else {
    const kind = candidate.type === "series" ? "tv" : "movie";
    const [data,credits,externalIds,keywordData,watchData] = await Promise.all([
      get(tmdb(kind + "/" + candidate.id)),
      get(tmdb(kind + "/" + candidate.id + "/credits")).catch(()=>({cast:[],crew:[]})),
      get(tmdb(kind + "/" + candidate.id + "/external_ids")).catch(()=>({})),
      get(tmdb(kind + "/" + candidate.id + "/keywords")).catch(()=>({keywords:[],results:[]})),
      get(tmdb(kind + "/" + candidate.id + "/watch/providers")).catch(()=>({results:{}}))
    ]);
    const returnedTitle = candidate.type==="series" ? data.name : data.title;
    if (String(data.id||"")!==String(candidate.id) || normalizeWorkTitle(returnedTitle)!==normalizeWorkTitle(candidate.name)) {
      throw new Error("Catalog identity mismatch: TMDB returned a different work than the discovered candidate");
    }
    const keywordItems = keywordData.keywords || keywordData.results || [];
    const watchCountry = watchData.results?.DZ || watchData.results?.US || null;
    const watchProviders = watchCountry ? {
      country:watchData.results?.DZ ? "DZ" : "US",
      link:watchCountry.link || "",
      flatrate:(watchCountry.flatrate||[]).map(x=>x.provider_name),
      rent:(watchCountry.rent||[]).map(x=>x.provider_name),
      buy:(watchCountry.buy||[]).map(x=>x.provider_name)
    } : null;
    primary = { name:"TMDB", url:"https://www.themoviedb.org/" + kind + "/" + candidate.id, extract:clean(data.overview) };
    metadata = { homepage:data.homepage || "", tagline:data.tagline || "", budget:data.budget || null, revenue:data.revenue || null, keywords:keywordItems.slice(0,20).map(x=>x.name).filter(Boolean), watchProviders, externalIds, releaseDate:data.release_date || data.first_air_date || "", genres:(data.genres||[]).map(x=>x.name), platforms:[], cast:(credits.cast||[]).slice(0,10).map(x=>x.name), crew:[...new Set((credits.crew||[]).filter(x=>["Director","Creator","Writer"].includes(x.job)).map(x=>String(x.name||"").trim()).filter(Boolean))].slice(0,10), productionCompanies:(data.production_companies||[]).map(x=>x.name), networks:(data.networks||[]).map(x=>x.name), runtime:data.runtime||null, episodeRuntime:data.episode_run_time||[], seasons:data.number_of_seasons||null, episodes:data.number_of_episodes||null, status:data.status||"", originalLanguage:data.original_language||"", productionCountries:(data.production_countries||[]).map(x=>x.name), rating:data.vote_average||null, ratingScale:10, votes:data.vote_count||0, poster:data.poster_path ? "https://image.tmdb.org/t/p/w780"+data.poster_path : "", backdrop:data.backdrop_path ? "https://image.tmdb.org/t/p/w1280"+data.backdrop_path : "" };
  }
  if (primary.extract.length < 80) throw new Error("Primary catalog description is too thin");
  const [encyclopediaResult, reviewResearch, officialSource] = await Promise.all([
    wikiEvidence(candidate.name,candidate.type).then(value=>({value,error:null})).catch(error=>({value:null,error:String(error?.message||error).slice(0,240)})),
    collectIndependentReviews(candidate.name,candidate.type,metadata.releaseDate),
    fetchOfficialSource(metadata.homepage)
  ]);
  const independent = encyclopediaResult.value;
  const encyclopediaUnavailableReason = encyclopediaResult.error;
  const editorialReviews = reviewResearch.sources;
  const {isPreview,hasCriticalEvidence,hasAudienceEvidence,reviewReadiness} = determineReviewReadiness({preview:candidate.preview,releaseDate:metadata.releaseDate,votes:metadata.votes,rating:metadata.rating,editorialReviews});
  if(reviewReadiness === "limited") {
    throw new Error("Publishing blocked: evidence supports neither a scored review nor an explicit pre-release preview; independentReviews="+editorialReviews.length+", audienceVotes="+(Number(metadata.votes)||0)+", research="+JSON.stringify({feedsSearched:reviewResearch.feedsSearched,feedItems:reviewResearch.feedItems,candidatesFound:reviewResearch.candidatesFound,articlesFetched:reviewResearch.articlesFetched,fetchDiagnostics:reviewResearch.fetchDiagnostics||null}));
  }
  // Spend YouTube quota only after the candidate has passed the evidence gate.
  const youtubeTrailer = await findOfficialYoutubeTrailer(candidate.name,candidate.type);
  // YouTube review metadata is supplemental only; it is never counted as a full-text critical review.
  const youtubeReviewLeads = editorialReviews.length < 2
    ? await findYoutubeReviewLeads(candidate.name,candidate.type).catch(()=>[])
    : [];
  const supplementalSources = [];
  if (candidate.type !== "game" && metadata.externalIds?.imdb_id && env.OMDB_API_KEY) {
    const omdbSupplement = await fetchOmdbSupplement(metadata.externalIds.imdb_id, env.OMDB_API_KEY);
    if (omdbSupplement) {
      Object.assign(metadata, omdbSupplement.metadata);
      supplementalSources.push(omdbSupplement.source);
    }
  }
  if (candidate.type !== "game") {
    supplementalSources.push({
      name:"TMDB supplemental metadata",
      url:primary.url,
      extract:clean([
        "Tagline: "+metadata.tagline,
        "Budget: "+(metadata.budget ?? "not supplied"),
        "Revenue: "+(metadata.revenue ?? "not supplied"),
        "Keywords: "+(metadata.keywords||[]).join(", "),
        "Watch providers ("+(metadata.watchProviders?.country||"unavailable")+"): "+[
          ...(metadata.watchProviders?.flatrate||[]),
          ...(metadata.watchProviders?.rent||[]),
          ...(metadata.watchProviders?.buy||[])
        ].join(", ")
      ].join(". ")),
      kind:"catalog-metadata"
    });
  }
  const sources = [
    { ...primary, kind:"catalog-metadata" },
    ...(independent?.extract ? [{ ...independent, kind:"encyclopedia" }] : []),
    ...(independent?.receptionExtract ? [{
      name:"Wikipedia — Reception section",
      url:independent.url + "#Reception",
      extract:independent.receptionExtract.slice(0,9000),
      kind:"encyclopedia-reception"
    }] : []),
    ...(officialSource ? [officialSource] : []),
    ...supplementalSources,
    ...editorialReviews,
    ...youtubeReviewLeads,
    { name:"YouTube — "+youtubeTrailer.channel, url:"https://www.youtube.com/watch?v="+youtubeTrailer.id, extract:"Verified public, embeddable promotional trailer: "+youtubeTrailer.title, kind:"promotional" }
  ];
  const reviewReadinessReason = isPreview
    ? "Verified pre-release item; preview only, no final rating."
    : hasCriticalEvidence
      ? "At least two full-text independent critical reviews from distinct trusted publishers were collected alongside catalog metadata and any available corroborating sources."
      : "A source-backed audience average is available from " + primary.name + " with " + metadata.votes + " votes; independent critical coverage was insufficient for an editorial review.";
  return {
    title:candidate.name,
    type:candidate.type,
    collectedAt:new Date().toISOString(),
    sourceId:candidate.type+":"+candidate.id,
    sourceName:primary.name,
    sourceUrl:primary.url,
    overview:primary.extract,
    sources,
    editorialReviewSources:editorialReviews.length,
    researchSummary:{discoveryProviders:["Google News RSS","Bing News RSS","Google News localized RSS","YouTube Data API video-review discovery"],feedsSearched:reviewResearch.feedsSearched,feedItems:reviewResearch.feedItems,candidatesFound:reviewResearch.candidatesFound,articlesFetched:reviewResearch.articlesFetched,fetchDiagnostics:reviewResearch.fetchDiagnostics || null,independentReviewCount:editorialReviews.length,videoReviewLeads:youtubeReviewLeads.length,videoReviewLeadUrls:youtubeReviewLeads.map(source=>source.url),distinctReviewPublishers:editorialReviews.map(source=>new URL(source.url).hostname.toLowerCase().replace(/^www\./,"")),officialSourceCollected:Boolean(officialSource),catalogSource:primary.name,encyclopediaSource:independent?.extract ? "Wikipedia" : null,encyclopediaUnavailableReason:encyclopediaUnavailableReason || (!independent ? "No exact, sufficiently detailed English Wikipedia entry; other verified evidence sources remain eligible." : null),youtubeTranscriptPolicy:"YouTube Data API search returns video metadata only; third-party captions are not downloaded without channel-owner authorization."},
    reviewReadiness,
    reviewReadinessReason,
    youtubeVideoId:youtubeTrailer.id,
    youtubeVideoTitle:youtubeTrailer.title,
    youtubeChannel:youtubeTrailer.channel,
    ...metadata
  };
}
