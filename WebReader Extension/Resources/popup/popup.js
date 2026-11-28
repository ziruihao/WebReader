const statusEl = document.getElementById("status");
const toggleBtn = document.getElementById("toggle");
const settingsBtn = document.getElementById("open-settings");

function setStatus(text) {
  statusEl.textContent = text || "";
}

toggleBtn.addEventListener("click", () => {
  setStatus("Working…");
  chrome.runtime.sendMessage({ type: "toggleReader", source: "popup" }, (response) => {
    if (chrome.runtime.lastError) {
      setStatus(chrome.runtime.lastError.message);
      return;
    }
    if (!response?.ok) {
      const err = response?.error || "failed";
      if (err === "not-article") setStatus("This page doesn’t look like an article.");
      else if (err === "disabled") setStatus("Reader is disabled in settings.");
      else if (err === "portrait") setStatus("Rotate to landscape (or fold like a book) to open the reader.");
      else if (err === "posture") setStatus("Fold like a book, or lay flat in landscape, to open the reader.");
      else setStatus(`Could not open reader (${err}).`);
      return;
    }
    setStatus(response.already ? "Reader already open." : "Done.");
    window.close?.();
  });
});

settingsBtn.addEventListener("click", () => {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL("settings/settings.html") });
  }
});

/** One line of what Safari reports on this tab, to diagnose fold detection on the device. */
function formatDiag(d) {
  if (!d || d.error) return `Fold detection: ${d?.error || "unavailable"}`;
  const yes = (v) => (v ? "yes" : "no");
  return [
    `Posture API ${yes(d.postureApi)}${d.postureMediaQuery && !d.postureApi ? " (media query only)" : ""}`,
    `posture ${d.posture ?? "—"}`,
    `segments ${d.segments ?? "—"}`,
    `known foldable ${yes(d.knownFoldable)}`,
    `screen ${d.screen}${d.duoScreen ? " (Duo)" : ""}`,
    ...(d.fullscreenApi !== undefined ? [`fullscreen ${!d.useFullscreen ? "off" : d.fullscreenApi ? "on" : "unavailable"}`] : []),
    ...(d.page ? [`page ${d.page.clientWidth} / screen ${d.page.screen}`] : []),
    ...(d.fullWidth ? [`full width ${d.fullWidth.mode === "on" ? `${d.fullWidth.base}→${d.fullWidth.target}` : d.fullWidth.mode}`] : []),
    ...(d.safe ? [`safe area ${d.safe.join("/")}${d.fullscreenNow ? " (fullscreen)" : ""}`] : []),
    `opens on ${d.mode} (${d.openOn === "auto" ? d.why : "setting"})`,
  ].join(" · ");
}

// Shown only with developer readouts on (tap the Book settings title 5 times).
chrome.storage?.local?.get("srd:dev", (r) => {
  if (r?.["srd:dev"] !== true) return;
  chrome.runtime.sendMessage({ type: "diag" }, (d) => {
    document.getElementById("diag").textContent = formatDiag(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : d);
  });
});
