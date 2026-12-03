const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function load(file, names) {
  const source = fs.readFileSync(path.join(__dirname, file), "utf8");
  return vm.runInNewContext(`${source}; ({ ${names} })`);
}

const { classifyChangedFile } = load("t3ChangedFileKind.js", "classifyChangedFile");
const { BUILT_IN_RULES, activeRules, matchingRule, normalizeRepo } = load(
  "../src/rules.js",
  "BUILT_IN_RULES, activeRules, matchingRule, normalizeRepo",
);

const defaults = { disabledRuleIds: [], customRules: [], markedPaths: [] };
const isHidden = (file, settings, repo) => Boolean(matchingRule(file, activeRules(settings, repo)));

const DIRS = ["", "src/", "Tests/", "src/__tests__/", "e2e/", "fixtures/", "testdata/", "lib/mocks/", "spec/models/", "src/specs.d/", "contest/", "latest/"];
const NAMES = [
  "app.ts", "app.test.ts", "app.spec.tsx", "app.e2e.js", "app_test.go", "app_spec.rb", "test_api.py", "test_api.rb",
  "conftest.py", "jest.setup.js", "vitest.setup.ts", "UserTest.java", "UserTests.cs", "CartSpec.kt", "Latest.java",
  "usertest.java", "Button.snap", "api.mock.ts", "api.mocks.ts", "user.fixture.json", "db.stub.go", "clock.fake.ts",
  "mocks.ts", "mock", "mockery.ts", "MockServer.ts", "mock-server.ts", "fixtures_A.json", "README.md", "contest.py",
  "a.test.dir.ts", "testing.ts", "spec.ts",
];

test("matches T3 Code's classifier for tests and mocks", () => {
  for (const dir of DIRS) {
    for (const name of NAMES) {
      const file = `${dir}${name}`;
      const kind = classifyChangedFile(file);
      if (kind === "generated") {
        continue;
      }
      assert.equal(isHidden(file, defaults), kind === "tests" || kind === "mocks", file);
    }
  }
});

test("hides generated files inside test folders, unlike T3 Code", () => {
  assert.equal(classifyChangedFile("test/fixtures/bun.lock"), "generated");
  assert.equal(isHidden("test/fixtures/bun.lock", defaults), true);
  assert.equal(isHidden("bun.lock", defaults), false);
});

test("skips disabled built-in rules", () => {
  assert.equal(isHidden("tests/helpers.ts", defaults), true);
  assert.equal(isHidden("tests/helpers.ts", { ...defaults, disabledRuleIds: ["test-folders"] }), false);
  assert.equal(BUILT_IN_RULES.length, 5);
});

test("applies enabled custom rules, ignoring case", () => {
  const settings = {
    disabledRuleIds: [],
    customRules: [
      { id: "a", pattern: "\\.stories\\.tsx$", enabled: true },
      { id: "b", pattern: "^docs/", enabled: false },
    ],
  };
  assert.equal(isHidden("src/Button.STORIES.tsx", settings), true);
  assert.equal(isHidden("docs/intro.md", settings), false);
});

test("matches marked files and folders only in the repository that added them", () => {
  const repo = "owner/repo";
  const settings = {
    ...defaults,
    markedPaths: [
      { id: "file", repo, path: "src/Button.[old].tsx", directory: false, enabled: true },
      { id: "folder", repo, path: "src/legacy", directory: true, enabled: true },
      { id: "disabled", repo, path: "docs", directory: true, enabled: false },
      { id: "unscoped", path: "src/old.ts", directory: false, enabled: true },
    ],
  };
  assert.equal(isHidden("src/Button.[old].tsx", settings, repo), true);
  assert.equal(isHidden("SRC/BUTTON.[OLD].TSX", settings, repo), true);
  assert.equal(isHidden("src/Button.[old].tsx.map", settings, repo), false);
  assert.equal(isHidden("other/src/Button.[old].tsx", settings, repo), false);
  assert.equal(isHidden("src/legacy", settings, repo), true);
  assert.equal(isHidden("src/legacy/api.ts", settings, repo), true);
  assert.equal(isHidden("src/legacy-other/api.ts", settings, repo), false);
  assert.equal(isHidden("docs/intro.md", settings, repo), false);
  assert.equal(isHidden("src/old.ts", settings, repo), false);
  assert.equal(isHidden("src/old.ts", settings), false);
  assert.equal(isHidden("src/Button.[old].tsx", settings, "owner/another"), false);
  assert.equal(isHidden("src/legacy/api.ts", settings, "owner/another"), false);
  assert.equal(isHidden("src/legacy/api.ts", settings), false);
  assert.equal(isHidden("src/app.test.ts", settings, "owner/another"), true);
});

test("serializes additions across tabs, re-enabling paths only in their own repository", async () => {
  const original = { id: "a", repo: "owner/first", path: "src/config.ts", directory: false, enabled: false };
  const legacy = { id: "b", path: original.path, directory: false, enabled: true };
  const stored = { markedPaths: [original, legacy] };
  let onMessage;
  const chrome = {
    action: { onClicked: { addListener() {} } },
    runtime: { onMessage: { addListener(listener) { onMessage = listener; } } },
    storage: { sync: {
      get: async () => structuredClone(stored),
      set: async (changes) => Object.assign(stored, structuredClone(changes)),
    } },
  };
  const source = (file) => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
  const context = vm.createContext({ chrome, importScripts: (file) => vm.runInContext(source(file), context) });
  vm.runInContext(source("background.js"), context);
  const update = (action, entry) => new Promise((resolve) =>
    onMessage({ type: "quietest-marked-path", action, entry }, {}, resolve),
  );
  const second = { ...original, id: "c", repo: "owner/second", enabled: true };
  const results = await Promise.all([
    update("add", second),
    update("add", { ...original, id: "d", enabled: true }),
    update("add", { ...second, id: "e" }),
  ]);
  assert.ok(results.every((result) => result.ok));
  assert.deepEqual(stored.markedPaths, [{ ...original, enabled: true }, legacy, second]);
  assert.ok((await update("toggle", { id: second.id, enabled: false })).ok);
  assert.ok((await update("delete", { id: legacy.id })).ok);
  assert.deepEqual(stored.markedPaths, [{ ...original, enabled: true }, { ...second, enabled: false }]);
});

test("skips invalid stored regexes instead of failing", () => {
  const settings = {
    disabledRuleIds: [],
    customRules: [
      { id: "a", pattern: "([a-", enabled: true },
      { id: "b", pattern: "^docs/", enabled: true },
    ],
  };
  assert.equal(isHidden("docs/intro.md", settings), true);
  assert.equal(isHidden("src/app.test.ts", settings), true);
});

test("loads broken stored settings as empty", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/rules.js"), "utf8");
  const stored = {
    disabledRuleIds: "test-files",
    customRules: [{ id: "a", pattern: "x".repeat(301), enabled: true }, { id: "b", enabled: true }, null, { id: "c", pattern: "^docs/", enabled: true }],
    markedPaths: [{ id: "a", path: "", directory: false }, { id: "b", path: "src", directory: "yes" }, null, { id: "c", path: "src/legacy", directory: true, enabled: true }],
    excludedRepos: ["owner/repo", null, 7],
  };
  const chrome = { storage: { sync: { get: async () => stored } } };
  const { loadSettings } = vm.runInNewContext(`${source}; ({ loadSettings })`, { chrome });
  const settings = await loadSettings();
  assert.equal(settings.disabledRuleIds.length, 0);
  assert.deepEqual(settings.customRules.map((rule) => rule.id), ["c"]);
  assert.deepEqual(settings.markedPaths.map((entry) => entry.id), ["c"]);
  assert.deepEqual([...settings.excludedRepos], ["owner/repo"]);
});

test("loads the mute formatting default and leaves the intro flag out", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/rules.js"), "utf8");
  const settingsFor = async (stored) => {
    const chrome = { storage: { sync: { get: async () => stored } } };
    const { loadSettings } = vm.runInNewContext(`${source}; ({ loadSettings })`, { chrome });
    return loadSettings();
  };
  assert.equal((await settingsFor({})).muteFormattingByDefault, false);
  const settings = await settingsFor({ muteFormattingByDefault: true, trueDiffIntroSeen: true });
  assert.equal(settings.muteFormattingByDefault, true);
  assert.equal("trueDiffIntroSeen" in settings, false);
});

test("reads a repository from owner/repo or a GitHub URL", () => {
  assert.equal(normalizeRepo(" Owner/Repo "), "owner/repo");
  assert.equal(normalizeRepo("owner/my.repo-name"), "owner/my.repo-name");
  assert.equal(normalizeRepo("https://github.com/Owner/Repo"), "owner/repo");
  assert.equal(normalizeRepo("https://github.com/owner/repo/pull/12/files#diff-abc"), "owner/repo");
  assert.equal(normalizeRepo("github.com/owner/repo.git"), "owner/repo");
  assert.equal(normalizeRepo("git@github.com:owner/repo.git"), null);
  assert.equal(normalizeRepo("https://gitlab.com/owner/repo"), null);
  assert.equal(normalizeRepo("owner"), null);
  assert.equal(normalizeRepo(""), null);
});
