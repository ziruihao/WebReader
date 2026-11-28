/**
 * Content script: article detection, manual toggle, auto-enter on landscape or, on a known
 * foldable, on book pose (the reader exits itself on portrait / unfolding; see
 * reader/posture.js), and the normal-page side of the shared reading position.
 */
(function () {
  "use strict";

  if (window.__safariReaderDuoInjected) return;
  window.__safariReaderDuoInjected = true;

  const Extract = globalThis.SafariReaderExtract;
  const UI = globalThis.SafariReaderUI;
  const Position = globalThis.SafariReaderPosition;
  const Posture = globalThis.SafariReaderPosture;
  const FullWidth = globalThis.SafariReaderFullWidth;

  const LANDSCAPE_MQ = "(orientation: landscape) and (min-width: 700px)";
  /** Normal-page position tracking runs at most this often while scrolling. */
  const TRACK_THROTTLE_MS = 400;
  const POSTURE_POLL_MS = 300;
  const FULLSCREEN_SETTLE_MS = 700;

  let settings = { ...UI.DEFAULTS };
  let landscapeMq = null;
  let isArticle = null;

  function looksLikeArticle() {
    if (isArticle == null) isArticle = Extract.looksLikeArticle(document);
    return isArticle;
  }

  function loadSettings() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "getSettings" }, (response) => {
          if (response && typeof response === "object") {
            settings = { ...UI.DEFAULTS, ...response };
            UI.setSettings(settings);
          }
          resolve(settings);
        });
      } catch (_) {
        resolve(settings);
      }
    });
  }

  function extractOrNull() {
    try {
      return Extract.extractArticle(document);
    } catch (err) {
      console.warn("[WebReader] extract failed", err);
      return null;
    }
  }

  function enterIfPossible(reason, extra = {}) {
    if (settings.disabled) return { ok: false, error: "disabled" };
    if (UI.isActive()) return { ok: true, already: true };
    const article = extractOrNull();
    if (!article) return { ok: false, error: "not-article" };
    // Only a page the user actually read updates the anchor; an untouched page keeps the saved one.
    if (userScrolled) trackNow();
    FullWidth?.suspend();
    return UI.enterReader(article, { reason, anchor: Position.current(), ...extra });
  }

  /** Posture decides on a known foldable; everywhere else, landscape does. */
  function autoEnterReason() {
    if (Posture?.governs(settings.openOn)) return Posture.isFoldedBook() ? "auto-posture" : null;
    return window.matchMedia(LANDSCAPE_MQ).matches ? "auto-landscape" : null;
  }

  function wantsAutoEnter() {
    return !settings.disabled && settings.autoEnterLandscape && !UI.isActive() && !!autoEnterReason() && looksLikeArticle();
  }

  function maybeAutoEnter() {
    if (wantsAutoEnter()) enterIfPossible(autoEnterReason());
  }

  /**
   * The normal page's layout width against the screen: a page narrower than the screen means
   * Safari keeps it out of the difference, whatever the page asks for.
   */
  function pageWidths() {
    const vv = window.visualViewport;
    return {
      viewportMeta: document.querySelector('meta[name="viewport" i]')?.getAttribute("content") ?? null,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      visualWidth: vv ? Math.round(vv.width) : null,
      screen: `${screen.width}×${screen.height}`,
      dpr: window.devicePixelRatio,
    };
  }

  /** Latest posture report from a real page, shown on the settings page (popup asks live). */
  function diagnostics() {
    return {
      ...Posture.report(settings.openOn),
      ...UI.measureInsets(),
      fullscreenNow: !!(document.fullscreenElement || document.webkitFullscreenElement),
      fullscreenApi: UI.fullscreenAvailable(),
      useFullscreen: settings.useFullscreen === true,
      page: pageWidths(),
      fullWidth: FullWidth?.state(),
      host: location.host,
    };
  }

  function publishDiagnostics() {
    if (!Posture) return;
    try {
      chrome.storage?.local?.set({ "srd:diag": diagnostics() });
    } catch (_) {
      /* storage unavailable */
    }
  }

  function onPostureChange() {
    publishDiagnostics();
    maybeAutoEnter();
    scheduleLauncherUpdate();
  }

  /** Backstop for posture events Safari may not deliver: re-check while a foldable shows the page. */
  let lastBookPose = null;
  function pollPosture() {
    if (document.visibilityState !== "visible" || !Posture?.governs(settings.openOn)) return;
    const book = Posture.isFoldedBook();
    const changed = lastBookPose !== null && book !== lastBookPose;
    lastBookPose = book;
    // Tracked while the reader is open too, so closing it while folded doesn't count as a fold.
    if (changed && !UI.isActive()) onPostureChange();
  }

  function onLandscapeChange(e) {
    // In fold mode, turning the folded phone from laptop to book pose is only an orientation
    // change when the Viewport Segments flag is off, so check in both directions.
    if (e.matches || Posture?.governs(settings.openOn)) maybeAutoEnter();
  }

  // ---- corner book button on the normal page ----

  const LAUNCHER_ID = "safari-reader-duo-launcher";
  const BOOK_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 6.6C10.2 5.3 7.7 4.7 3.8 4.9v12.6c3.9-.2 6.4.4 8.2 1.8 1.8-1.4 4.3-2 8.2-1.8V4.9c-3.9-.2-6.4.4-8.2 1.7z" /><path d="M12 6.6v12.7" /></svg>';
  let launcher = null;
  let launcherQueued = false;

  /** Same button as the reader's menu button; shadow DOM keeps page CSS off it. */
  function buildLauncher() {
    const host = document.createElement("div");
    host.id = LAUNCHER_ID;
    host.hidden = true;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        button {
          all: initial;
          box-sizing: border-box;
          display: grid;
          place-items: center;
          width: 44px;
          height: 44px;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 50%;
          background: #111;
          color: #fff;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
          touch-action: manipulation;
          transition: transform 160ms ease;
        }
        :host([data-theme="gray"]) button { background: #000; border-color: rgba(255, 255, 255, 0.16); }
        :host([data-theme="night"]) button { background: #1c1c1e; border-color: rgba(255, 255, 255, 0.28); }
        button:active { transform: scale(0.94); }
        button:focus-visible { outline: 2px solid #111; outline-offset: 3px; }
        svg { width: 23px; height: 23px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      </style>
      <button type="button" aria-label="Open reader">${BOOK_ICON}</button>`;
    shadow.querySelector("button").addEventListener("click", openFromLauncher);
    (document.body || document.documentElement).appendChild(host);
    return host;
  }

  /** Visible wherever the reader could open right now: landscape, or book-fold pose. */
  function updateLauncher() {
    launcherQueued = false;
    const show = !settings.disabled && looksLikeArticle() && !UI.isActive() && !UI.blockedReason();
    if (!show && !launcher) return;
    if (!launcher) launcher = buildLauncher();
    launcher.dataset.theme = UI.resolvedTheme(settings.theme);
    launcher.hidden = !show;
  }

  function scheduleLauncherUpdate() {
    if (launcherQueued) return;
    launcherQueued = true;
    requestAnimationFrame(updateLauncher);
  }

  /** A tap: ask for fullscreen inside it, then open straight onto the page. */
  function openFromLauncher() {
    if (settings.disabled || UI.isActive()) return;
    const fullscreen = UI.fullscreenSupported() ? UI.requestFullscreen() : null;
    Promise.resolve(enterIfPossible("button", { fullscreen })).then((result) => {
      if (!result?.ok) UI.leaveFullscreen();
    });
  }

  // ---- normal-page reading position ----

  let trackTimer = null;
  /**
   * The user has touched / scrolled the normal page since it loaded or the reader last closed.
   * Only then does a scroll move the saved position: Safari scrolls the page on its own after
   * the reader closes (fullscreen exit restores its entry scroll, the bars resize the page).
   */
  let userScrolled = false;

  function trackNow() {
    clearTimeout(trackTimer);
    trackTimer = null;
    if (UI.isActive() || !looksLikeArticle()) return;
    const anchor = Position.capturePage();
    if (anchor) Position.update(anchor);
  }

  function onScroll() {
    if (trackTimer || UI.isActive() || !userScrolled) return;
    trackTimer = setTimeout(trackNow, TRACK_THROTTLE_MS);
  }

  function onUserInput() {
    userScrolled = true;
  }

  function applyFullWidth() {
    if (UI.isActive()) return;
    FullWidth?.apply(settings.fullWidth !== false && !settings.disabled);
    FullWidth?.resume();
    setTimeout(publishDiagnostics, 600);
  }

  function onReaderChange() {
    clearTimeout(trackTimer);
    trackTimer = null;
    userScrolled = false;
    scheduleLauncherUpdate();
  }

  /** Reopened article: put the saved paragraph at the top unless the user or Safari moved already. */
  let restoredY = null;

  function restoreSaved() {
    const anchor = Position.current();
    if (!anchor || UI.isActive() || userScrolled) return;
    const y = window.scrollY;
    if (y > 10 && (restoredY == null || Math.abs(y - restoredY) > 2)) return;
    if (Position.restorePage(anchor)) restoredY = window.scrollY;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "toggleReader") {
      loadSettings().then(() => {
        if (settings.disabled && !UI.isActive()) {
          sendResponse({ ok: false, error: "disabled" });
          return;
        }
        if (UI.isActive()) {
          sendResponse(UI.exitReader());
          return;
        }
        Promise.resolve(enterIfPossible(message.source || "action")).then(sendResponse, (err) =>
          sendResponse({ ok: false, error: String(err?.message || err) })
        );
      });
      return true;
    }

    if (message?.type === "settingsUpdated") {
      settings = { ...UI.DEFAULTS, ...(message.settings || {}) };
      UI.setSettings(settings);
      applyFullWidth();
      if (!settings.disabled) maybeAutoEnter();
      scheduleLauncherUpdate();
      sendResponse({ ok: true });
      return true;
    }

    if (message?.type === "diag") {
      sendResponse(Posture ? diagnostics() : { error: "posture.js not loaded" });
      return false;
    }

    if (message?.type === "ping") {
      sendResponse({ ok: true, active: UI.isActive() });
      return false;
    }

    return false;
  });

  Promise.all([loadSettings(), Position.loadSaved(), Posture?.load()]).then(() => {
    landscapeMq = window.matchMedia(LANDSCAPE_MQ);
    if (landscapeMq.addEventListener) {
      landscapeMq.addEventListener("change", onLandscapeChange);
    } else {
      landscapeMq.addListener(onLandscapeChange);
    }
    Posture?.onChange(onPostureChange);
    Posture?.onChange(() => FullWidth?.refresh());
    applyFullWidth();
    document.addEventListener("srd-reader-change", () => {
      if (!UI.isActive()) applyFullWidth();
    });
    const darkMq = window.matchMedia(UI.DARK_MQ);
    if (darkMq.addEventListener) darkMq.addEventListener("change", scheduleLauncherUpdate);
    else darkMq.addListener(scheduleLauncherUpdate);
    publishDiagnostics();

    if (!looksLikeArticle()) return;
    for (const type of ["resize", "orientationchange"]) window.addEventListener(type, scheduleLauncherUpdate, { passive: true });
    document.addEventListener("srd-reader-change", onReaderChange);
    // Insets settle after the fullscreen transition; record them for the settings page.
    for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
      document.addEventListener(type, () => setTimeout(publishDiagnostics, FULLSCREEN_SETTLE_MS));
    }
    scheduleLauncherUpdate();
    setInterval(pollPosture, POSTURE_POLL_MS);
    window.addEventListener("scroll", onScroll, { passive: true });
    for (const type of ["touchstart", "wheel", "keydown"]) {
      window.addEventListener(type, onUserInput, { passive: true, capture: true });
    }
    window.addEventListener("pagehide", () => Position.flush());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") Position.flush();
    });

    if (wantsAutoEnter()) {
      enterIfPossible(autoEnterReason());
      return;
    }
    restoreSaved();
    // Late images shift the page; re-apply once loaded if nobody has scrolled yet.
    if (document.readyState !== "complete") window.addEventListener("load", restoreSaved, { once: true });
  });
})();
