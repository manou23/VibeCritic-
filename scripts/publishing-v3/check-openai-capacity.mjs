// Isolated, low-token OpenAI capacity probe. Never writes article content or changes V3 settings.
const apiKey = String(process.env.OPENAI_API_KEY || "").trim();
const model = String(process.env.PUBLISHER_V3_OPENAI_MODEL || "gpt-6-luna").trim();
if (!apiKey) {
  console.error("OPENAI_PROBE_RESULT=missing_secret");
  process.exit(2);
}

const startedAt = new Date().toISOString();
let response;
try {
  response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + apiKey
    },
    body: JSON.stringify({
      model,
      input: "Reply with OK.",
      max_output_tokens: 16
    }),
    signal: AbortSignal.timeout(30000)
  });
} catch (error) {
  console.error("OPENAI_PROBE_RESULT=network_error");
  console.error("DETAIL=" + String(error?.message || error).slice(0, 180));
  process.exit(3);
}

const remainingTokens = response.headers.get("x-ratelimit-remaining-tokens");
const remainingRequests = response.headers.get("x-ratelimit-remaining-requests");
const resetTokens = response.headers.get("x-ratelimit-reset-tokens");
const resetRequests = response.headers.get("x-ratelimit-reset-requests");
console.log("MODEL=" + model);
console.log("CHECKED_AT=" + startedAt);
console.log("HTTP_STATUS=" + response.status);
if (remainingTokens !== null) console.log("RATE_LIMIT_REMAINING_TOKENS=" + remainingTokens);
if (remainingRequests !== null) console.log("RATE_LIMIT_REMAINING_REQUESTS=" + remainingRequests);
if (resetTokens !== null) console.log("RATE_LIMIT_RESET_TOKENS=" + resetTokens);
if (resetRequests !== null) console.log("RATE_LIMIT_RESET_REQUESTS=" + resetRequests);

let payload = {};
try { payload = await response.json(); } catch {}
if (response.ok) {
  console.log("OPENAI_PROBE_RESULT=available");
  console.log("RESPONSE_ID=" + String(payload.id || "not_returned"));
  console.log("INPUT_TOKENS=" + String(payload.usage?.input_tokens ?? "not_reported"));
  console.log("OUTPUT_TOKENS=" + String(payload.usage?.output_tokens ?? "not_reported"));
  process.exit(0);
}

const error = payload?.error || {};
const code = String(error.code || error.type || "unknown");
const message = String(error.message || "No error message returned").replace(/\s+/g, " ").slice(0, 300);
console.error("ERROR_CODE=" + code);
console.error("ERROR_MESSAGE=" + message);
if (response.status === 429) {
  console.error("OPENAI_PROBE_RESULT=rate_limited");
} else if (response.status === 401) {
  console.error("OPENAI_PROBE_RESULT=invalid_or_revoked_key");
} else if (response.status === 403) {
  console.error("OPENAI_PROBE_RESULT=access_or_billing_restriction");
} else if (response.status === 404) {
  console.error("OPENAI_PROBE_RESULT=model_unavailable");
} else {
  console.error("OPENAI_PROBE_RESULT=api_error");
}
process.exit(1);
