importScripts("rules.js");

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

let markedPathSave = Promise.resolve();

async function saveMarkedPath(action, entry) {
  const { markedPaths } = await loadSettings();
  if (action === "add" && isValidMarkedPath(entry) && entry.repo) {
    const existing = markedPathsForRepo(markedPaths, entry.repo).find((other) =>
      matchesMarkedPath(other, entry.path, entry.directory),
    );
    if (existing?.enabled) {
      return;
    }
    const next = existing
      ? markedPaths.map((other) => (other.id === existing.id ? { ...other, enabled: true } : other))
      : [...markedPaths, entry];
    await chrome.storage.sync.set({ markedPaths: next });
  } else if (action === "toggle" && typeof entry?.enabled === "boolean") {
    const next = markedPaths.map((other) =>
      other.id === entry.id && other.repo ? { ...other, enabled: entry.enabled } : other,
    );
    await chrome.storage.sync.set({ markedPaths: next });
  } else if (action === "delete") {
    await chrome.storage.sync.set({ markedPaths: markedPaths.filter((other) => other.id !== entry?.id) });
  } else {
    throw new Error("Invalid path update.");
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "quietest-marked-path") {
    return;
  }
  const save = markedPathSave.then(() => saveMarkedPath(message.action, message.entry));
  markedPathSave = save.catch(() => {});
  save.then(
    () => sendResponse({ ok: true }),
    (error) => sendResponse({ ok: false, error: error.message }),
  );
  return true;
});
