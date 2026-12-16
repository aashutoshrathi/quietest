// One-time Chrome Web Store review prompt, shown after Quietest has hidden
// test files on enough pull requests for the user to have an opinion.
//
// State shape (chrome.storage.local): { count, recentPrKeys }
// - count: pull requests where at least one test file was hidden.
// - recentPrKeys: the most recent counted PR keys ("/owner/repo/pull/123"),
//   bounded so re-renders, tab switches, and A/B/A revisits don't recount,
//   without keeping a browsing history. Keys stay on this device; only the
//   "prompt already shown" flag syncs (see content.js), so the prompt shows
//   once across devices but private repo names never leave the machine.
const REVIEW_PROMPT_THRESHOLD = 10;
const REVIEW_PROMPT_RECENT_LIMIT = 20;
const REVIEW_PROMPT_URL =
  "https://chromewebstore.google.com/detail/jdnknkmpcknkhnelmoofpmdkjijkfmad/reviews";

function normalizeReviewPromptState(stored) {
  const count =
    Number.isSafeInteger(stored?.count) && stored.count > 0 ? stored.count : 0;
  const recentPrKeys = Array.isArray(stored?.recentPrKeys)
    ? [...new Set(stored.recentPrKeys.filter((key) => typeof key === "string" && key))]
        .slice(-REVIEW_PROMPT_RECENT_LIMIT)
    : [];
  return { count, recentPrKeys };
}

// Records a PR where test files were hidden. Returns the next state, whether
// this PR was newly counted, and whether the prompt may be shown now
// (count at or past the threshold; the caller owns the once-ever flag, so a
// prompt deferred behind another popover can still show on a later scan).
function recordReviewPromptPr(state, prKey) {
  const current = normalizeReviewPromptState(state);
  if (!prKey || current.recentPrKeys.includes(prKey)) {
    return {
      state: current,
      counted: false,
      shouldShow: current.count >= REVIEW_PROMPT_THRESHOLD,
    };
  }
  const next = {
    count: current.count + 1,
    recentPrKeys: [...current.recentPrKeys, prKey].slice(-REVIEW_PROMPT_RECENT_LIMIT),
  };
  return {
    state: next,
    counted: true,
    shouldShow: next.count >= REVIEW_PROMPT_THRESHOLD,
  };
}
