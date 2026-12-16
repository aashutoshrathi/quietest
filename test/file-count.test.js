const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// Only the navigation DOM is present: there is no file tree or rendered diff.
class Node {
  constructor(text = "", className = "") {
    this.value = text;
    this.className = className;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.classList = {
      add: (name) => { this.className = [...new Set([...this.className.split(" "), name])].join(" ").trim(); },
      remove: (name) => { this.className = this.className.split(" ").filter((entry) => entry !== name).join(" "); },
    };
  }
  get textContent() { return this.value + this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this.value = value; this.children = []; }
  get previousElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) - 1]; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...children) {
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }
  after(node) {
    node.remove();
    const parent = this.parentElement;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
    node.parentElement = parent;
  }
  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
      this.parentElement = null;
    }
  }
  closest() { return this.wrapper ?? null; }
}

const diff = (...paths) => paths.map((file) => `diff --git a/${file} b/${file}\n`).join("");
const source = ["rules.js", "truediff.js", "review-prompt.js", "content.js"]
  .map((file) => fs.readFileSync(path.join(__dirname, "../src", file), "utf8")).join("\n");

async function setup({ total = "3", modern = false, excludedRepos = [], response = diff("src/app.js", "test/app.js", "src/app.test.js") } = {}) {
  const requests = [];
  const replies = [];
  const stored = { excludedRepos, trueDiffIntroSeen: true };
  const location = { pathname: "/owner/repo/pull/1" };
  let native;
  const links = [];
  const replaceCounter = () => {
    const link = new Node();
    link.href = `${location.pathname.match(/.*\/pull\/\d+/)[0]}/files`;
    native = new Node(total, modern ? "primer-counter" : "Counter");
    const container = modern ? new Node() : native;
    if (modern) {
      native.wrapper = container;
      container.append(native, new Node(` (${total})`));
    }
    link.append(container);
    link.querySelector = () => native;
    links.splice(0, links.length, link);
    return native;
  };
  replaceCounter();
  const context = vm.createContext({
    location,
    setTimeout() {},
    MutationObserver: class { observe() {} disconnect() {} },
    document: {
      documentElement: new Node(),
      getElementById: () => null,
      createElement: () => new Node(),
      querySelectorAll: (selector) => selector.startsWith('a[href=')
        ? links.filter((link) => selector.includes(`"${link.href}"`)) : [],
    },
    chrome: {
      runtime: {
        id: "quietest",
        sendMessage(message, callback) {
          requests.push(message);
          if (response === null) {
            replies.push(callback);
          } else {
            callback(typeof response === "string" ? { ok: true, text: response } : response);
          }
        },
      },
      storage: {
        sync: { get: async () => stored, set: async () => {} },
        local: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener() {} },
      },
    },
  });
  const api = vm.runInContext(`${source}
    renderToggle = () => {};
    ({ scan, refreshRules, setMode, loadDiff, clearPage, badges: fileCountBadges,
       data: () => prFileData, mode: currentMode });`, context);
  await api.refreshRules();
  const scan = async () => {
    await api.scan();
    await new Promise(setImmediate);
    await api.scan();
  };
  return { api, scan, requests, replies, stored, location, replaceCounter, native: () => native,
    badge: () => api.badges.get(native), links };
}

test("crosses out the PR total and shows remaining files before Files changed is opened", async () => {
  for (const modern of [false, true]) {
    const h = await setup({ modern });
    await h.scan();
    assert.equal(h.native().textContent, "3");
    assert.match(h.native().className, /quietest-file-count--original/);
    assert.equal(h.badge().number.textContent, "1");
    assert.match(h.badge().description.textContent, /2 test files hidden/);
    assert.equal(h.badge().container.getAttribute("aria-hidden"), "true");
    assert.deepEqual(h.requests.map((request) => ({ ...request })), [
      { type: "quietest:fetch-diff", url: "https://github.com/owner/repo/pull/1.diff" },
    ]);
    assert.equal(h.location.pathname, "/owner/repo/pull/1");
    await h.scan();
    assert.equal(h.requests.length, 1);
  }
});

test("view changes, tab navigation, and rules reuse the file list", async () => {
  const h = await setup();
  await h.scan();
  h.api.setMode("tests");
  await h.scan();
  assert.equal(h.badge().number.textContent, "2");
  h.location.pathname += "/files";
  await h.scan();
  assert.equal(h.api.mode(), "tests");
  assert.equal(h.requests.length, 1);
  h.api.setMode("both");
  await h.scan();
  assert.equal(h.badge(), undefined);
  assert.equal(h.native().getAttribute("aria-hidden"), null);
  assert.equal(h.native().className, "Counter");
  h.stored.disabledRuleIds = ["test-folders", "test-files"];
  await h.api.refreshRules();
  h.api.setMode("implementation");
  await h.scan();
  assert.equal(h.badge(), undefined);
  h.stored.customRules = [{ id: "custom", pattern: "^src/", enabled: true }];
  await h.api.refreshRules();
  await h.scan();
  assert.equal(h.badge().number.textContent, "1");
  assert.equal(h.requests.length, 1);
});

test("exclusions and leaving the PR restore the native count", async () => {
  const excluded = await setup({ excludedRepos: ["owner/repo"] });
  await excluded.scan();
  assert.equal(excluded.requests.length, 0);
  const h = await setup();
  await h.scan();
  h.stored.excludedRepos.push("owner/repo");
  await h.api.refreshRules();
  await h.scan();
  assert.equal(h.badge(), undefined);
  assert.equal(h.native().className, "Counter");
  h.stored.excludedRepos = [];
  await h.api.refreshRules();
  await h.scan();
  h.location.pathname = "/owner/repo/issues";
  await h.scan();
  assert.equal(h.badge(), undefined);
  assert.equal(h.native().className, "Counter");
});

test("unavailable, incomplete, or unparseable counts leave GitHub's number alone", async () => {
  for (const options of [
    { response: { ok: false, error: "Diff too large" } },
    { response: diff("test/only.js") },
    { total: "1k+" },
    { total: "0", response: "" },
    { response: diff("src/a.js", "src/b.js", "src/c.js") },
  ]) {
    const h = await setup(options);
    await h.scan();
    assert.equal(h.badge(), undefined);
    assert.equal(h.native().className, "Counter");
    await h.scan();
    assert.ok(h.requests.length <= 1);
  }
});

test("all hidden files show zero and native count changes fetch a fresh list", async () => {
  const h = await setup({ total: "2", response: diff("test/a.js", "test/b.js") });
  await h.scan();
  assert.equal(h.badge().number.textContent, "0");
  h.native().textContent = "3";
  await h.scan();
  assert.equal(h.badge(), undefined);
  assert.equal(h.requests.length, 2);
});

test("renames use the current path, and deleted and binary files count once", async () => {
  const h = await setup({ total: "4", response: [
    "diff --git a/test/old.js b/src/old.js",
    "similarity index 100%",
    "rename from test/old.js",
    "rename to src/old.js",
    "diff --git a/test/gone.js b/test/gone.js",
    "deleted file mode 100644",
    "diff --git a/images/icon.png b/images/icon.png",
    "Binary files a/images/icon.png and b/images/icon.png differ",
    "diff --git a/src/new.js b/src/new.js",
    "new file mode 100644",
  ].join("\n") });
  await h.scan();
  assert.equal(h.badge().number.textContent, "3");
});

test("GitHub can replace a counter or remove a badge without losing the adjustment", async () => {
  const h = await setup({ modern: true });
  await h.scan();
  h.badge().badge.remove();
  await h.scan();
  assert.equal(h.badge().badge.previousElementSibling, h.badge().container);
  h.replaceCounter();
  await h.scan();
  assert.equal(h.api.badges.size, 1);
  assert.equal(h.badge().number.textContent, "1");
  assert.equal(h.requests.length, 1);
});

test("late responses from another PR are ignored; simultaneous diff readers share a request", async () => {
  const h = await setup({ response: null });
  await h.scan();
  const shared = h.api.loadDiff("https://github.com/owner/repo/pull/1.diff");
  assert.equal(h.requests.length, 1);
  h.location.pathname = "/owner/repo/pull/2";
  h.replaceCounter();
  await h.scan();
  h.replies[0]({ ok: true, text: diff("test/a.js", "test/b.js", "test/c.js") });
  await shared;
  await h.scan();
  assert.equal(h.badge(), undefined);
  h.replies[1]({ ok: true, text: diff("src/a.js", "src/b.js", "test/c.js") });
  await h.scan();
  assert.equal(h.badge().number.textContent, "2");
});
