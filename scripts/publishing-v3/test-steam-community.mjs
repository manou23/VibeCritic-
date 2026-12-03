import assert from "node:assert/strict";
import { analyzeSteamReviewPayload, fetchSteamCommunityEvidence, buildSteamCommunityContext } from "./steam-community.mjs";

const payload = {
  success:1,
  query_summary:{total_reviews:1000,total_positive:720,total_negative:280,review_score_desc:"Very Positive"},
  reviews:[
    {review:"The combat and story are excellent, with excellent pacing.",voted_up:true},
    {review:"Combat feels excellent but the story is weak.",voted_up:true},
    {review:"The story is weak and the performance is poor.",voted_up:false},
    {review:"Performance issues make the experience frustrating.",voted_up:false}
  ]
};
const result = analyzeSteamReviewPayload(payload,{appid:123,name:"Example Game"});
assert.equal(result.totalReviews,1000);
assert.equal(result.percentPositive,72);
assert.equal(result.sampleSize,4);
assert.equal(result.samplePositive,2);
assert.equal(result.sampleNegative,2);
assert.ok(result.commonTerms.some(item=>item.term==="excellent"));
assert.ok(!JSON.stringify(result).includes("The combat and story"),"raw review text must not be copied into evidence summary");
const context = buildSteamCommunityContext(result);
assert.ok(context.includes("ليست مراجعات نقاد"));
assert.ok(context.includes("1000"));
assert.ok(context.includes("2/4 sampled reviews"),"sample-term counts must use the actual sample size");
assert.ok(context.includes("لا تحول الكلمات المتكررة"));
assert.equal(analyzeSteamReviewPayload({success:1,query_summary:{total_reviews:0,total_positive:0,total_negative:0}}),null);
assert.equal(analyzeSteamReviewPayload({success:0,query_summary:{total_reviews:100,total_positive:50,total_negative:50}}),null);

let calls = 0;
const matched = await fetchSteamCommunityEvidence("Example Game",async url=>{
  calls++;
  if (String(url).includes("storesearch")) return {ok:true,json:async()=>({items:[{id:123,name:"Example Game"}]})};
  return {ok:true,json:async()=>payload};
});
assert.equal(calls,2);
assert.equal(matched.appId,123);
const mismatch = await fetchSteamCommunityEvidence("Example Game",async()=>({ok:true,json:async()=>({items:[{id:123,name:"Example Game Deluxe"}]})}));
assert.equal(mismatch,null,"ambiguous or non-exact Steam title matches must be rejected");
const ambiguous = await fetchSteamCommunityEvidence("Example Game",async()=>({ok:true,json:async()=>({items:[{id:123,name:"Example Game"},{id:456,name:"Example Game"}]})}));
assert.equal(ambiguous,null,"multiple exact matches must be rejected");

console.log("Steam community evidence tests passed.");
