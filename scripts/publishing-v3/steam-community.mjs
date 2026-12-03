const clean = value => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const normalizeTitle = value => clean(value).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const STOP_WORDS = new Set("about after again also always because been before being better could game games have just like more most much only other over really should some than that their them then there these they this those through very want were what when where which while with would your from into it's its".split(" "));

function commonTerms(reviews) {
  const counts = new Map();
  for (const review of reviews) {
    const words = String(review?.review || "").toLowerCase().match(/[a-z][a-z']{3,}/g) || [];
    const seen = new Set(words.map(word => word.replace(/'s$/, "")).filter(word => !STOP_WORDS.has(word)));
    for (const word of seen) counts.set(word, (counts.get(word) || 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count >= 2).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0])).slice(0,8).map(([term, mentions]) => ({ term, mentions }));
}

/**
 * Analyze only the Steam API's returned aggregates and the bounded sample.
 * This is community sentiment, never independent critic-review evidence.
 */
export function analyzeSteamReviewPayload(payload, app = {}) {
  if (!payload || payload.success !== 1 || !payload.query_summary) return null;
  const summary = payload.query_summary;
  const totalReviews = Number(summary.total_reviews);
  const totalPositive = Number(summary.total_positive);
  const totalNegative = Number(summary.total_negative);
  if (![totalReviews,totalPositive,totalNegative].every(Number.isFinite) || totalReviews < 1 || totalPositive < 0 || totalNegative < 0 || totalPositive + totalNegative > totalReviews) return null;
  const reviews = Array.isArray(payload.reviews) ? payload.reviews.slice(0,100) : [];
  const valid = reviews.filter(item => typeof item?.review === "string" && item.review.trim().length >= 20 && typeof item.voted_up === "boolean");
  const samplePositive = valid.filter(item => item.voted_up).length;
  const sampleNegative = valid.length - samplePositive;
  const percentPositive = Math.round(totalPositive / totalReviews * 1000) / 10;
  return {
    appId: Number(app.appid) || null,
    appName: clean(app.name),
    totalReviews,
    totalPositive,
    totalNegative,
    percentPositive,
    scoreLabel: clean(summary.review_score_desc),
    sampleSize: valid.length,
    samplePositive,
    sampleNegative,
    sampleWindow: "Steam API response sample; not a random or representative survey",
    commonTerms: commonTerms(valid),
    fetchedAt: new Date().toISOString(),
    url: app.appid ? "https://store.steampowered.com/app/" + Number(app.appid) : ""
  };
}

export async function fetchSteamCommunityEvidence(title, fetcher = fetch) {
  const target = normalizeTitle(title);
  if (!target) return null;
  const options = { headers: { "user-agent": "VibeCriticResearch/1.0 (+https://vibecritic.pages.dev)" }, signal: AbortSignal.timeout(8000) };
  try {
    const searchResponse = await fetcher("https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(title) + "&l=en&cc=us", options);
    if (!searchResponse.ok) return null;
    const search = await searchResponse.json();
    const matches = (Array.isArray(search?.items) ? search.items : []).filter(item => normalizeTitle(item.name) === target && Number.isInteger(Number(item.id)) && Number(item.id) > 0);
    const ids = [...new Set(matches.map(item => Number(item.id)))];
    if (ids.length !== 1) return null;
    const app = matches.find(item => Number(item.id) === ids[0]);
    const reviewResponse = await fetcher("https://store.steampowered.com/appreviews/" + ids[0] + "?json=1&language=all&purchase_type=all&num_per_page=100&filter=all", options);
    if (!reviewResponse.ok) return null;
    return analyzeSteamReviewPayload(await reviewResponse.json(), { appid: ids[0], name: app.name });
  } catch {
    return null;
  }
}

export function buildSteamCommunityContext(community) {
  if (!community || !Number.isFinite(community.totalReviews) || community.totalReviews < 1) return "";
  const terms = (community.commonTerms || []).map(item => item.term + " (" + item.mentions + "/" + community.sampleSize + " sampled reviews)").join(", ") || "no repeated terms in the sample";
  return [
    "مؤشرات مجتمع Steam (ليست مراجعات نقاد ولا دليلاً على جودة فنية موضوعية):",
    "العمل المطابق: " + community.appName + "؛ عدد المراجعات الإجمالي في Steam: " + community.totalReviews + "؛ الإيجابي: " + community.percentPositive + "% (" + community.totalPositive + ")؛ السلبي: " + community.totalNegative + "؛ الوصف: " + (community.scoreLabel || "not supplied") + ".",
    "العينة المتاحة: " + community.sampleSize + " مراجعة؛ الإيجابي في العينة: " + community.samplePositive + "؛ السلبي: " + community.sampleNegative + ". الكلمات المتكررة في العينة: " + terms + ".",
    "انسب هذه المؤشرات صراحة إلى مجتمع Steam واذكر أنها آراء مستخدمين وليست إجماعاً أو مراجعات نقاد. لا تحول الكلمات المتكررة إلى حقائق أو أسباب مؤكدة، ولا تدّع أن العينة عشوائية أو ممثلة، ولا تستخدم هذه البيانات وحدها لمنح درجة تحريرية أو لتغيير وضع المراجعة. إذا ذكرتها، اذكر تاريخ الجمع والرابط " + community.url + "."
  ].join("\n");
}
