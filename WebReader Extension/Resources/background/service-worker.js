/**
 * Non-persistent background (MV3 / Safari iOS).
 * Coordinates toolbar invoke and settings broadcasts.
 */

const DEFAULTS = {
  disabled: false,
  autoEnterLandscape: true,
  openOn: "auto", // auto | fold | rotate: what auto-opens the reader (reader/posture.js)
  fullWidth: true, // Duo outer display: pages run under Safari's button strip (content/full-width.js)
  useFullscreen: false, // hide Safari's bars via the Fullscreen API when reading starts
  // athelas | charter | georgia | iowan | newyork | palatino | sanfrancisco | seravek | times
  typeface: "iowan",
  fontSize: 18, // px base
  lineHeight: 1.6,
  paragraphSpacing: 1.1, // em
  sideMargin: 16, // px, left and right of each page (inner column gap is 2×)
  theme: "auto", // auto (follows iOS Dark Mode: night / white) | white | sepia | gray | night
};

const THEMES = ["auto", "white", "sepia", "gray", "night"];
const TYPEFACES = ["athelas", "charter", "georgia", "iowan", "newyork", "palatino", "sanfrancisco", "seravek", "times"];
const LEGACY_THEMES = { light: "white", dark: "night" };
const LEGACY_TYPEFACES = { serif: "iowan", sans: "sanfrancisco", mono: "sanfrancisco" };
// "Use fullscreen" used to default on and install wrote that default into storage, so a stored
// true from before can't be told from a choice: flip it once. Choices made after this are kept.
const FULLSCREEN_OFF_MIGRATED = "srd:fullscreenDefaultOff";
// Same for the theme: White (formerly "light") was the default, so a stored one becomes
// Automatic once; Sepia / Gray / Night were picked and stay.
const THEME_AUTO_MIGRATED = "srd:themeDefaultAuto";
const MARKERS = [FULLSCREEN_OFF_MIGRATED, THEME_AUTO_MIGRATED];
const STORED_KEYS = [...Object.keys(DEFAULTS), ...MARKERS];

/** Stored values that need rewriting (legacy or unknown theme / typeface). */
function migrations(stored) {
  const fix = {};
  if (stored.theme !== undefined && !THEMES.includes(stored.theme)) {
    fix.theme = LEGACY_THEMES[stored.theme] || DEFAULTS.theme;
  }
  if (stored.typeface !== undefined && !TYPEFACES.includes(stored.typeface)) {
    fix.typeface = LEGACY_TYPEFACES[stored.typeface] || DEFAULTS.typeface;
  }
  if (!stored[THEME_AUTO_MIGRATED]) {
    fix[THEME_AUTO_MIGRATED] = true;
    if (stored.theme === "white" || stored.theme === "light") fix.theme = "auto";
  }
  if (!stored[FULLSCREEN_OFF_MIGRATED]) {
    fix[FULLSCREEN_OFF_MIGRATED] = true;
    if (stored.useFullscreen === true) fix.useFullscreen = false;
  }
  return fix;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(null, (existing) => {
    const toSet = migrations(existing);
    for (const [key, value] of Object.entries(DEFAULTS)) {
      if (existing[key] === undefined) toSet[key] = value;
    }
    if (Object.keys(toSet).length) {
      chrome.storage.local.set(toSet);
    }
    // Layout is always automatic now; drop the old setting.
    if (existing.layout !== undefined) chrome.storage.local.remove("layout");
    if (existing.extendPages !== undefined) chrome.storage.local.remove("extendPages");
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "getSettings") {
    chrome.storage.local.get(STORED_KEYS, (stored) => {
      const fix = migrations(stored);
      if (Object.keys(fix).length) chrome.storage.local.set(fix);
      const settings = { ...stored, ...fix };
      for (const key of MARKERS) delete settings[key];
      sendResponse({ ...DEFAULTS, ...settings });
    });
    return true;
  }

  if (message?.type === "setSettings") {
    chrome.storage.local.set(message.payload || {}, () => {
      chrome.storage.local.get(Object.keys(DEFAULTS), (settings) => {
        broadcastSettings({ ...DEFAULTS, ...settings });
        sendResponse({ ok: true, settings: { ...DEFAULTS, ...settings } });
      });
    });
    return true;
  }

  if (message?.type === "diag") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        sendResponse({ error: "no-active-tab" });
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: "diag" }, (response) => {
        if (chrome.runtime.lastError || !response) sendResponse({ error: "no reader script on this tab" });
        else sendResponse(response);
      });
    });
    return true;
  }

  if (message?.type === "toggleReader") {
    // Popup / action asks active tab to enter or exit.
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        sendResponse({ ok: false, error: "no-active-tab" });
        return;
      }
      chrome.tabs.sendMessage(
        tab.id,
        { type: "toggleReader", source: message.source || "action" },
        (response) => sendResponse(response || { ok: true })
      );
    });
    return true;
  }

  return false;
});

function broadcastSettings(settings) {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.tabs.sendMessage(tab.id, { type: "settingsUpdated", settings }).catch?.(() => {});
      try {
        chrome.tabs.sendMessage(tab.id, { type: "settingsUpdated", settings });
      } catch (_) {
        /* tab may not have content script */
      }
    }
  });
}

// Safari may not support chrome.action.onClicked when a popup is set;
// popup handles explicit invoke. Keep this for hosts without popup.
if (chrome.action?.onClicked) {
  chrome.action.onClicked.addListener((tab) => {
    if (tab?.id == null) return;
    chrome.tabs.sendMessage(tab.id, { type: "toggleReader", source: "action" });
  });
}
