const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function load(file, names) {
  const source = fs.readFileSync(path.join(__dirname, file), "utf8");
  return vm.runInNewContext(`${source}; ({ ${names} })`);
}

const {
  REVIEW_PROMPT_THRESHOLD,
  REVIEW_PROMPT_RECENT_LIMIT,
  REVIEW_PROMPT_URL,
  normalizeReviewPromptState,
  recordReviewPromptPr,
} = load(
  "../src/review-prompt.js",
  "REVIEW_PROMPT_THRESHOLD, REVIEW_PROMPT_RECENT_LIMIT, REVIEW_PROMPT_URL, " +
    "normalizeReviewPromptState, recordReviewPromptPr",
);

const pr = (number) => `/owner/repo/pull/${number}`;
// vm-realm objects fail deepStrictEqual prototype checks; compare via JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));

test("counts each PR once, however often it is re-scanned", () => {
  let state = normalizeReviewPromptState(undefined);
  for (let scan = 0; scan < 5; scan += 1) {
    const result = recordReviewPromptPr(state, pr(1));
    state = result.state;
    assert.equal(result.counted, scan === 0);
    assert.equal(result.shouldShow, false);
  }
  assert.deepEqual(plain(state), { count: 1, recentPrKeys: [pr(1)] });
});

test("A/B/A revisits do not recount either PR", () => {
  let state = normalizeReviewPromptState(undefined);
  for (const key of [pr(1), pr(2), pr(1), pr(2), pr(1)]) {
    state = recordReviewPromptPr(state, key).state;
  }
  assert.equal(state.count, 2);
});

test("prompt becomes eligible exactly at the threshold, and stays eligible", () => {
  let state = normalizeReviewPromptState(undefined);
  for (let number = 1; number <= REVIEW_PROMPT_THRESHOLD; number += 1) {
    const result = recordReviewPromptPr(state, pr(number));
    state = result.state;
    assert.equal(result.counted, true);
    assert.equal(result.shouldShow, number === REVIEW_PROMPT_THRESHOLD, `PR ${number}`);
  }
  // Deferred behind another popover: a re-scan of a counted PR still shows.
  const deferred = recordReviewPromptPr(state, pr(REVIEW_PROMPT_THRESHOLD));
  assert.equal(deferred.counted, false);
  assert.equal(deferred.shouldShow, true);
});

test("recent PR keys are bounded, dropping the oldest", () => {
  let state = normalizeReviewPromptState(undefined);
  const total = REVIEW_PROMPT_RECENT_LIMIT + 5;
  for (let number = 1; number <= total; number += 1) {
    state = recordReviewPromptPr(state, pr(number)).state;
  }
  assert.equal(state.count, total);
  assert.equal(state.recentPrKeys.length, REVIEW_PROMPT_RECENT_LIMIT);
  assert.equal(state.recentPrKeys[0], pr(6));
  assert.equal(state.recentPrKeys.at(-1), pr(total));
});

test("missing or malformed stored state normalizes to a fresh count", () => {
  for (const stored of [undefined, null, {}, { count: "9" }, { count: -3 }, { count: 2.5 }]) {
    assert.deepEqual(plain(normalizeReviewPromptState(stored)), { count: 0, recentPrKeys: [] });
  }
  assert.deepEqual(
    plain(normalizeReviewPromptState({ count: 3, recentPrKeys: [pr(1), pr(1), 42, "", pr(2)] })),
    { count: 3, recentPrKeys: [pr(1), pr(2)] },
  );
  const noKey = recordReviewPromptPr({ count: 4, recentPrKeys: [] }, null);
  assert.equal(noKey.counted, false);
  assert.equal(noKey.state.count, 4);
});

test("review link goes to the store listing's reviews tab", () => {
  assert.equal(
    REVIEW_PROMPT_URL,
    "https://chromewebstore.google.com/detail/jdnknkmpcknkhnelmoofpmdkjijkfmad/reviews",
  );
});
