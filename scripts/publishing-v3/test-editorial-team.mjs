import assert from "node:assert/strict";

process.env.OPENAI_API_KEY = "test-openai-key";
process.env.PUBLISHER_V3_OPENAI_ENABLED = "true";
process.env.PUBLISHER_V3_OPENAI_MODEL = "test-openai-model";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.PUBLISHER_V3_GEMINI_MODEL = "test-gemini-model";
process.env.GROQ_API_KEY = "test-groq-key";
process.env.GROQ_MODEL = "test-groq-model";
process.env.OPENROUTER_API_KEY = "test-openrouter-key";
process.env.OPENROUTER_MODEL = "test-openrouter-model";
process.env.CF_WORKERS_AI_API_TOKEN = "test-cf-ai-token";
process.env.CF_AI_GATEWAY_ACCOUNT_ID = "test-cf-account";
process.env.CF_AI_GATEWAY_ID = "test-cf-gateway";
process.env.CF_WORKERS_AI_MODEL = "@cf/test-model";

const {
  selectEditorialReviewers,
  assessEditorialTeam,
  buildTeamRevisionPrompt,
  teamRejectionMessage
} = await import("./editorial-team.mjs");
const { reviewArticle } = await import("./editorial-reviewer.mjs?team-mode-test");

const { availableProviders } = await import("./providers.mjs");
const providers = availableProviders();
assert.deepEqual(providers.map(x=>x.id),["openai","groq","gemini","cloudflare-workers-ai","openrouter"]);
assert.deepEqual(selectEditorialReviewers(providers,"openai").map(x=>x.id),["groq","gemini","cloudflare-workers-ai","openrouter"]);
assert.deepEqual(selectEditorialReviewers(providers,"gemini").map(x=>x.id),["openai","groq","cloudflare-workers-ai","openrouter"]);
assert.deepEqual(selectEditorialReviewers([{id:"openai"}],"openai"),[]);

const cleanReview = {
  approved:true,score:8.4,factualRisk:"low",repetition:"low",
  exaggeration:"low",issues:[],notes:"المقال متماسك والأدلة كافية."
};
const cleanTeam = assessEditorialTeam([
  {provider:"gemini",review:cleanReview},
  {provider:"deepseek",review:{...cleanReview,score:8.1}}
]);
assert.equal(cleanTeam.approved,true);
assert.equal(cleanTeam.needsRevision,false);

const revisionTeam = assessEditorialTeam([
  {provider:"gemini",review:{...cleanReview,issues:["يجب إسناد تاريخ الإصدار إلى مصدر رسمي."]}},
  {provider:"deepseek",review:{...cleanReview,approved:false,score:6.5,issues:["توجد فقرة تكرر الفكرة نفسها."]}}
]);
assert.equal(revisionTeam.approved,false);
assert.equal(revisionTeam.needsRevision,true);

const revisionPrompt = buildTeamRevisionPrompt(
  "اكتب المقال بالاستناد إلى الأدلة.",
  {headline:"عنوان",summary:"ملخص",verdict:"حكم",body:"متن",scores:{story:8},pros:["ميزة"],cons:["تحفظ"]},
  revisionTeam.reviews || [
    {provider:"gemini",review:{...cleanReview,issues:["تاريخ الإصدار غير موثق"]}}
  ]
);
assert.match(revisionPrompt,/مراجعة مستقلة/);
assert.match(revisionPrompt,/ملف الأدلة/);
assert.match(revisionPrompt,/تاريخ الإصدار/);
assert.match(teamRejectionMessage([{provider:"gemini",review:{issues:["خطأ واقعي"]}}]),/gemini/);

const originalFetch = globalThis.fetch;
try {
  let urls=[];
  globalThis.__vibecriticOpenAICalls=0;
  globalThis.__vibecriticGeminiCalls=0;
  globalThis.fetch=async url=>{
    urls.push(String(url));
    return new Response(JSON.stringify({
      candidates:[{
        content:{parts:[{text:JSON.stringify(cleanReview)}]},
        finishReason:"STOP"
      }],
      usageMetadata:{promptTokenCount:30,candidatesTokenCount:20}
    }),{status:200,headers:{"content-type":"application/json"}});
  };
  const independent = await reviewArticle(
    {title:"Test",reviewMode:"review",body:"مقال"},
    {title:"Test",sources:[]},
    {providerId:"gemini"}
  );
  assert.equal(independent.provider,"gemini");
  assert.equal(independent.review.approved,true);
  assert.match(independent.role,/الناقد المستقل/);
  assert.equal(independent.tokens,50);
  assert.equal(independent.requests,1);
  assert.equal(urls.length,1);
  assert.match(urls[0],/generativelanguage.googleapis.com/);

  urls=[];
  process.env.GEMINI_API_KEY = "";
  globalThis.fetch=async url=>{
    urls.push(String(url));
    return new Response(JSON.stringify({
      output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(cleanReview)}]}],
      usage:{input_tokens:30,output_tokens:20,total_tokens:50}
    }),{status:200,headers:{"content-type":"application/json"}});
  };
  const openaiReview = await reviewArticle(
    {title:"Test",reviewMode:"review",body:"مقال"},
    {title:"Test",sources:[]},
    {providerId:"openai"}
  );
  assert.equal(openaiReview.provider,"openai");
  assert.equal(openaiReview.review.approved,true);
  assert.match(openaiReview.role,/محرر نقدي أول/);
  assert.equal(urls.length,1);
  assert.match(urls[0],/api.openai.com/);

  // The three OpenAI-compatible providers all participate through their own configured adapters.
  process.env.GEMINI_API_KEY = "test-gemini-key";
  const adapters = [
    {id:"groq",pattern:/api.groq.com\/openai\/v1\/chat\/completions/},
    {id:"cloudflare-workers-ai",pattern:/api.cloudflare.com\/client\/v4\/accounts\/test-cf-account\/ai\/v1\/chat\/completions/},
    {id:"openrouter",pattern:/openrouter.ai\/api\/v1\/chat\/completions/}
  ];
  for (const adapter of adapters) {
    urls=[];
    globalThis.__vibecriticProviderCalls={};
    globalThis.fetch=async url=>{
      urls.push(String(url));
      return new Response(JSON.stringify({
        choices:[{message:{content:JSON.stringify(cleanReview)}}],
        usage:{prompt_tokens:30,completion_tokens:20,total_tokens:50}
      }),{status:200,headers:{"content-type":"application/json"}});
    };
    const result=await reviewArticle(
      {title:"Test",reviewMode:"review",body:"مقال"},
      {title:"Test",sources:[]},
      {providerId:adapter.id}
    );
    assert.equal(result.provider,adapter.id);
    assert.equal(result.review.approved,true);
    assert.equal(result.tokens,50);
    assert.equal(result.requests,1);
    assert.equal(urls.length,1);
    assert.match(urls[0],adapter.pattern);
  }
} finally {
  globalThis.fetch=originalFetch;
}

console.log("V3 collaborative editorial team tests passed.");
