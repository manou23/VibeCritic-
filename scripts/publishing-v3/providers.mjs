import { parseJsonResponse } from "../review-json.mjs";

const env = process.env;
const MAX_CALLS_PER_PROVIDER_PER_RUN = 5;
// Remember quota/capacity failures for this workflow process so later quality
// retries never waste the same exhausted Gemini model quota again.
const unavailableGeminiModels = new Map();
const GEMINI_MAX_OUTPUT_TOKENS = 10000;
const OPENAI_MAX_OUTPUT_TOKENS = 10000;

export function availableProviders() {
  const providers = [];
  const openAiEnabled = /^(true|1|yes)$/i.test(String(env.PUBLISHER_V3_OPENAI_ENABLED || "").trim());
  if (String(env.GEMINI_API_KEY || "").trim() && String(env.PUBLISHER_V3_GEMINI_ENABLED || "").trim().toLowerCase() !== "false") {
    providers.push({
      id:"gemini",
      key:"GEMINI_API_KEY",
      model:env.PUBLISHER_V3_GEMINI_MODEL || "gemini-3.8-flash"
    });
  }
  if (String(env.OPENAI_API_KEY || "").trim() && openAiEnabled) {
    providers.push({
      id:"openai",
      key:"OPENAI_API_KEY",
      model:env.PUBLISHER_V3_OPENAI_MODEL || "gpt-6-luna"
    });
  }
  return providers;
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
      signal:AbortSignal.timeout(120000)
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
    signal:AbortSignal.timeout(120000)
  });
  if (!response.ok) throw new Error("openai HTTP " + response.status + ": " + (await response.text()).slice(0,500));
  const data = await response.json();
  const raw = (data.output || [])
    .filter(item=>item.type==="message")
    .flatMap(item=>item.content || [])
    .filter(item=>item.type==="output_text")
    .map(item=>item.text || "")
    .join("");
  if (!raw) {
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
  if (!providers.length) {
    throw new Error("No writing provider is configured: add GEMINI_API_KEY (primary) or enable OpenAI with OPENAI_API_KEY and PUBLISHER_V3_OPENAI_ENABLED=true");
  }

  // Quality retries stay with the provider that wrote the first draft. Initial attempts
  // use Gemini first and fall back to OpenAI only when Gemini is unavailable or fails.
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
        const canFailOver = error => isCapacityError(error) || isQuotaError(error);
        const retryDelay = Math.max(0,Number(env.PUBLISHER_V3_GEMINI_RETRY_DELAY_MS ?? 5000)||0);
        const fallbackModels = String(
          env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS ||
          env.PUBLISHER_V3_GEMINI_FALLBACK_MODEL ||
          "gemini-3.6-flash,gemini-3.5-flash-lite"
        ).split(",").map(model=>model.trim()).filter((model,index,all)=>model && model !== provider.model && all.indexOf(model)===index);
        const modelQueue = [provider.model,...fallbackModels].filter(model=>!unavailableGeminiModels.has(model));
        const modelFailures = [];
        let lastModelError = null;
        let requestLimitReached = false;
        for (const model of modelQueue) {
          const modelProvider = {...provider,model};
          const isPrimary = model === provider.model;
          const maxAttempts = isPrimary ? 2 : 1;
          let modelSucceeded = false;
          for (let attempt=1;attempt<=maxAttempts;attempt++) {
            const callsUsed = Number(globalThis.__vibecriticGeminiCalls || 0);
            if (callsUsed >= MAX_CALLS_PER_PROVIDER_PER_RUN) {
              requestLimitReached = true;
              break;
            }
            const reservation = reserveCall(provider,prompt,Math.min(maxTokens,GEMINI_MAX_OUTPUT_TOKENS));
            providerRequests += 1;
            try {
              result = await generateWithGemini(prompt,modelProvider,maxTokens);
              settleCall(provider,reservation,result,result.response);
              modelSucceeded = true;
              break;
            } catch (error) {
              lastModelError = error;
              const message = String(error?.message||error);
              modelFailures.push(model + ": " + message.slice(0,350));
              if (!canFailOver(error)) throw error;
              // Quota failures are not retried. Capacity failures get one retry
              // only on the primary model; every failed model is remembered.
              if (isQuotaError(error) || (isCapacityError(error) && (!isPrimary || attempt === maxAttempts))) {
                unavailableGeminiModels.set(model,message);
                break;
              }
              if (isCapacityError(error) && attempt < maxAttempts && retryDelay) {
                await new Promise(resolve=>setTimeout(resolve,retryDelay));
              }
            }
          }
          if (modelSucceeded) break;
          if (requestLimitReached) break;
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
        const reservation = reserveCall(provider,prompt,Math.min(maxTokens,provider.id==="openai"?OPENAI_MAX_OUTPUT_TOKENS:10000));
        providerRequests += 1;
        if (provider.id === "groq") result = await generateWithGroq(prompt,provider,maxTokens);
        else if (provider.id === "cloudflare-workers-ai") result = await generateWithCloudflareWorkersAI(prompt,provider,maxTokens);
        else if (provider.id === "openrouter") result = await generateWithOpenRouter(prompt,provider,maxTokens);
        else result = await generateWithOpenAI(prompt,provider,maxTokens);
        settleCall(provider,reservation,result,result.response);
      }
      const {response: providerResponse,...publicResult} = result;
      return { ...publicResult, requests:requests + providerRequests, tokens:tokens + result.tokens };
    } catch (error) {
      requests += Math.max(1,providerRequests);
      tokens += Number(error?.tokens)||0;
      const message = String(error?.message||error);
      if (/HTTP (?:401|402|403|404|408|413|429|5\d\d)|quota|rate limit|budget exhausted|temporarily unavailable/i.test(message)) blockProvider(provider);
      failures.push(provider.id + ": " + message);
      if (providerId && !fallbackOnProviderFailure) break;
    }
  }
  throw new Error("All configured writing providers failed (available: " + providers.map(provider=>provider.id).join(", ") + "): " + failures.join(" | "));
}
