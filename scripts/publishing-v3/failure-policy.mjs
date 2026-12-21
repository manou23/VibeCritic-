const CANDIDATE_QUALITY_PATTERNS = [
  /Article needs at least three distinct analysis headings/i,
  /does not clearly help the reader decide whether the work is suitable or worth their time/i,
  /Arabic-first requirement failed/i,
  /duplicate section headings/i,
  /Final verdict and worth-your-time sections/i,
  /Quality lint failed/i,
  /Article is too short/i,
  /Article contains repeated paragraphs/i,
  /Article strengths\/limitations are incomplete/i,
  /Scored review must identify at least two independent critical publishers/i,
  /Scored review must retain two full-text independent critical sources/i
];

const CANDIDATE_EVIDENCE_PATTERNS = [
  /Candidate release date is still in the future/i,
  /Primary catalog description is too thin/i,
  /Independent source is too thin/i,
  /No exact independent encyclopedia match/i,
  /Independent source title mismatch/i,
  /At least two independent HTTPS source domains/i,
  /A scored editorial review requires full-text evidence/i,
  /Evidence overview is too thin/i,
  /No verified official YouTube trailer found/i,
  /Publishing blocked: evidence supports neither/i,
  /Publishing blocked: limited-evidence article is not publishable/i,
  /Publishing blocked: preview requires/i,
  /Publishing blocked: audience rating requires/i
];

const PROVIDER_PATTERNS = [
  /HTTP (?:408|413|425|429|5\d\d)\b/i,
  /quota|rate limit|temporarily unavailable|timeout|timed out|aborted|fetch failed|network error/i,
  /budget exhausted|capacity exhausted|insufficient capacity|output truncated/i,
  /returned an empty\/incomplete response|returned invalid\/incomplete JSON/i,
  /request too large|model not found|provider .* unavailable|All configured writing providers failed|blocked for this run after|Editorial AI review unavailable|Editorial AI review did not return an explicit approval/i,
  /API key.*(?:missing|invalid)|unauthorized|forbidden/i
];

export function classifyPublishingFailure(error) {
  const message = String(error?.message || error || "Unknown V3 publishing failure").slice(0, 1200);
  if (/^Editorial review rejected article\b/i.test(message)) {
    return { kind: "candidate-quality", message, retryable: false };
  }
  if (CANDIDATE_QUALITY_PATTERNS.some(pattern => pattern.test(message))) {
    return { kind: "candidate-quality", message, retryable: false };
  }
  if (CANDIDATE_EVIDENCE_PATTERNS.some(pattern => pattern.test(message))) {
    return { kind: "candidate-evidence", message, retryable: false };
  }
  if (PROVIDER_PATTERNS.some(pattern => pattern.test(message))) {
    return { kind: "provider-deferred", message, retryable: true };
  }
  return { kind: "system-failure", message, retryable: false };
}
