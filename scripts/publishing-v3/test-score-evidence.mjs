import assert from "node:assert/strict";
import { validateScoreEvidence } from "./score-evidence.mjs";
const sources=[{kind:"independent-review",url:"https://example.com/review",extract:"the story and character writing are compelling, with layered motivations and a clear emotional arc. the cinematography and visual effects are impressive, creating a distinctive and coherent visual style. the soundtrack and sound design are memorable, while the audio mix remains clear throughout. the pacing becomes uneven in the final act, where several scenes linger longer than needed."}];
const good={
 story:[{sourceUrl:sources[0].url,quote:"the story and character writing are compelling, with layered motivations and a clear emotional arc."}],
 visuals:[{sourceUrl:sources[0].url,quote:"the cinematography and visual effects are impressive, creating a distinctive and coherent visual style."}],
 sound:[{sourceUrl:sources[0].url,quote:"the soundtrack and sound design are memorable, while the audio mix remains clear throughout."}],
 pacing:[{sourceUrl:sources[0].url,quote:"the pacing becomes uneven in the final act, where several scenes linger longer than needed."}]
};
assert.equal(validateScoreEvidence(good,sources).ok,true);
assert.equal(validateScoreEvidence({...good,sound:[{sourceUrl:sources[0].url,quote:"The story and character writing are compelling."}]},sources).ok,false);
assert.equal(validateScoreEvidence({...good,visuals:[{sourceUrl:sources[0].url,quote:"The visual spectacle is absolutely outstanding in every possible way."}]},sources).ok,false);
assert.equal(validateScoreEvidence({...good,pacing:[{sourceUrl:"https://example.com/wrong",quote:"The pacing becomes uneven in the final act."}]},sources).ok,false);
console.log("V3 score evidence validation tests passed.");
