import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const runnerPath = path.resolve("scripts/publishing-v3/isolated-generation.mjs");
const source = fs.readFileSync(runnerPath, "utf8");

assert.match(source, /V3_ISOLATED_CONFIRM_OPENAI !== "YES"/, "generation must require explicit cost confirmation");
assert.ok(source.indexOf("V3_ISOLATED_CONFIRM_OPENAI !== \"YES\"") < source.indexOf("collectEvidence(candidate)"), "confirmation must happen before external evidence collection");
assert.match(source, /evidence\.reviewReadiness !== "review"/, "generation must reject audience-only, preview and limited evidence");
assert.match(source, /renderMarkdown\(generated\.article\)/, "the isolated runner should render a review artifact for inspection");
assert.doesNotMatch(source, /publishArticle\s*\(/, "the isolated runner must never publish");
assert.doesNotMatch(source, /saveState\s*\(|loadState\s*\(|withRunLock\s*\(/, "the isolated runner must never touch V3 state or production locks");
assert.match(source, /src\/content\/reviews/, "the isolated runner must protect the production review directory");
assert.match(source, /data\/publisher-v3-state\.json/, "the isolated runner must protect the production state file");

console.log("V3 isolated generation safety tests passed.");
