import assert from "node:assert/strict";
import { classifyPublishingFailure } from "./failure-policy.mjs";

const cases = [
  ["candidate-quality", "Editorial copy validation failed: Article does not clearly help the reader decide whether the work is suitable or worth their time"],
  ["candidate-quality", "Article needs at least three distinct analysis headings"],
  ["candidate-quality", "Quality lint failed: repeated claims"],
  ["candidate-evidence", "No exact independent encyclopedia match for Example"],
  ["candidate-evidence", "No verified official YouTube trailer found for Example"],
  ["provider-deferred", "openai HTTP 429: rate_limit_exceeded"],
  ["provider-deferred", "gemini request timed out"],
  ["provider-deferred", "groq output truncated at token limit (finish_reason=length)"],
  ["provider-deferred", "openrouter free quota unavailable"],
  ["provider-deferred", "All configured writing providers failed (available: openai, gemini, groq, openrouter)"],
  ["provider-deferred", "Editorial AI review unavailable; publishing deferred: Gemini editorial review timed out"],
  ["provider-deferred", "Editorial AI review did not return an explicit approval; publishing deferred"],
  ["system-failure", "TypeError: Cannot read properties of undefined"]
];

for (const [expected, message] of cases) {
  const result = classifyPublishingFailure(new Error(message));
  assert.equal(result.kind, expected, message);
}
console.log("V3 failure policy tests passed.");
