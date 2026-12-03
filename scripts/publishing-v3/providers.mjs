import { parseJsonResponse } from "../review-json.mjs";

const env = process.env;
const OPENAI_MAX_CALLS_PER_RUN = 2;
const GEMINI_MAX_CALLS_PER_RUN = 2;
const OPENAI_MAX_OUTPUT_TOKENS = 10000;
const TRANSIENT_HTTP_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export function availableProviders() {
  const providers = [];
  if (env.OPENAI_API_KEY && env.PUBLISHER_V3_OPENAI_ENABLED === "true") {
    providers.push({ id:"openai", model:env.PUBLISHER_V3_OPENAI_MODEL || "gpt-6-luna" });
  }
  if (env.GEMINI_API_KEY) {
    providers.push({ id:"gemini", model:env.PUBLISHER_V3_GEMINI_MODEL || env.PUBLISHER_V3_GEMINI_REVIEW_MODEL || "gemini-3.8-flash" });
  }
  return providers;
}

function transientError(error) {
  return TRANSIENT_HTTP_STATUSES.has(Number(error?.status)) ||
    ["TimeoutError", "AbortError", "TypeError"].includes(error?.name);
}

async function requestOpenAI(prompt, provider, maxOutputTokens) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method:"POST",
    headers:{ "content-type":"application/json", authorization:"Bearer " + env.OPENAI_API_KEY },
    body:JSON.stringify({
      model:provider.model,
      input:[
        { role:"system", content:[{type:"input_text",text:"أنت محرر نقدي عربي دقيق. أعد JSON صالحاً فقط ولا تختلق معلومات."}] },
        { role:"user", content:[{type:"input_text",text:prompt}] }
      ],
      max_output_tokens:maxOutputTokens,
      text:{format:{type:"json_object"}}
    }),
    signal:AbortSignal.timeout(120000)
  });
  if (!response.ok) {
    const error = new Error("openai HTTP " + response.status + ": " + (await response.text()).slice(0,500));
    error.status = response.status;
    throw error;
  }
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
  const value = parseJsonResponse(raw);
  const usage = data.usage || {};
  return {
    value, provider:"openai",
    tokens:Number(usage.total_tokens) || (Number(usage.input_tokens||0)+Number(usage.output_tokens||0)),
    requests:1
  };
}

async function requestGemini(prompt, provider, maxOutputTokens) {
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(provider.model) + ":generateContent", {
    method:"POST",
    headers:{ "content-type":"application/json", "x-goog-api-key":env.GEMINI_API_KEY },
    body:JSON.stringify({
      contents:[{role:"user",parts:[{text:"أنت محرر نقدي عربي دقيق. أعد JSON صالحاً فقط ولا تختلق معلومات.\n\n" + prompt}]}],
      generationConfig:{temperature:0.2,responseMimeType:"application/json",maxOutputTokens}
    }),
    signal:AbortSignal.timeout(120000)
  });
  if (!response.ok) {
    const error = new Error("gemini HTTP " + response.status + ": " + (await response.text()).slice(0,500));
    error.status = response.status;
    throw error;
  }
  const data = await response.json();
  const candidate = data.candidates?.[0];
  const raw = (candidate?.content?.parts || []).map(part=>part.text || "").join("");
  if (!raw || candidate?.finishReason === "MAX_TOKENS") {
    throw new Error("gemini returned an empty or incomplete response (" + (candidate?.finishReason || "no text") + ")");
  }
  const value = parseJsonResponse(raw);
  const usage = data.usageMetadata || {};
  return {
    value, provider:"gemini",
    tokens:(Number(usage.promptTokenCount)||0)+(Number(usage.candidatesTokenCount)||0),
    requests:1
  };
}

async function callProvider(prompt, provider, maxOutputTokens) {
  if (provider.id === "openai") {
    const calls = Number(globalThis.__vibecriticOpenAICalls || 0);
    if (calls >= OPENAI_MAX_CALLS_PER_RUN) throw new Error("OpenAI per-run request limit reached (" + OPENAI_MAX_CALLS_PER_RUN + ")");
    globalThis.__vibecriticOpenAICalls = calls + 1;
    return requestOpenAI(prompt, provider, maxOutputTokens);
  }
  const calls = Number(globalThis.__vibecriticGeminiCalls || 0);
  if (calls >= GEMINI_MAX_CALLS_PER_RUN) throw new Error("Gemini per-run generation limit reached (" + GEMINI_MAX_CALLS_PER_RUN + ")");
  globalThis.__vibecriticGeminiCalls = calls + 1;
  return requestGemini(prompt, provider, maxOutputTokens);
}

export async function generateJson(prompt, { providerId, skipProviderId, maxTokens = 10000, retryGeminiTransient = true } = {}) {
  // Keep the historical retry contract: skipProviderId is advisory metadata,
  // not a hard exclusion. Provider order remains OpenAI first, Gemini second.
  const candidates = availableProviders().filter(provider => !providerId || provider.id === providerId);
  if (!candidates.length) {
    throw new Error("OpenAI is not configured: add OPENAI_API_KEY and enable PUBLISHER_V3_OPENAI_ENABLED; Gemini fallback also requires GEMINI_API_KEY.");
  }

  const maxOutputTokens = Math.min(maxTokens, OPENAI_MAX_OUTPUT_TOKENS);
  const callsBefore = {
    openai:Number(globalThis.__vibecriticOpenAICalls || 0),
    gemini:Number(globalThis.__vibecriticGeminiCalls || 0)
  };
  const requestsUsed = () =>
    Math.max(0,Number(globalThis.__vibecriticOpenAICalls || 0)-callsBefore.openai) +
    Math.max(0,Number(globalThis.__vibecriticGeminiCalls || 0)-callsBefore.gemini);
  let lastError;
  for (let index = 0; index < candidates.length; index++) {
    const provider = candidates[index];
    let geminiRetries = 0;
    while (true) {
      try {
        const result = await callProvider(prompt, provider, maxOutputTokens);
        return { ...result, requests:requestsUsed(), fallbackUsed:provider.id !== candidates[0].id };
      } catch (error) {
        lastError = error;
        // Gemini can itself return temporary 503/429 overload responses. Retry
        // it once within the existing per-run Gemini request budget.
        const canRetryGemini = retryGeminiTransient &&
          provider.id === "gemini" &&
          geminiRetries < 1 &&
          transientError(error) &&
          Number(globalThis.__vibecriticGeminiCalls || 0) < GEMINI_MAX_CALLS_PER_RUN;
        if (canRetryGemini) {
          geminiRetries++;
          await new Promise(resolve => setTimeout(resolve, 1000));
          continue;
        }
        const hasFallback = index < candidates.length - 1;
        if (!hasFallback || !transientError(error)) {
          error.requests = requestsUsed();
          throw error;
        }
        // Only transient provider failures trigger a provider switch.
        // Authentication, invalid requests and content/JSON errors remain visible failures.
        break;
      }
    }
  }
  if (lastError) lastError.requests = requestsUsed();
  throw lastError || new Error("V3 generation failed without a provider response");
}
