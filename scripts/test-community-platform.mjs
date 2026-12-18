import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, validEmail, validUsername, validSlug, digest, passwordHash, sameOrigin } from '../functions/api/community/_shared.js';

test('username validation is intentionally conservative', () => {
  assert.equal(validUsername('Mesut_23'), true);
  assert.equal(validUsername('ab'), false);
  assert.equal(validUsername('name with spaces'), false);
  assert.equal(validUsername('name<script>'), false);
});
test('email and review slug validation reject malformed values', () => {
  assert.equal(validEmail('critic@example.com'), true);
  assert.equal(validEmail('not-an-email'), false);
  assert.equal(validSlug('movie-the-example-2026'), true);
  assert.equal(validSlug('../admin'), false);
  assert.equal(validSlug(''), false);
});
test('cleanText removes control characters and enforces length', () => {
  assert.equal(cleanText(' hello\n\u0000 world ', 20), 'hello world');
  assert.equal(cleanText('abcdef', 3), 'abc');
});
test('password hashing uses salt and is deterministic for the same salt', async () => {
  const first = await passwordHash('correct horse 2026', 'salt-one');
  const repeated = await passwordHash('correct horse 2026', 'salt-one');
  const otherSalt = await passwordHash('correct horse 2026', 'salt-two');
  assert.equal(first, repeated);
  assert.notEqual(first, otherSalt);
  assert.equal(first.length, 64);
});
test('opaque session tokens are stored as one-way digests', async () => {
  const token = 'a'.repeat(64);
  assert.equal(await digest(token), await digest(token));
  assert.notEqual(await digest(token), token);
});
test('state-changing requests require same-origin browser context', () => {
  const same = new Request('https://vibecritic.pages.dev/api/community/login', { method: 'POST', headers: { Origin: 'https://vibecritic.pages.dev', 'Sec-Fetch-Site': 'same-origin' } });
  const cross = new Request('https://vibecritic.pages.dev/api/community/login', { method: 'POST', headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } });
  const missing = new Request('https://vibecritic.pages.dev/api/community/login', { method: 'POST' });
  assert.equal(sameOrigin(same), true);
  assert.equal(sameOrigin(cross), false);
  assert.equal(sameOrigin(missing), false);
});
