export function selectEditorialReviewers(providers, authorProviderId) {
  return (providers || []).filter(provider => provider?.id && provider.id !== authorProviderId);
}

function isApproved(review) {
  return review?.approved === true &&
    Number(review.score) >= 7 &&
    review.factualRisk !== "high" &&
    review.repetition !== "high" &&
    review.exaggeration !== "high";
}

export function assessEditorialTeam(reviews) {
  if (!Array.isArray(reviews) || reviews.length === 0) {
    throw new Error("Editorial team requires at least one independent reviewer");
  }
  const approved = reviews.every(item => isApproved(item.review));
  const needsRevision = reviews.some(item =>
    !isApproved(item.review) || (item.review.issues || []).length > 0
  );
  return { approved, needsRevision };
}

export function buildTeamRevisionPrompt(originalPrompt, article, reviews) {
  const feedback = (reviews || []).map(item => ({
    provider:item.provider,
    score:item.review?.score,
    approved:item.review?.approved,
    factualRisk:item.review?.factualRisk,
    repetition:item.review?.repetition,
    exaggeration:item.review?.exaggeration,
    issues:item.review?.issues || [],
    notes:item.review?.notes || ""
  }));
  return [
    originalPrompt,
    "هذه ليست مسودة جديدة منفصلة؛ هذه جولة تحرير ثانية على المقال الحالي بعد مراجعة مستقلة من فريق VibeCritic.",
    "عالج كل ملاحظة مدعومة بالأدلة، وصحح الوقائع والتناقضات والتكرار والفجوات الجوهرية. لا تنفذ اقتراحاً يتعارض مع ملف الأدلة، ولا تضف حقيقة أو تجربة أو درجة غير موثقة. إذا كانت الملاحظة غير مدعومة، حافظ على الدقة ولا تختلق بديلاً.",
    "حافظ على نوع المقال وقيوده ودرجات المحاور التي يمكن للأدلة دعمها. أعد JSON كاملاً بالمفاتيح والبنية نفسها المطلوبة في المسودة الأصلية.",
    "ملاحظات المراجعين المستقلين: " + JSON.stringify(feedback),
    "المقال المطلوب تحريره: " + JSON.stringify({
      headline:article.headline, summary:article.summary, verdict:article.verdict,
      body:article.body, scores:article.scores, pros:article.pros, cons:article.cons
    })
  ].join("\n\n");
}

export function teamRejectionMessage(reviews) {
  const details = (reviews || []).map(item => {
    const issues = (item.review?.issues || []).slice(0,4).join("؛ ");
    return item.provider + ": " + (issues || item.review?.notes || "لم يجتز معيار الاعتماد");
  });
  return "Editorial team rejected the article after final review: " + details.join(" | ");
}
