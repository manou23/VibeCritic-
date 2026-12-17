import assert from "node:assert/strict";
import { providerCooldownUntil, restoreProviderBudget } from "./providers.mjs";

const now = Date.UTC(2026, 11, 17, 10, 0, 0);
const openAiTpm = "openai HTTP 429: Rate limit reached for model on tokens per min (TPM). Please try again in 4h39m4.32s.";
assert.equal(providerCooldownUntil(openAiTpm, now), now + Math.ceil((4*3600 + 39*60 + 4.32)*1000));
assert.equal(providerCooldownUntil("gemini HTTP 429: daily project quota exceeded", now), Date.UTC(2026, 11, 18, 0, 5, 0));
assert.equal(providerCooldownUntil("groq HTTP 503: temporarily unavailable", now), now + 5*60*1000);
assert.equal(providerCooldownUntil("network timeout while calling provider", now), now + 5*60*1000);
assert.equal(providerCooldownUntil("groq HTTP 413: Request too large", now), 0);
assert.equal(providerCooldownUntil("model returned invalid JSON", now), 0);

const rollover = restoreProviderBudget({date:"2026-12-16",providers:{openai:{usedTokens:5000,dailyRequests:3,blockedUntil:now+2*60*60*1000,blockedReason:"TPM retry hint"}}},"2026-12-17",now);
assert.equal(rollover.openai.dailyUsedTokens,0,"daily token usage resets at UTC rollover");
assert.equal(rollover.openai.dailyRequests,0,"daily request usage resets at UTC rollover");
assert.equal(rollover.openai.blocked,true,"an unexpired provider cooldown survives UTC rollover");
assert.equal(rollover.openai.blockedUntil,now+2*60*60*1000);
const sameDay = restoreProviderBudget({date:"2026-12-17",providers:{gemini:{usedTokens:1200,dailyRequests:2,blockedUntil:now-1,blockedReason:"expired"}}},"2026-12-17",now);
assert.equal(sameDay.gemini.dailyUsedTokens,1200);
assert.equal(sameDay.gemini.dailyRequests,2);
assert.equal(sameDay.gemini.blocked,false);

console.log("V3 persisted provider cooldown policy tests passed.");
