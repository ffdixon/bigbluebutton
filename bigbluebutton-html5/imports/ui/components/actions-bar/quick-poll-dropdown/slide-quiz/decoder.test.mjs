// Run with: node --test imports/ui/components/actions-bar/quick-poll-dropdown/slide-quiz/decoder.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { decodeSlideLinks, getUsableQuestions } from './decoder.ts';

const TEST_LINK = 'https://example.com/challenge#v1.z.1ee0f18d.1of1.TYtLCsIwEECvEmbdE2QjUgIWGhSsuihFQhxIoSQxM0FL6d0lK7N9n3GDd0biOfgBvwwSHm62TsTFeGQxk7BLICQWHAQ7FNfsD9D8pzUiSNC3fuguvXq2p3PXqio4evpgKgkmm9NaKY1sXoYNyA1CLIRAjnBHnwmaatAmFaBMYgfTvk8_';
const PLANETS = [{
  questionText: 'Which planet is closest to the Sun?',
  questionType: 'MULTIPLE_CHOICE',
  questionAnswer: 'Mercury',
  questionMetadata: { options: ['Venus', 'Mercury', 'Mars', 'Earth'] },
}];
const LIMITS = { maxOptions: 5, maxQuestionLength: 500, maxOptionLength: 100 };

const encode = (json, { size = 1800, id } = {}) => {
  const bytes = Buffer.from(json);
  const data = deflateRawSync(bytes).toString('base64url');
  const hash = id ?? createHash('sha256').update(bytes).digest('hex').slice(0, 8);
  const total = Math.ceil(data.length / size);
  return Array.from({ length: total }, (_, i) => `https://example.com/q#v1.z.${hash}.${i + 1}of${total}.${data.slice(i * size, (i + 1) * size)}`);
};
const google = (link) => `https://www.google.com/url?q=${encodeURIComponent(link)}&sa=D&source=editors&ust=1&usg=x`;
const decode = async (links) => {
  const reasons = [];
  return { entries: await decodeSlideLinks(links, (r) => reasons.push(r)), reasons };
};

test('decodes the test link', async () => {
  assert.deepEqual((await decode([TEST_LINK])).entries, PLANETS);
});
test('decodes a link wrapped by Google', async () => {
  assert.deepEqual((await decode([google(TEST_LINK)])).entries, PLANETS);
});
test('counts repeated links once, wrapped or not', async () => {
  assert.deepEqual((await decode([TEST_LINK, TEST_LINK, google(TEST_LINK)])).entries, PLANETS);
});
test('joins parts found out of order', async () => {
  const links = encode(JSON.stringify(PLANETS), { size: 40 });
  assert.ok(links.length > 2);
  assert.deepEqual((await decode([...links].reverse())).entries, PLANETS);
});
test('ignores a quiz with a missing part', async () => {
  const { entries, reasons } = await decode(encode(JSON.stringify(PLANETS), { size: 40 }).slice(1));
  assert.deepEqual(entries, []);
  assert.match(reasons[0], /parts found/);
});
test('ignores a quiz with two values for one part', async () => {
  const links = encode(JSON.stringify(PLANETS), { size: 40 });
  const { entries, reasons } = await decode([...links, `${links[0]}A`]);
  assert.deepEqual(entries, []);
  assert.match(reasons[0], /two different values/);
});
test('ignores altered data', async () => {
  const altered = TEST_LINK.replace('TYtLCsIw', 'TYtLCsIx');
  assert.notEqual(altered, TEST_LINK);
  const { entries, reasons } = await decode([altered]);
  assert.deepEqual(entries, []);
  assert.equal(reasons.length, 1);
});
test('ignores truncated data', async () => {
  assert.deepEqual((await decode([TEST_LINK.slice(0, -20)])).entries, []);
});
test('ignores a wrong id', async () => {
  const { entries, reasons } = await decode(encode(JSON.stringify(PLANETS), { id: '00000000' }));
  assert.deepEqual(entries, []);
  assert.match(reasons[0], /id does not match/);
});
test('takes ordinary links and other values as no quiz, without a report', async () => {
  const links = ['https://example.com/', 'https://example.com/#v1', 'mailto:a@example.com', 'not a link',
    TEST_LINK.replace('https:', 'http:'), TEST_LINK.replace('v1.z', 'v2.z'), TEST_LINK.replace('1of1', '2of1'), 7, null];
  assert.deepEqual(await decode(links), { entries: [], reasons: [] });
  assert.deepEqual(await decode(null), { entries: [], reasons: [] });
});
test('stops at 1 MB of output', async () => {
  const fits = JSON.stringify(['x'.repeat(1024 * 1024 - 4)]);
  assert.equal((await decode(encode(fits))).entries.length, 1);
  const { entries, reasons } = await decode(encode(JSON.stringify(['x'.repeat(1024 * 1024)])));
  assert.deepEqual(entries, []);
  assert.match(reasons[0], /too large/);
});
test('a damaged quiz does not hide a valid one', async () => {
  assert.deepEqual((await decode([...encode('[]', { id: '00000000' }), TEST_LINK])).entries, PLANETS);
});
test('ignores JSON that is invalid or not an array', async () => {
  assert.deepEqual((await decode(encode('{"a":1}'))).entries, []);
  assert.deepEqual((await decode(encode('[1,'))).entries, []);
});

const usable = (change, limits = {}) => getUsableQuestions(
  [{ ...PLANETS[0], ...change }], { ...LIMITS, ...limits },
);
test('labels the options and the answer', () => {
  assert.deepEqual(usable({}), [{
    question: 'Which planet is closest to the Sun?',
    answers: ['A. Venus', 'B. Mercury', 'C. Mars', 'D. Earth'],
    correctAnswer: 'B. Mercury',
  }]);
});
test('replaces line breaks before it compares options', () => {
  const [question] = usable({
    questionText: 'Two\r\nlines?', questionAnswer: 'a\nb', questionMetadata: { options: ['a\nb', 'c'] },
  });
  assert.deepEqual(question, { question: 'Two lines?', answers: ['A. a b', 'B. c'], correctAnswer: 'A. a b' });
  assert.deepEqual(usable({ questionAnswer: 'a b', questionMetadata: { options: ['a\nb', 'a b'] } }), []);
});
test('skips unusable questions', () => {
  [
    { questionType: 'TRUE_FALSE' }, { questionText: ' ' }, { questionText: 5 }, { questionAnswer: 'Pluto' },
    { questionMetadata: null }, { questionMetadata: { options: ['Mercury'] } },
    { questionMetadata: { options: ['Mercury', 'Mercury'] } }, { questionMetadata: { options: ['Mercury', ''] } },
  ].forEach((change) => assert.deepEqual(usable(change), [], JSON.stringify(change)));
  assert.deepEqual(getUsableQuestions([null, 3, 'x'], LIMITS), []);
});
test('applies the limits, counting the label', () => {
  assert.equal(usable({}, { maxOptions: 4 }).length, 1);
  assert.equal(usable({}, { maxOptions: 3 }).length, 0);
  assert.equal(usable({}, { maxQuestionLength: 35 }).length, 1);
  assert.equal(usable({}, { maxQuestionLength: 34 }).length, 0);
  assert.equal(usable({}, { maxOptionLength: 10 }).length, 1);
  assert.equal(usable({}, { maxOptionLength: 9 }).length, 0);
});
