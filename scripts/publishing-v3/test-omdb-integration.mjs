import assert from "node:assert/strict";
import { fetchOmdbSupplement } from "./sources.mjs";

const fixture = {
  Response:"True",
  Ratings:[
    {Source:"Internet Movie Database",Value:"8.1/10"},
    {Source:"Rotten Tomatoes",Value:"92%"},
    {Source:"Metacritic",Value:"78/100"},
    {Source:"Unrelated source",Value:"5/10"}
  ],
  Awards:"Won 2 Oscars. 15 wins & 30 nominations total.",
  BoxOffice:"$120,000,000",
  Rated:"PG-13"
};

const skippedWithoutKey = await fetchOmdbSupplement("tt1234567", "");
assert.equal(skippedWithoutKey, null, "OMDb must be skipped without a key");

const skippedWithoutImdb = await fetchOmdbSupplement("", "test-key");
assert.equal(skippedWithoutImdb, null, "OMDb must be skipped without an IMDb ID");

let requestedUrl = "";
const success = await fetchOmdbSupplement("tt1234567", "test-key", async url => {
  requestedUrl = url;
  return { ok:true, json:async()=>fixture };
});
assert.ok(requestedUrl.startsWith("https://www.omdbapi.com/"));
assert.ok(requestedUrl.includes("i=tt1234567"));
assert.equal(success.metadata.externalRatings.length, 3);
assert.deepEqual(success.metadata.externalRatings[0], {source:"Internet Movie Database",value:"8.1/10"});
assert.equal(success.metadata.omdbAwards, fixture.Awards);
assert.equal(success.metadata.omdbBoxOffice, fixture.BoxOffice);
assert.equal(success.metadata.omdbRated, fixture.Rated);
assert.equal(Object.hasOwn(success.metadata,"rating"), false, "OMDb ratings must not overwrite the VibeCritic score");
assert.equal(success.source.kind, "catalog-metadata");

const apiRejected = await fetchOmdbSupplement("tt1234567", "test-key", async()=>({
  ok:true, json:async()=>({Response:"False",Error:"Invalid API key!"})
}));
assert.equal(apiRejected, null, "OMDb API-level errors must be ignored");

const networkFailure = await fetchOmdbSupplement("tt1234567", "test-key", async()=> {
  throw new Error("simulated network failure");
});
assert.equal(networkFailure, null, "OMDb network failures must not escape the helper");

const httpFailure = await fetchOmdbSupplement("tt1234567", "test-key", async()=>({ok:false,status:503}));
assert.equal(httpFailure, null, "OMDb HTTP failures must be ignored");

console.log("OMDb integration tests passed (mocked; no API key or network request used).");
