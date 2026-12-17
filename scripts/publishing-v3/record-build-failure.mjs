import { loadState, saveState } from "./store.mjs";
import { deferBuildFailure } from "./core.mjs";

const state = await loadState();
const candidates = Object.values(state.jobs || {}).filter(job =>
  job?.status === "verifying" && job.article && String(job.articlePath || "").trim()
);

if (!candidates.length) {
  console.log("[V3 build recovery] No generated article is awaiting deployment; state unchanged.");
} else {
  if (candidates.length > 1) {
    throw new Error("Build recovery is ambiguous: more than one generated article is awaiting deployment.");
  }
  const job = candidates[0];
  const result = deferBuildFailure(job, {
    message: "Production review validation/build failed after V3 generated the article; the article file was not committed."
  });
  await saveState(state);
  const note = "[V3 build recovery] " + job.key + ": " + result.status +
    " after build failure " + result.attempts +
    (result.nextAttemptAt ? "; retry after " + result.nextAttemptAt : "; retry limit reached") + ".";
  console.log(note);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import("node:fs/promises");
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, note + "\n");
  }
}
