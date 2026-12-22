import { parseJsonResponse } from "../review-json.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { retryHintTimestamp, isDailyQuotaMessage } from "../provider-cooldown.mjs";

const env = process.env;
const MAX_CALLS_PER_PROVIDER_PER_RUN = 5;
// Remember quota/capacity failures for this workflow process so later quality
// retries never waste the same exhausted Gemini model quota again.
const unavailableGeminiModels = new Map();
const GEMINI_MAX_OUTPUT_TOKENS = 10000;
const OPENAI_MAX_OUTPUT_TOKENS = 10000;
const GROQ_MAX_OUTPUT_TOKENS = 6000;
const OPENROUTER_MAX_OUTPUT_TOKENS = 6000;
const CLOUDFLARE_MAX_OUTPUT_TOKENS = 4000;
const OPENAI_REQUEST_TIMEOUT_MS = Math.min(90000,Math.max(20000,Number(env.PUBLISHER_V3_OPENAI_TIMEOUT_MS)||60000));
const GEMINI_REQUEST_TIMEOUT_MS = Math.min(90000,Math.max(20000,Number(env.PUBLISHER_V3_GEMINI_TIMEOUT_MS)||60000));
const GROQ_REQUEST_TIMEOUT_MS = Math.min(60000,Math.max(15000,Number(env.PUBLISHER_V3_GROQ_TIMEOUT_MS)||45000));
const OPENROUTER_REQUEST_TIMEOUT_MS = Math.min(60000,Math.max(15000,Number(env.PUBLISHER_V3_OPENROUTER_TIMEOUT_MS)||45000));
const CLOUDFLARE_REQUEST_TIMEOUT_MS = Math.min(60000,Math.max(15000,Number(env.PUBLISHER_V3_CLOUDFLARE_TIMEOUT_MS)||45000));
function resourceBudgetEnabled() {
  // Persistent token/request budgets are the safe default; operators may opt out explicitly.
  return !/^(false|0|no)$/i.test(String(env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED ?? "true").trim());
}

export function availableProviders() {
  const providers = [];
  const openAiEnabled = /^(true|1|yes)$/i.test(String(env.PUBLISHER_V3_OPENAI_ENABLED || "").trim());
  // OpenAI is the primary writer; free providers are ordered fallbacks.
  if (String(env.OPENAI_API_KEY || "").trim() && openAiEnabled) providers.push({id:"openai",key:"OPENAI_API_KEY",model:env.PUBLISHER_V3_OPENAI_MODEL||"gpt-6-luna"});
  if (String(env.GEMINI_API_KEY || "").trim() && String(env.PUBLISHER_V3_GEMINI_ENABLED || "").trim().toLowerCase() !== "false") {
    providers.push({id:"gemini",key:"GEMINI_API_KEY",model:env.PUBLISHER_V3_GEMINI_MODEL||"gemini-3.8-flash"});
  }
  if (String(env.GROQ_API_KEY || "").trim()) providers.push({id:"groq",key:"GROQ_API_KEY",model:env.PUBLISHER_V3_GROQ_MODEL||"openai/gpt-oss-120b"});
  if (String(env.CF_WORKERS_AI_API_TOKEN || "").trim() && String(env.CF_AI_GATEWAY_ACCOUNT_ID || "").trim()) {
    providers.push({id:"cloudflare-workers-ai",key:"CF_WORKERS_AI_API_TOKEN",model:env.PUBLISHER_V3_CF_WORKERS_AI_MODEL||"@cf/openai/gpt-oss-20b"});
  }
  if (String(env.OPENROUTER_API_KEY || "").trim()) providers.push({id:"openrouter",key:"OPENROUTER_API_KEY",model:env.PUBLISHER_V3_OPENROUTER_MODEL||"openrouter/free"});
  return providers;
}

export function estimateRequestTokens(prompt,maxTokens=10000) {
  return Math.ceil(String(prompt||"").length/2)+Math.max(1,Number(maxTokens)||1);
}

const providerBudgetState = new Map();
let totalRunRequests = 0;
let budgetLoadPromise = null;
let openRouterQuotaSnapshot = null;
let openRouterQuotaChecked = false;

function budgetConfig(provider) {
  const prefix="PUBLISHER_V3_"+provider.id.toUpperCase().replace(/-/g,"_");
  const positive=(key,fallback)=>{const n=Number(env[key]);return Number.isFinite(n)&&n>0?n:fallback;};
  return {runTokens:positive(prefix+"_RUN_TOKEN_BUDGET",36000),runRequests:positive(prefix+"_RUN_REQUEST_BUDGET",2),dailyTokens:positive(prefix+"_DAILY_TOKEN_BUDGET",null),dailyRequests:positive(prefix+"_DAILY_REQUEST_BUDGET",null)};
}
function providerUsage(provider) {
  if(!providerBudgetState.has(provider.id))providerBudgetState.set(provider.id,{reservedTokens:0,usedTokens:0,dailyUsedTokens:0,requests:0,dailyRequests:0,blocked:false,blockedUntil:0,blockedReason:"",remainingTokens:null,remainingRequests:null});
  const usage=providerBudgetState.get(provider.id);
  if(usage.blockedUntil && usage.blockedUntil<=Date.now()) { usage.blocked=false; usage.blockedUntil=0; usage.blockedReason=""; }
  return usage;
}
export function restoreProviderBudget(saved,today,now=Date.now()) {
  const sameDay=saved?.date===today;
  const restored={};
  if(!saved?.providers || typeof saved.providers!=="object")return restored;
  for(const [id,value] of Object.entries(saved.providers)) {
    const blockedUntil=Number(value.blockedUntil)||0;
    restored[id]={reservedTokens:0,usedTokens:0,dailyUsedTokens:sameDay?(Number(value.usedTokens)||0)+(Number(value.reservedTokens)||0):0,requests:0,dailyRequests:sameDay?(Number(value.dailyRequests)||0):0,blocked:blockedUntil>now,blockedUntil,blockedReason:String(value.blockedReason||""),remainingTokens:null,remainingRequests:null};
  }
  return restored;
}

async function loadBudgetState() {
  if(budgetLoadPromise)return budgetLoadPromise;
  budgetLoadPromise=(async()=>{
    const today=new Date().toISOString().slice(0,10);
    const file=String(env.PUBLISHER_V3_BUDGET_STATE_PATH||"data/publisher-v3-provider-budget.json");
    try {
      const saved=JSON.parse(await fs.readFile(file,"utf8"));
      for(const [id,value] of Object.entries(restoreProviderBudget(saved,today)))providerBudgetState.set(id,value);
    } catch {}
  })();
  return budgetLoadPromise;
}
async function persistBudgetState() {
  const today=new Date().toISOString().slice(0,10);
  const file=String(env.PUBLISHER_V3_BUDGET_STATE_PATH||"data/publisher-v3-provider-budget.json");
  const providers={};
  for(const [id,value] of providerBudgetState.entries())providers[id]={usedTokens:Number(value.dailyUsedTokens??value.usedTokens)||0,reservedTokens:value.reservedTokens,dailyRequests:value.dailyRequests,blockedUntil:Number(value.blockedUntil)||0,blockedReason:String(value.blockedReason||"").slice(0,240)};
  await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,JSON.stringify({version:1,date:today,updatedAt:new Date().toISOString(),providers},null,2)+"\n","utf8");
}
async function refreshOpenRouterQuota() {
  if(openRouterQuotaChecked)return openRouterQuotaSnapshot;
  openRouterQuotaChecked=true;
  if(!String(env.OPENROUTER_API_KEY||"").trim())return null;
  try {
    const response=await fetch("https://openrouter.ai/api/v1/key",{headers:{authorization:"Bearer "+env.OPENROUTER_API_KEY},signal:AbortSignal.timeout(12000)});
    if(!response.ok){openRouterQuotaSnapshot={available:false,reason:"quota endpoint HTTP "+response.status};return openRouterQuotaSnapshot;}
    const data=await response.json(),quota=data?.data?.free_model_daily_requests;
    if(!quota||!Number.isFinite(Number(quota.remaining))){openRouterQuotaSnapshot={available:false,reason:"OpenRouter remaining quota not reported"};return openRouterQuotaSnapshot;}
    const remaining=Number(quota.remaining);
    openRouterQuotaSnapshot={available:remaining>=Number(env.PUBLISHER_V3_OPENROUTER_MIN_DAILY_REQUESTS||3),remaining,limit:Number(quota.limit)||null};
  } catch(error) {openRouterQuotaSnapshot={available:false,reason:"quota check failed: "+String(error?.message||error).slice(0,160)};}
  return openRouterQuotaSnapshot;
}
async function reserveCall(provider,prompt,maxTokens) {
  const enabled=resourceBudgetEnabled();
  if(!enabled) {
    const key="__vibecritic"+provider.id[0].toUpperCase()+provider.id.slice(1).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())+"Calls";
    const calls=Number(globalThis[key]||0);
    if(calls>=MAX_CALLS_PER_PROVIDER_PER_RUN)throw new Error(provider.id+" per-run request limit reached ("+MAX_CALLS_PER_PROVIDER_PER_RUN+")");
    globalThis[key]=calls+1;
    return null;
  }
  await loadBudgetState();
  const usage=providerUsage(provider),config=budgetConfig(provider),estimate=estimateRequestTokens(prompt,Math.min(maxTokens,10000));
  if(usage.blocked)throw new Error(provider.id+" blocked for this run after a quota/rate-limit response");
  if(usage.requests>=config.runRequests)throw new Error(provider.id+" run request budget exhausted");
  if(totalRunRequests>=Number(env.PUBLISHER_V3_TOTAL_RUN_REQUEST_BUDGET||8))throw new Error("total run request budget exhausted before API call");
  if(usage.usedTokens+usage.reservedTokens+estimate>config.runTokens)throw new Error(provider.id+" run token budget insufficient (estimated "+estimate+" tokens; per-run limit "+config.runTokens+"); request skipped before API call");
  if(config.dailyRequests!==null&&usage.dailyRequests>=config.dailyRequests)throw new Error(provider.id+" configured daily request budget exhausted");
  if(config.dailyTokens!==null&&(Number(usage.dailyUsedTokens)||0)+usage.reservedTokens+estimate>config.dailyTokens)throw new Error(provider.id+" configured daily token budget insufficient");
  if(usage.remainingTokens!==null&&usage.remainingTokens<estimate)throw new Error(provider.id+" provider-reported token capacity insufficient");
  if(usage.remainingRequests!==null&&usage.remainingRequests<1)throw new Error(provider.id+" provider-reported request capacity exhausted");
  usage.requests++;usage.dailyRequests++;usage.reservedTokens+=estimate;totalRunRequests++;
  await persistBudgetState();
  console.log("[V3 resource budget] "+provider.id+": reserved "+estimate+" estimated tokens; daily requests "+usage.dailyRequests+", estimated tokens used/reserved "+(usage.usedTokens+usage.reservedTokens)+".");
  return estimate;
}
async function settleCall(provider,reservation,result,response) {
  const usage=providerUsage(provider);
  if(reservation!==null){const measured=Number(result?.tokens)||reservation;usage.reservedTokens=Math.max(0,usage.reservedTokens-reservation);usage.usedTokens+=measured;usage.dailyUsedTokens=(Number(usage.dailyUsedTokens)||0)+measured;}
  const headers=response?.headers;
  if(headers?.get){
    const rawTokens=headers.get("x-ratelimit-remaining-tokens");
    const rawRequests=headers.get("x-ratelimit-remaining-requests");
    if(rawTokens!==null&&rawTokens!==undefined&&rawTokens!==""){
      const remainingTokens=Number(rawTokens);
      if(Number.isFinite(remainingTokens))usage.remainingTokens=remainingTokens;
    }
    if(rawRequests!==null&&rawRequests!==undefined&&rawRequests!==""){
      const remainingRequests=Number(rawRequests);
      if(Number.isFinite(remainingRequests))usage.remainingRequests=remainingRequests;
    }
  }
  if(reservation!==null) {
    await persistBudgetState();
    console.log("[V3 resource budget] "+provider.id+": measured "+(Number(result?.tokens)||reservation)+" tokens; daily total "+usage.usedTokens+" tokens across "+usage.dailyRequests+" requests.");
  }
}
async function releaseCall(provider,reservation,error) {
  if(reservation===null||reservation===undefined)return;
  const usage=providerUsage(provider);
  usage.reservedTokens=Math.max(0,usage.reservedTokens-reservation);
  const message=String(error?.message||error);
  // A timeout/network interruption may have reached the model; conservatively
  // charge the reservation. Explicit HTTP rejections (including 413/429) did not.
  if(/timeout|timed out|aborted|fetch failed|network error/i.test(message)) {
    usage.usedTokens+=reservation;
    usage.dailyUsedTokens=(Number(usage.dailyUsedTokens)||0)+reservation;
  }
  await persistBudgetState();
  console.log("[V3 resource budget] "+provider.id+": released failed-call reservation; "+(/timeout|timed out|aborted|fetch failed|network error/i.test(message)?"charged conservatively":"no tokens charged")+".");
}
export function providerCooldownUntil(message,now=Date.now()) {
  const value=String(message||"");
  if(isDailyQuotaMessage(value)) {
    const date=new Date(now);
    return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()+1,0,5);
  }
  if(/HTTP 429|rate[_ -]?limit|tokens per minute|TPM/i.test(value)) return retryHintTimestamp(value,now)||now+15*60*1000;
  if(/HTTP 408|HTTP 5[0-9][0-9]|timeout|timed out|aborted|fetch failed|network error/i.test(value)) return now+5*60*1000;
  return 0;
}

async function blockProvider(provider,error) {
  if(!resourceBudgetEnabled())return;
  const usage=providerUsage(provider),message=String(error?.message||error||"");
  usage.blocked=true;
  if(usage.blockedUntil>Date.now())return;
  const blockedUntil=providerCooldownUntil(message);
  if(blockedUntil>Date.now()) {
    usage.blockedUntil=blockedUntil;
    usage.blockedReason=message.slice(0,240);
    await persistBudgetState();
    console.log("[V3 provider cooldown] "+provider.id+" paused until "+new Date(blockedUntil).toISOString()+".");
  }
}

function readOpenAICompatibleContent(data,providerId) {
  const choice=data?.choices?.[0];
  let raw=choice?.message?.content;
  if(Array.isArray(raw))raw=raw.map(part=>typeof part==="string"?part:part?.text||"").join("");
  const finishReason=String(choice?.finish_reason||choice?.native_finish_reason||"unknown");
  if(/^(length|max_tokens|max_output_tokens|incomplete)$/i.test(finishReason)) {
    throw new Error(providerId+" output truncated at token limit (finish_reason="+finishReason+")");
  }
  if(typeof raw!=="string"||!raw.trim()) {
    const detail=String(data?.error?.message||choice?.message?.refusal||"no message content").slice(0,180);
    throw new Error(providerId+" returned an empty response (finish_reason="+finishReason+"; "+detail+")");
  }
  return raw;
}

async function generateWithGroq(prompt,provider,maxTokens) {
  const response=await fetch("https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+env.GROQ_API_KEY},body:JSON.stringify({model:provider.model,temperature:.35,max_completion_tokens:Math.min(maxTokens,GROQ_MAX_OUTPUT_TOKENS),response_format:{type:"json_object"},messages:[{role:"system",content:"أنت ناقد ومحرر عربي دقيق لموقع VibeCritic. أعد JSON صالحاً فقط ولا تختلق معلومات."},{role:"user",content:prompt}]}),signal:AbortSignal.timeout(GROQ_REQUEST_TIMEOUT_MS)});
  if(!response.ok)throw new Error("groq HTTP "+response.status+": "+(await response.text()).slice(0,500));
  const data=await response.json(),raw=readOpenAICompatibleContent(data,"groq");
  return {value:parseJsonResponse(raw),provider:"groq",model:provider.model,tokens:Number(data.usage?.total_tokens)||0,requests:1,response};
}
async function generateWithCloudflareWorkersAI(prompt,provider,maxTokens) {
  const account=String(env.CF_AI_GATEWAY_ACCOUNT_ID||"").trim();
  const response=await fetch("https://api.cloudflare.com/client/v4/accounts/"+encodeURIComponent(account)+"/ai/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+env.CF_WORKERS_AI_API_TOKEN},body:JSON.stringify({model:provider.model,temperature:.35,max_tokens:Math.min(maxTokens,CLOUDFLARE_MAX_OUTPUT_TOKENS),response_format:{type:"json_object"},messages:[{role:"system",content:"أنت ناقد ومحرر عربي دقيق لموقع VibeCritic. أعد JSON صالحاً فقط ولا تختلق معلومات."},{role:"user",content:prompt}]}),signal:AbortSignal.timeout(CLOUDFLARE_REQUEST_TIMEOUT_MS)});
  if(!response.ok)throw new Error("cloudflare-workers-ai HTTP "+response.status+": "+(await response.text()).slice(0,500));
  const data=await response.json(),raw=readOpenAICompatibleContent(data,"cloudflare-workers-ai");
  return {value:parseJsonResponse(raw),provider:"cloudflare-workers-ai",model:provider.model,tokens:Number(data.usage?.total_tokens)||0,requests:1,response};
}
async function generateWithOpenRouter(prompt,provider,maxTokens) {
  const response=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+env.OPENROUTER_API_KEY,"HTTP-Referer":"https://vibecritic.pages.dev/","X-Title":"VibeCritic"},body:JSON.stringify({model:provider.model,temperature:.3,max_tokens:Math.min(maxTokens,OPENROUTER_MAX_OUTPUT_TOKENS),response_format:{type:"json_object"},messages:[{role:"system",content:"أنت ناقد ومحرر عربي دقيق لموقع VibeCritic. أعد JSON صالحاً فقط ولا تختلق معلومات."},{role:"user",content:prompt}]}),signal:AbortSignal.timeout(OPENROUTER_REQUEST_TIMEOUT_MS)});
  if(!response.ok)throw new Error("openrouter HTTP "+response.status+": "+(await response.text()).slice(0,500));
  const data=await response.json(),raw=readOpenAICompatibleContent(data,"openrouter");
  return {value:parseJsonResponse(raw),provider:"openrouter",model:provider.model,tokens:Number(data.usage?.total_tokens)||0,requests:1,response};
}

async function generateWithGemini(prompt, provider, maxTokens) {
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(provider.model) + ":generateContent",
    {
      method:"POST",
      headers:{ "content-type":"application/json", "x-goog-api-key":env.GEMINI_API_KEY },
      body:JSON.stringify({
        systemInstruction:{parts:[{text:"أنت كاتب صحفي وناقد ترفيهي محترف لموقع VibeCritic. اكتب بالعربية الفصحى السلسة، وكن دقيقاً ولا تختلق معلومات. أعد JSON صالحاً فقط."}]},
        contents:[{role:"user",parts:[{text:prompt}]}],
        generationConfig:{temperature:0.55,responseMimeType:"application/json",maxOutputTokens:Math.min(maxTokens,GEMINI_MAX_OUTPUT_TOKENS)}
      }),
      signal:AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS)
    }
  );
  if (!response.ok) throw new Error("gemini HTTP " + response.status + ": " + (await response.text()).slice(0,500));
  const data = await response.json();
  const candidate = data.candidates?.[0];
  const raw = (candidate?.content?.parts || []).map(part=>part.text || "").join("");
  if (!raw || candidate?.finishReason === "MAX_TOKENS") {
    throw new Error("gemini returned an empty/incomplete response (reason=" + (candidate?.finishReason || "unknown") + ")");
  }
  let value;
  try { value = parseJsonResponse(raw); }
  catch (error) { throw new Error("gemini returned invalid/incomplete JSON: " + error.message); }
  const usage = data.usageMetadata || {};
  return {
    value,
    provider:"gemini",
    model:provider.model,
    tokens:(Number(usage.promptTokenCount)||0)+(Number(usage.candidatesTokenCount)||0)+(Number(usage.thoughtsTokenCount)||0),
    requests:1,
    response
  };
}

async function generateWithOpenAI(prompt, provider, maxTokens) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method:"POST",
    headers:{ "content-type":"application/json", authorization:"Bearer " + env.OPENAI_API_KEY },
    body:JSON.stringify({
      model:provider.model,
      input:[
        { role:"system", content:[{type:"input_text",text:"أنت محرر نقدي عربي دقيق. أعد JSON صالحاً فقط ولا تختلق معلومات."}] },
        { role:"user", content:[{type:"input_text",text:prompt}] }
      ],
      max_output_tokens:Math.min(maxTokens,OPENAI_MAX_OUTPUT_TOKENS),
      text:{format:{type:"json_object"}}
    }),
    signal:AbortSignal.timeout(OPENAI_REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error("openai HTTP " + response.status + ": " + (await response.text()).slice(0,500));
  const data = await response.json();
  const raw = (data.output || [])
    .filter(item=>item.type==="message")
    .flatMap(item=>item.content || [])
    .filter(item=>item.type==="output_text")
    .map(item=>item.text || "")
    .join("");
  if (!raw || data.status === "incomplete" || data.incomplete_details?.reason) {
    const reason = data.incomplete_details?.reason || data.status || "unknown";
    throw new Error("openai returned an empty/incomplete response (reason=" + reason + ")");
  }
  let value;
  try { value = parseJsonResponse(raw); }
  catch (error) { throw new Error("openai returned invalid/incomplete JSON: " + error.message); }
  const usage = data.usage || {};
  return {
    value,
    provider:"openai",
    model:provider.model,
    tokens:Number(usage.total_tokens) || (Number(usage.input_tokens||0)+Number(usage.output_tokens||0)),
    requests:1,
    response
  };
}

export async function generateJson(prompt, { providerId, skipProviderId, fallbackOnProviderFailure = false, maxTokens = 10000 } = {}) {
  const providers = availableProviders();
  console.log("[V3 provider availability] " + (providers.length ? providers.map(provider=>provider.id+" ("+provider.model+")").join(" -> ") : "none configured"));
  console.log("[V3 prompt size] " + String(prompt||"").length + " characters; estimated request tokens at max output " + estimateRequestTokens(prompt,Math.min(maxTokens,10000)) + ".");
  if (!providers.length) {
    throw new Error("No writing provider is configured: add GEMINI_API_KEY (primary) or enable OpenAI with OPENAI_API_KEY and PUBLISHER_V3_OPENAI_ENABLED=true");
  }

  // Quality retries stay with the provider that wrote the first draft. Initial attempts
  // use OpenAI first, then the configured free providers as fallbacks.
  // An explicit providerId pins this attempt to one provider. skipProviderId
  // does the opposite: exclude the provider that wrote the rejected draft and
  // move directly to the remaining configured provider(s).
  let candidates = providers;
  if (providerId) {
    const pinned = providers.filter(provider=>provider.id === providerId);
    if (!pinned.length) throw new Error("Requested writing provider is not available: " + providerId);
    candidates = fallbackOnProviderFailure ? [...pinned,...providers.filter(provider=>provider.id !== providerId)] : pinned;
  } else if (skipProviderId) {
    candidates = providers.filter(provider=>provider.id !== skipProviderId);
    if (!candidates.length) throw new Error("No writing provider remains after skipping: " + skipProviderId);
  }

  const failures = [];
  let requests = 0;
  let tokens = 0;
  for (const provider of candidates) {
    let providerRequests = 0;
    try {
      let result;
      if (provider.id === "gemini") {
        const isCapacityError = error => /gemini HTTP 503\b/.test(String(error?.message||error));
        const isQuotaError = error => /gemini HTTP 429\b/.test(String(error?.message||error));
        const isTransientError = error => /gemini HTTP 5\d\d\b|timeout|timed out|aborted|fetch failed|network error/i.test(String(error?.message||error));
        const canFailOver = error => isCapacityError(error) || isQuotaError(error) || isTransientError(error);
        const fallbackModels = String(
          env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS ||
          env.PUBLISHER_V3_GEMINI_FALLBACK_MODEL ||
          "gemini-3.6-flash,gemini-3.5-flash-lite"
        ).split(",").map(model=>model.trim()).filter((model,index,all)=>model && model !== provider.model && all.indexOf(model)===index);
        const modelQueue = [provider.model,...fallbackModels].filter(model=>!unavailableGeminiModels.has(model));
        const modelFailures = [];
        let lastModelError = null;
        let requestLimitReached = false;
        let quotaExhausted = false;
        for (const model of modelQueue) {
          const modelProvider = {...provider,model};
          const isPrimary = model === provider.model;
          const maxAttempts = 1;
          let modelSucceeded = false;
          for (let attempt=1;attempt<=maxAttempts;attempt++) {
            const callsUsed = Number(globalThis.__vibecriticGeminiCalls || 0);
            if (callsUsed >= MAX_CALLS_PER_PROVIDER_PER_RUN) {
              requestLimitReached = true;
              break;
            }
            const reservation = await reserveCall(provider,prompt,Math.min(maxTokens,GEMINI_MAX_OUTPUT_TOKENS));
            providerRequests += 1;
            try {
              result = await generateWithGemini(prompt,modelProvider,maxTokens);
              await settleCall(provider,reservation,result,result.response);
              modelSucceeded = true;
              break;
            } catch (error) {
              await releaseCall(provider,reservation,error);
              lastModelError = error;
              const message = String(error?.message||error);
              modelFailures.push(model + ": " + message.slice(0,350));
              if (!canFailOver(error)) throw error;
              // Quota failures are not retried. Capacity failures get one retry
              // only on the primary model; every failed model is remembered.
              if (isQuotaError(error)) {
                unavailableGeminiModels.set(model,message);
                // Gemini models under one API key commonly share project quota.
                // A 429 is therefore a provider-level stop, not a reason to burn
                // more requests against sibling models in the same project.
                quotaExhausted = true;
                break;
              }
              if (isCapacityError(error) && (!isPrimary || attempt === maxAttempts)) {
                unavailableGeminiModels.set(model,message);
                break;
              }
            }
          }
          if (modelSucceeded) break;
          if (requestLimitReached || quotaExhausted) break;
        }
        if (!result) {
          const unavailable = [...unavailableGeminiModels.keys()].join(", ");
          const diagnostics = modelFailures.length ? modelFailures.join(" || ") : "No model request completed";
          const limitNote = requestLimitReached ? " Gemini per-run request limit reached (" + MAX_CALLS_PER_PROVIDER_PER_RUN + ")." : "";
          throw new Error("Gemini fallback chain failed." + limitNote + " Model results: " + diagnostics + (unavailable ? " | unavailable models: " + unavailable : ""), { cause:lastModelError || undefined });
        }
      } else {
        if (provider.id === "openrouter") {
          const quota = await refreshOpenRouterQuota();
          if (!quota?.available) throw new Error("openrouter free quota unavailable; " + (quota?.reason || ("remaining requests " + (quota?.remaining ?? "unknown"))));
        }
        const providerOutputLimit = provider.id === "groq" ? GROQ_MAX_OUTPUT_TOKENS : provider.id === "openrouter" ? OPENROUTER_MAX_OUTPUT_TOKENS : provider.id === "cloudflare-workers-ai" ? CLOUDFLARE_MAX_OUTPUT_TOKENS : OPENAI_MAX_OUTPUT_TOKENS;
        const reservation = await reserveCall(provider,prompt,Math.min(maxTokens,providerOutputLimit));
        providerRequests += 1;
        try {
          if (provider.id === "groq") result = await generateWithGroq(prompt,provider,maxTokens);
          else if (provider.id === "cloudflare-workers-ai") result = await generateWithCloudflareWorkersAI(prompt,provider,maxTokens);
          else if (provider.id === "openrouter") result = await generateWithOpenRouter(prompt,provider,maxTokens);
          else result = await generateWithOpenAI(prompt,provider,maxTokens);
          await settleCall(provider,reservation,result,result.response);
        } catch (error) {
          await releaseCall(provider,reservation,error);
          throw error;
        }
      }
      const {response: providerResponse,...publicResult} = result;
      return { ...publicResult, requests:requests + providerRequests, tokens:tokens + result.tokens };
    } catch (error) {
      requests += providerRequests;
      tokens += Number(error?.tokens)||0;
      const message = String(error?.message||error);
      if (/HTTP (?:401|402|403|404|408|413|429|5\d\d)|quota|rate limit|budget exhausted|temporarily unavailable|timeout|timed out|aborted|fetch failed|network error|insufficient|capacity exhausted/i.test(message)) await blockProvider(provider,error);
      const safeDiagnostic = message.replace(/(api[_-]?key|authorization|bearer)\s*[:=]?\s*[^\s,;]+/gi, "$1=[redacted]").slice(0,500);
      console.warn("[V3 provider fallback] " + provider.id + " failed: " + safeDiagnostic);
      failures.push(provider.id + ": " + message);
      if (providerId && !fallbackOnProviderFailure) break;
    }
  }
  const failure = new Error("All configured writing providers failed (available: " + providers.map(provider=>provider.id).join(", ") + "): " + failures.join(" | "));
  failure.requests = requests;
  failure.tokens = tokens;
  throw failure;
}
