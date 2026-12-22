import assert from "node:assert/strict";

const originalFetch = globalThis.fetch;
process.env.GEMINI_API_KEY = "test-gemini-timeout-key";
process.env.OPENAI_API_KEY = "";
process.env.GROQ_API_KEY = "";
process.env.CF_WORKERS_AI_API_TOKEN = "";
process.env.CF_AI_GATEWAY_ACCOUNT_ID = "";
process.env.OPENROUTER_API_KEY = "";
process.env.PUBLISHER_V3_OPENAI_ENABLED = "false";
process.env.PUBLISHER_V3_GEMINI_ENABLED = "true";
process.env.PUBLISHER_V3_RESOURCE_BUDGET_ENABLED = "false";
process.env.PUBLISHER_V3_GEMINI_MODEL = "gemini-timeout-primary-test";
process.env.PUBLISHER_V3_GEMINI_FALLBACK_MODELS = "gemini-timeout-fallback-test";
globalThis.__vibecriticGeminiCalls = 0;

const calledModels = [];
globalThis.fetch = async url => {
  const model = String(url).split("/models/")[1]?.split(":")[0] || "";
  calledModels.push(model);
  if (model === "gemini-timeout-primary-test") {
    throw new DOMException("simulated provider timeout", "TimeoutError");
  }
  if (model === "gemini-timeout-fallback-test") {
    return {
      ok: true,
      json: async () => ({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"writer":"fallback-model"}' }] } }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8 }
      })
    };
  }
  throw new Error("Unexpected model: " + model);
};

const providers = await import("./providers.mjs?timeout-fallback-regression");
const result = await providers.generateJson("test prompt", { maxTokens: 6000 });
assert.equal(result.provider, "gemini");
assert.equal(result.model, "gemini-timeout-fallback-test");
assert.deepEqual(result.value, { writer: "fallback-model" });
assert.equal(result.requests, 2);
assert.deepEqual(calledModels, ["gemini-timeout-primary-test", "gemini-timeout-fallback-test"]);

globalThis.fetch = originalFetch;
console.log("V3 Gemini timeout fallback regression test passed.");
