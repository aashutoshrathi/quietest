// Built-in rules mirror T3 Code's packages/shared/src/changedFileKind.ts ("tests" and "mocks" kinds).
const BUILT_IN_RULES = [
  {
    id: "test-files",
    label: "Test files",
    example: "app.test.ts, dialer_test.go, test_api.py, conftest.py, jest.setup.js",
    pattern: String.raw`(\.(test|spec|e2e)\.[^./]+$|_(test|spec)\.[^./]+$|(^|/)test_[^/]+\.py$|(^|/)conftest\.py$|(^|/)(vitest|jest)\.setup\.[^./]+$)`,
    flags: "i",
  },
  {
    id: "test-classes",
    label: "Test classes",
    example: "UserTest.java, CartSpec.kt, ApiTests.cs",
    pattern: String.raw`(Tests?|Spec)\.(java|kt|kts|scala|groovy|cs|php|swift|m)$`,
    flags: "",
  },
  {
    id: "test-folders",
    label: "Test folders",
    example: "tests/, __tests__/, e2e/, cypress/, spec/",
    pattern: String.raw`(^|/)(__tests__|__test__|cypress|e2e|spec|specs|test|tests)/`,
    flags: "i",
  },
  {
    id: "mock-files",
    label: "Mocks, fixtures, stubs, fakes, and snapshots",
    example: "api.mock.ts, user.fixture.json, Button.snap, mocks.ts",
    pattern: String.raw`(\.snap$|\.(mocks?|fixtures?|stubs?|fakes?)\.[^./]+$|(^|/)(mocks?|fixtures?|stubs?|fakes?)([-_.A-Z][^/]*)?$)`,
    flags: "",
  },
  {
    id: "mock-folders",
    label: "Mock and fixture folders",
    example: "__mocks__/, __snapshots__/, fixtures/, testdata/",
    pattern: String.raw`(^|/)(__fixtures__|__mocks__|__snapshots__|fakes|fixture|fixtures|mock|mocks|stubs|testdata)/`,
    flags: "i",
  },
];

const CUSTOM_RULE_FLAGS = "i";
const MAX_PATTERN_LENGTH = 300;
const MAX_PATH_LENGTH = 1000;
const REPO_INPUT = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i;

function isValidCustomRule(rule) {
  return typeof rule?.pattern === "string" && rule.pattern.length <= MAX_PATTERN_LENGTH;
}

function isValidMarkedPath(entry) {
  return (
    typeof entry?.id === "string" &&
    entry.id.length > 0 &&
    typeof entry.path === "string" &&
    entry.path.length > 0 &&
    entry.path.length <= MAX_PATH_LENGTH &&
    entry.path.replace(/\/+$/, "").length > 0 &&
    typeof entry.directory === "boolean" &&
    (entry.repo === undefined || (typeof entry.repo === "string" && entry.repo === normalizeRepo(entry.repo)))
  );
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function markedPathRule(entry) {
  const path = entry.path.replace(/\/+$/, "");
  return {
    ...entry,
    label: `your added ${entry.directory ? "folder" : "file"} "${path}" in ${entry.repo}`,
    pattern: entry.directory ? `^${escapeRegex(path)}(?:/|$)` : `^${escapeRegex(path)}$`,
    flags: CUSTOM_RULE_FLAGS,
  };
}

function normalizeRepo(input) {
  const match = input.trim().match(REPO_INPUT);
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : null;
}

function markedPathsForRepo(markedPaths, repo) {
  return repo ? markedPaths.filter((entry) => entry.repo === repo) : [];
}

function matchesMarkedPath(entry, path, directory) {
  return entry.path.replace(/\/+$/, "") === path && entry.directory === directory;
}

async function updateMarkedPaths(action, entry) {
  const response = await chrome.runtime.sendMessage({ type: "quietest-marked-path", action, entry });
  if (!response?.ok) {
    throw new Error(response?.error ?? "Quietest could not save the path.");
  }
}

async function loadSettings() {
  const stored = await chrome.storage.sync.get([
    "disabledRuleIds",
    "customRules",
    "markedPaths",
    "excludedRepos",
    "muteFormattingByDefault",
  ]);
  return {
    disabledRuleIds: Array.isArray(stored.disabledRuleIds) ? stored.disabledRuleIds : [],
    customRules: Array.isArray(stored.customRules) ? stored.customRules.filter(isValidCustomRule) : [],
    markedPaths: Array.isArray(stored.markedPaths) ? stored.markedPaths.filter(isValidMarkedPath) : [],
    excludedRepos: Array.isArray(stored.excludedRepos) ? stored.excludedRepos.filter((repo) => typeof repo === "string") : [],
    muteFormattingByDefault: stored.muteFormattingByDefault === true,
  };
}

function compileRule(rule) {
  try {
    return { ...rule, regex: new RegExp(rule.pattern, rule.flags) };
  } catch {
    return null;
  }
}

function activeRules(settings, repo) {
  const builtIn = BUILT_IN_RULES.filter((rule) => !settings.disabledRuleIds.includes(rule.id));
  const marked = markedPathsForRepo(settings.markedPaths ?? [], repo)
    .filter((entry) => entry.enabled)
    .map(markedPathRule);
  const custom = settings.customRules
    .filter((rule) => rule.enabled)
    .map((rule) => ({ ...rule, flags: CUSTOM_RULE_FLAGS }));
  return [...builtIn, ...marked, ...custom].map(compileRule).filter(Boolean);
}

function matchingRule(path, rules) {
  return rules.find((rule) => rule.regex.test(path));
}
