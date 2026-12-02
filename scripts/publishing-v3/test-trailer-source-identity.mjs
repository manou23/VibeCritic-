import assert from "node:assert/strict";
import { isTrustedOfficialTrailerChannel } from "./trailer-source-identity.mjs";

assert.equal(isTrustedOfficialTrailerChannel("Netflix"), true);
assert.equal(isTrustedOfficialTrailerChannel("Netflix India"), true);
assert.equal(isTrustedOfficialTrailerChannel("Warner Bros. Pictures"), true);
assert.equal(isTrustedOfficialTrailerChannel("PlayStation"), true);
assert.equal(isTrustedOfficialTrailerChannel("X CINEWOW OFFICIAL"), false);
assert.equal(isTrustedOfficialTrailerChannel("Movie Trailers Official"), false);
assert.equal(isTrustedOfficialTrailerChannel("The Official Fan Channel"), false);
assert.equal(isTrustedOfficialTrailerChannel(""), false);
console.log("V3 trailer source identity tests passed.");
