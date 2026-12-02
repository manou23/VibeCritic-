import assert from "node:assert/strict";
import { validateScoreEvidence } from "./score-evidence.mjs";
const sources=[{kind:"independent-review",url:"https://example.com/review",extract:"The story and character writing are compelling. The cinematography and visual effects are impressive. The soundtrack and sound design are memorable. The pacing becomes uneven in the final act."}];
const good={
 story:[{sourceUrl:sources[0].url,quote:"The story and character writing are compelling."}],
 visuals:[{sourceUrl:sources[0].url,quote:"The cinematography and visual effects are impressive."}],
 sound:[{sourceUrl:sources[0].url,quote:"The soundtrack and sound design are memorable."}],
 pacing:[{sourceUrl:sources[0].url,quote:"The pacing becomes uneven in the final act."}]
};
assert.equal(validateScoreEvidence(good,sources).ok,true);
assert.equal(validateScoreEvidence({...good,sound:[{sourceUrl:sources[0].url,quote:"The story and character writing are compelling."}]},sources).ok,false);
assert.equal(validateScoreEvidence({...good,visuals:[{sourceUrl:sources[0].url,quote:"The visual spectacle is absolutely outstanding in every possible way."}]},sources).ok,false);
assert.equal(validateScoreEvidence({...good,pacing:[{sourceUrl:"https://example.com/wrong",quote:"The pacing becomes uneven in the final act."}]},sources).ok,false);
console.log("V3 score evidence validation tests passed.");
