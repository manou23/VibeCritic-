import { parseJsonResponse } from "../review-json.mjs";
import { retryHintTimestamp } from "../provider-cooldown.mjs";

const env = process.env;
const OPENAI_MAX_CALLS_PER_RUN = 2;
const OPENAI_MAX_OUTPUT_TOKENS = 10000;
let providerCooldowns = {};

export function setProviderCooldowns(value = {}) {
  providerCooldowns = { ...(value && typeof value === "object" ? value : {}) };
}
export function getProviderCooldowns() {
  return { ...providerCooldowns };
}
function providerAvailable(id) {
  return !providerCooldowns[id] || Date.parse(providerCooldowns[id]) <= Date.now();
}
export function availableProviders() {
  const providers = [];
  if (env.OPENAI_API_KEY && env.PUBLISHER_V3_OPENAI_ENABLED === "true") {
    providers.push({id:"openai",key:env.OPENAI_API_KEY,model:env.PUBLISHER_V3_OPENAI_MODEL||"gpt-6-luna"});
  }
  if (env.GEMINI_API_KEY) {
    providers.push({id:"gemini",key:env.GEMINI_API_KEY,model:env.PUBLISHER_V3_GEMINI_WRITER_MODEL||"gemini-3.8-flash"});
  }
  if (env.GROQ_API_KEY) {
    providers.push({id:"groq",key:env.GROQ_API_KEY,model:env.PUBLISHER_V3_GROQ_MODEL||"openai/gpt-oss-120b"});
  }
  if (env.DEEPSEEK_API_KEY) {
    providers.push({id:"deepseek",key:env.DEEPSEEK_API_KEY,model:env.PUBLISHER_V3_DEEPSEEK_MODEL||"deepseek-chat"});
  }
  if (env.OPENROUTER_API_KEY) {
    providers.push({id:"openrouter",key:env.OPENROUTER_API_KEY,model:env.PUBLISHER_V3_OPENROUTER_MODEL||"meta-llama/llama-3.3-70b-instruct:free"});
  }
  return providers.filter(provider=>providerAvailable(provider.id));
}
function extractJsonText(data, provider) {
  if (provider === "openai") {
    return (data.output||[]).filter(item=>item.type==="message").flatMap(item=>item.content||[])
      .filter(item=>item.type==="output_text").map(item=>item.text||"").join("");
  }
  if (provider === "gemini") return (data.candidates?.[0]?.content?.parts||[]).map(part=>part.text||"").join("");
  return data.choices?.[0]?.message?.content || "";
}
function cooldownFor(provider, status, message) {
  const hinted = retryHintTimestamp(message);
  const daily = /daily|per[_ -]?day|free_model_daily_requests|tokens per day|\\bTPD\\b|quota exceeded/i.test(message);
  const delay = hinted ? hinted-Date.now() : daily ? 24*60*60*1000 : status===429 ? 30*60*1000 : 5*60*1000;
  providerCooldowns[provider] = new Date(Date.now()+Math.max(60_000,delay)+60_000).toISOString();
}
async function requestProvider(provider, prompt, maxTokens) {
  const signal = AbortSignal.timeout(120000);
  let response, data;
  if (provider.id === "openai") {
    const calls = Number(globalThis.__vibecriticOpenAICalls||0);
    if (calls >= OPENAI_MAX_CALLS_PER_RUN) throw new Error("openai per-run request limit reached");
    globalThis.__vibecriticOpenAICalls = calls+1;
    response = await fetch("https://api.openai.com/v1/responses", {
      method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+provider.key},
      body:JSON.stringify({model:provider.model,input:[
        {role:"system",content:[{type:"input_text",text:"أنت محرر نقدي عربي دقيق. أعد JSON صالحاً فقط ولا تختلق معلومات."}]},
        {role:"user",content:[{type:"input_text",text:prompt}]}
      ],max_output_tokens:Math.min(maxTokens,OPENAI_MAX_OUTPUT_TOKENS),text:{format:{type:"json_object"}}}),signal
    });
  } else if (provider.id === "gemini") {
    response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(provider.model)+":generateContent",{
      method:"POST",headers:{"content-type":"application/json","x-goog-api-key":provider.key},
      body:JSON.stringify({contents:[{role:"user",parts:[{text:"أنت محرر نقدي عربي دقيق. أعد JSON صالحاً فقط ولا تختلق معلومات.\n\n"+prompt}]}],
        generationConfig:{temperature:0.25,responseMimeType:"application/json",maxOutputTokens:Math.min(maxTokens,10000)}}),signal
    });
  } else {
    const base = provider.id==="groq" ? "https://api.groq.com/openai/v1/chat/completions"
      : provider.id==="deepseek" ? "https://api.deepseek.com/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";
    response = await fetch(base,{
      method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+provider.key,
        ...(provider.id==="openrouter"?{"HTTP-Referer":"https://vibecritic.pages.dev","X-Title":"VibeCritic"}:{})},
      body:JSON.stringify({model:provider.model,messages:[
        {role:"system",content:"أنت محرر نقدي عربي دقيق. أعد JSON صالحاً فقط ولا تختلق معلومات."},
        {role:"user",content:prompt}
      ],temperature:0.25,max_tokens:Math.min(maxTokens,10000),response_format:{type:"json_object"}}),signal
    });
  }
  if (!response.ok) {
    const detail=(await response.text()).slice(0,700);
    const error=new Error(provider.id+" HTTP "+response.status+": "+detail);
    error.status=response.status;
    error.provider=provider.id;
    throw error;
  }
  data=await response.json();
  const raw=extractJsonText(data,provider.id);
  if (!raw) throw new Error(provider.id+" returned an empty response");
  let value;
  try { value=parseJsonResponse(raw); }
  catch(error) { throw new Error(provider.id+" returned invalid/incomplete JSON: "+error.message); }
  const usage=data.usage||data.usageMetadata||{};
  const tokens=Number(usage.total_tokens)||Number(usage.totalTokenCount)||
    (Number(usage.prompt_tokens??usage.promptTokenCount??usage.input_tokens??0)+Number(usage.completion_tokens??usage.candidatesTokenCount??usage.output_tokens??0));
  return {value,provider:provider.id,tokens,requests:1};
}

export async function generateJson(prompt,{providerId,skipProviderId,maxTokens=10000}={}) {
  const available=availableProviders();
  let providers=available.filter(provider=>provider.id!==skipProviderId&&(!providerId||provider.id===providerId));
  // Preserve the original same-provider quality retry only when no independent
  // fallback is configured and the provider is not cooling down.
  if (!providers.length && skipProviderId && !providerId) providers=available.filter(provider=>provider.id===skipProviderId);
  if (!providers.length) {
    const configured=[env.OPENAI_API_KEY&&"openai",env.GEMINI_API_KEY&&"gemini",env.GROQ_API_KEY&&"groq",env.DEEPSEEK_API_KEY&&"deepseek",env.OPENROUTER_API_KEY&&"openrouter"].filter(Boolean);
    if (!configured.length) throw new Error("No AI writer provider is configured; set OPENAI_API_KEY or a fallback provider key");
    throw new Error("All configured AI writer providers are cooling down or excluded: "+configured.join(", "));
  }
  const failures=[];
  for (const provider of providers) {
    try { return await requestProvider(provider,prompt,maxTokens); }
    catch(error) {
      failures.push(error.message);
      const status=Number(error.status)||(/timeout|timed out|fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(error.message)?503:0);
      // A provider-specific invalid model/key must not block the next configured service.
      const retryable=status===429||status>=500||[400,401,403,404].includes(status);
      if (retryable) cooldownFor(provider.id,status,error.message);
      else throw error;
    }
  }
  const error=new Error("All AI writer providers failed: "+failures.join(" || "));
  error.providerCooldowns=getProviderCooldowns();
  error.requests=failures.length;
  throw error;
}
