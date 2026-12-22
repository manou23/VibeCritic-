import assert from "node:assert/strict";
import { hasCriticalSourceMismatchIssue } from "./editorial-reviewer.mjs";

assert.equal(hasCriticalSourceMismatchIssue(["قائمة المصادر تتضمن مراجعات غير متعلقة بالمسلسل"]),true,
  "An explicit Arabic warning about unrelated reviews must block publication");
assert.equal(hasCriticalSourceMismatchIssue(["Some reviews refer to a different film"]),true,
  "An explicit English warning about a different work must block publication");
assert.equal(hasCriticalSourceMismatchIssue(["مراجعتان تختلفان في تقدير الإيقاع"]),false,
  "Legitimate differences of critical opinion must not block publication");
assert.equal(hasCriticalSourceMismatchIssue(["The article has limited independent coverage"]),false,
  "A transparent evidence limitation is not itself an identity mismatch");
assert.equal(hasCriticalSourceMismatchIssue([]),false);
console.log("V3 editorial source mismatch gate tests passed.");
