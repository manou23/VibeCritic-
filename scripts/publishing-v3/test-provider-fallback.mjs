import assert from "node:assert/strict";

process.env.OPENAI_API_KEY = "test-openai-key";
process.env.PUBLISHER_V3_OPENAI_ENABLED = "true";
process.env.PUBLISHER_V3_OPENAI_MODEL = "test-openai-model";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.PUBLISHER_V3_GEMINI_MODEL = "test-gemini-model";
for (const key of ["GROQ_API_KEY","GROQ_MODEL","OPENROUTER_API_KEY","OPENROUTER_MODEL","CF_WORKERS_AI_API_TOKEN","CF_AI_GATEWAY_ACCOUNT_ID","CF_AI_GATEWAY_ID","CF_WORKERS_AI_MODEL"]) delete process.env[key];

const { generateJson, availableProviders } = await import("./providers.mjs");
const originalFetch = globalThis.fetch;
const jsonResponse = value => new Response(JSON.stringify(value), {status:200,headers:{"content-type":"application/json"}});
const geminiSuccess = jsonResponse({
  candidates:[{content:{parts:[{text:'{"headline":"اختبار","body":"نجح البديل"}'}]},finishReason:"STOP"}],
  usageMetadata:{promptTokenCount:10,candidatesTokenCount:20}
});

try {
  assert.deepEqual(availableProviders().map(p=>p.id),["openai","gemini"]);

  let calls=[];
  let geminiAttempts=0;
  globalThis.__vibecriticOpenAICalls=0;
  globalThis.__vibecriticGeminiCalls=0;
  globalThis.fetch=async (url,options) => {
    calls.push(String(url));
    if (String(url).includes("api.openai.com")) return new Response('{"error":{"code":"rate_limit_exceeded"}}',{status:429});
    geminiAttempts++;
    if (geminiAttempts===1) return new Response('{"error":{"message":"temporary overload"}}',{status:503});
    return geminiSuccess.clone();
  };
  const fallback=await generateJson("اختبار");
  assert.equal(fallback.provider,"gemini");
  assert.equal(fallback.fallbackUsed,true);
  assert.equal(fallback.value.headline,"اختبار");
  assert.equal(fallback.requests,3,"request accounting must include OpenAI, Gemini 503, and Gemini retry");
  assert.equal(calls.length,3,"Gemini should retry one transient 503 within its two-call budget");
  assert.match(calls[0],/api.openai.com/);
  assert.match(calls[1],/generativelanguage.googleapis.com/);
  assert.match(calls[2],/generativelanguage.googleapis.com/);

  globalThis.__vibecriticOpenAICalls=0;
  globalThis.__vibecriticGeminiCalls=0;
  calls=[];
  globalThis.fetch=async url => {
    calls.push(String(url));
    return new Response('{"error":"invalid key"}',{status:401});
  };
  await assert.rejects(()=>generateJson("اختبار"),/openai HTTP 401/);
  assert.equal(calls.length,1,"authentication errors must not silently switch providers");

  console.log("V3 OpenAI 429 -> Gemini fallback and transient 503 retry tests passed.");
} finally {
  globalThis.fetch=originalFetch;
}
