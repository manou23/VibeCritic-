import assert from "node:assert/strict";
import { isTrustedOfficialTrailerChannel } from "./official-trailer-channel.mjs";

assert.equal(isTrustedOfficialTrailerChannel("Netflix"), true);
assert.equal(isTrustedOfficialTrailerChannel("Netflix India"), true);
assert.equal(isTrustedOfficialTrailerChannel("X CINEWOW OFFICIAL"), false);
assert.equal(isTrustedOfficialTrailerChannel("Random Studio Official"), false);
assert.equal(isTrustedOfficialTrailerChannel("Rockstar Games"), true);
console.log("Official trailer channel verification tests passed.");
