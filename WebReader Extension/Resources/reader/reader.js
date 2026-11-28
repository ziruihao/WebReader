/**
 * Reader chrome: Books-style welcome cover → scroll-to-begin → locked reading
 * (landscape only, two-column page-flip; rotating to portrait exits to the normal page at the
 * same paragraph, see reader/position.js for the shared position). Chrome is a thin progress bar on
 * the bottom edge plus one icon button in the bottom-right corner whose panel holds Exit,
 * the page count and settings.
 *
 * Like Safari's own Reader, the reader renders in isolation: a shadow root on
 * #safari-reader-duo-root holding only reader/reader.css, so site CSS (heading colors,
 * fonts, dark-mode rules, rem scale) cannot reach it. host.css handles the page itself.
 */
(function (global) {
  "use strict";

  const ROOT_ID = "safari-reader-duo-root";
  const WELCOME_SPACER_ID = "srd-welcome-spacer";
  const ORIENTATION_MQ = "(orientation: landscape)";
  /** Rotation fires resize/orientation events in bursts while Safari animates the viewport. */
  const RELAYOUT_DEBOUNCE_MS = 180;
  /** iOS can report pre-rotation window sizes for a while after orientationchange. */
  const ROTATION_SETTLE_MS = 600;
  const UNFOLD_CONFIRM_MS = 350;
  /** How long the exit keeps re-pinning the normal page (longer when fullscreen must close). */
  const RESTORE_HOLD_MS = 800;
  const RESTORE_HOLD_FULLSCREEN_MS = 1500;
  /** Right edge of iOS's fullscreen X button past the left safe-area inset (measured on device). */
  const FS_BUTTON_CLEAR_PX = 84;
  /** Fraction of viewport height the user must scroll past the cover to lock in. */
  const WELCOME_LOCK_RATIO = 0.62;
  const READER_CSS_PATH = "reader/reader.css";
  /** Give up on the <link> fallback after this long and render with whatever loaded. */
  const CSS_LINK_TIMEOUT_MS = 3000;
  /** Set when loaded as a plain <script> (demo page); null inside a content script. */
  const SCRIPT_SRC = document.currentScript?.src || null;

  /** Safari Reader's font list (iOS system fonts), in Safari's order. */
  const FONTS = [
    { value: "athelas", label: "Athelas", stack: 'Athelas, "Iowan Old Style", Georgia, serif' },
    { value: "charter", label: "Charter", stack: 'Charter, "Bitstream Charter", "Charis SIL", Georgia, serif' },
    { value: "georgia", label: "Georgia", stack: 'Georgia, "Times New Roman", serif' },
    { value: "iowan", label: "Iowan", stack: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif' },
    { value: "newyork", label: "New York", stack: 'ui-serif, "New York", "Iowan Old Style", Georgia, serif' },
    { value: "palatino", label: "Palatino", stack: 'Palatino, "Palatino Linotype", "Book Antiqua", "URW Palladio L", serif' },
    {
      value: "sanfrancisco",
      label: "San Francisco",
      stack: 'system-ui, -apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif',
    },
    { value: "seravek", label: "Seravek", stack: 'Seravek, "Gill Sans Nova", "Gill Sans", Ubuntu, Calibri, sans-serif' },
    { value: "times", label: "Times New Roman", stack: '"Times New Roman", Times, serif' },
  ];
  const FONT_STACKS = Object.fromEntries(FONTS.map((f) => [f.value, f.stack]));

  /** Safari Reader's four themes plus Automatic; colors live in reader.css under [data-theme]. */
  const THEMES = [
    { value: "auto", label: "Automatic" },
    { value: "white", label: "White" },
    { value: "sepia", label: "Sepia" },
    { value: "gray", label: "Gray" },
    { value: "night", label: "Night" },
  ];

  /** Values saved by earlier versions → nearest current option. */
  const LEGACY_THEMES = { light: "white", dark: "night" };
  const LEGACY_TYPEFACES = { serif: "iowan", sans: "sanfrancisco", mono: "sanfrancisco" };

  const DEFAULTS = {
    disabled: false,
    autoEnterLandscape: true,
    /** What auto-opens the reader: "auto" | "fold" | "rotate" (see reader/posture.js). */
    openOn: "auto",
    /** Hide Safari's bars with the Fullscreen API when the reader starts; off: scroll-down cover. */
    useFullscreen: false,
    /** Normal pages on the Duo's closed outer display: lay out under Safari's button strip (content/full-width.js). */
    fullWidth: true,
    typeface: "iowan",
    fontSize: 18,
    lineHeight: 1.6,
    paragraphSpacing: 1.1,
    sideMargin: 16,
    /** "auto" follows iOS Dark Mode: Night when dark, White otherwise. */
    theme: "auto",
  };

  const DARK_MQ = "(prefers-color-scheme: dark)";

  /** The theme actually painted: "auto" resolved against iOS's appearance right now. */
  function resolvedTheme(theme = settings.theme) {
    if (theme !== "auto") return theme || "white";
    return window.matchMedia?.(DARK_MQ).matches ? "night" : "white";
  }

  /** Size settings shown as − value + steppers. Keep in sync with settings/settings.js. */
  const STEPPERS = [
    { key: "fontSize", label: "Text size", min: 14, max: 28, step: 1, unit: " px", decimals: 0 },
    { key: "lineHeight", label: "Line spacing", min: 1.2, max: 2.0, step: 0.1, unit: "", decimals: 1 },
    { key: "paragraphSpacing", label: "Paragraph spacing", min: 0.6, max: 1.8, step: 0.1, unit: "", decimals: 1 },
    { key: "sideMargin", label: "Margins", min: 4, max: 48, step: 4, unit: " px", decimals: 0 },
  ];

  function clampStep(def, value) {
    const n = Number(value);
    const v = Number.isFinite(n) ? n : DEFAULTS[def.key];
    const snapped = def.min + Math.round((v - def.min) / def.step) * def.step;
    return Number(Math.min(def.max, Math.max(def.min, snapped)).toFixed(def.decimals));
  }

  function normalizeSettings(raw) {
    const s = { ...DEFAULTS, ...raw };
    // Layout is always automatic now (one column portrait, two landscape).
    delete s.layout;
    for (const def of STEPPERS) s[def.key] = clampStep(def, s[def.key]);
    const theme = LEGACY_THEMES[s.theme] || s.theme;
    s.theme = THEMES.some((t) => t.value === theme) ? theme : DEFAULTS.theme;
    const typeface = LEGACY_TYPEFACES[s.typeface] || s.typeface;
    s.typeface = FONT_STACKS[typeface] ? typeface : DEFAULTS.typeface;
    if (!["auto", "fold", "rotate"].includes(s.openOn)) s.openOn = DEFAULTS.openOn;
    s.useFullscreen = s.useFullscreen === true;
    s.fullWidth = s.fullWidth !== false;
    return s;
  }

  let settings = { ...DEFAULTS };
  let active = false;
  let readingLocked = false;
  let pageFlip = null;
  let resizeObs = null;
  let viewportListeners = null;
  let relayoutTimer = null;
  /** Anchor captured at the first event of a resize burst; undefined when none is pending. */
  let pendingAnchor;
  /**
   * One anchor per burst of setting changes (also used by the resize relayouts they trigger):
   * re-capturing after each step would anchor to the top of the page the previous step landed
   * on and drift backwards.
   */
  let settingsAnchor;
  let settingsAnchorTimer = null;
  let lockedScrollY = 0;
  let readingScrollY = 0;
  let welcomeScrollHandler = null;
  let welcomeObserver = null;
  let welcomeGestureCleanup = null;
  let readingHold = null;
  let rotationTimer = null;
  let unfoldTimer = null;
  let restoreHold = null;
  let lastFullscreenRead = null;
  let pageProgress = { page: 0, pages: 0 };
  /** Light-DOM shadow host; the reader's `.srd-root` lives in its shadow root. */
  let hostEl = null;
  let readerRoot = null;
  let readerCssText = null;
  let viewportMetaRestore = null;
  /** Shared anchor to open at; used until the user locks in and starts paging. */
  let entryAnchor = null;
  /** True while the document is fullscreen because the reader asked for it. */
  let ownFullscreen = false;
  let anchorTimer = null;

  function windowSize() {
    const de = document.documentElement;
    return {
      w: window.innerWidth || de.clientWidth || 0,
      h: window.innerHeight || de.clientHeight || 0,
    };
  }

  /**
   * Orientation from the actual window box. matchMedia(orientation) on iOS follows the
   * layout viewport, which can lag or disagree with the visible window after rotation.
   */
  function isLandscape() {
    const { w, h } = windowSize();
    if (w && h) return w > h;
    return window.matchMedia(ORIENTATION_MQ).matches;
  }

  const Posture = global.SafariReaderPosture;

  /** Two-column spreads in landscape, and in book pose (one page per segment). */
  function isWide() {
    return isLandscape() || !!Posture?.isFoldedBook();
  }

  /** Both the window box and the media query must agree: either can lag during rotation. */
  function isPortraitNow() {
    return !isLandscape() && !window.matchMedia(ORIENTATION_MQ).matches;
  }

  /**
   * Why the reader can't be shown right now, or null. Book pose always allows it (its
   * viewport is portrait-shaped); on a known foldable, laptop pose doesn't (the fold would
   * cut through every line); otherwise portrait doesn't.
   */
  function blockedReason() {
    if (Posture?.governs(settings.openOn)) {
      if (Posture.isFoldedBook()) return null;
      if (Posture.type() === "folded") return "posture";
    }
    return isPortraitNow() ? "portrait" : null;
  }

  /**
   * Book pose: one page per viewport segment. Columns get equal widths and the column gap
   * (hinge + the Margins setting on each side) is centered on the hinge; the outer padding
   * absorbs any asymmetry. On a foldable without segment data the hinge is taken to be the
   * screen's centre line. Returns the gap, or null for the regular spread.
   */
  function applySegmentLayout(root, wide) {
    const viewport = root.querySelector(".srd-viewport");
    viewport.style.removeProperty("padding-left");
    viewport.style.removeProperty("padding-right");
    viewport.style.removeProperty("clip-path");
    root.style.removeProperty("--srd-hinge-right");
    const folded = !!Posture?.isFoldedBook();
    root.classList.toggle("srd-folded", folded);
    const segs = (folded && Posture.bookSegments()) || (wide && Posture?.governs(settings.openOn) ? centreHinge() : null);
    if (!segs) return null;
    viewport.classList.add("srd-paging");
    const vr = viewport.getBoundingClientRect();
    const cs = getComputedStyle(viewport);
    const outerL = parseFloat(cs.paddingLeft) || 0;
    const outerR = parseFloat(cs.paddingRight) || 0;
    const margin = settings.sideMargin ?? DEFAULTS.sideMargin;
    const hingeL = segs[0].right - vr.left;
    const hingeR = segs[1].left - vr.left;
    root.style.setProperty("--srd-hinge-right", `${hingeR}px`);
    const colW = Math.floor(Math.min(hingeL - margin - outerL, vr.width - outerR - hingeR - margin));
    if (colW < 120) return null;
    const padL = hingeL - margin - colW;
    const padR = vr.width - hingeR - margin - colW;
    viewport.style.paddingLeft = `${padL}px`;
    viewport.style.paddingRight = `${padR}px`;
    viewport.style.clipPath = `inset(0 ${padR}px 0 ${padL}px)`;
    return hingeR - hingeL + 2 * margin;
  }

  function centreHinge() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    return [
      { left: 0, top: 0, width: w / 2, height: h, right: w / 2 },
      { left: w / 2, top: 0, width: w / 2, height: h, right: w },
    ];
  }

  /** env() insets in px: safe-area-inset-* and WebKit's fullscreen-inset-* (its X button). */
  function measureInsets(root) {
    const host = root || document.body || document.documentElement;
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;box-sizing:content-box;" +
      "padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);" +
      "margin:env(fullscreen-inset-top,0px) env(fullscreen-inset-right,0px) env(fullscreen-inset-bottom,0px) env(fullscreen-inset-left,0px);";
    host.appendChild(probe);
    const cs = getComputedStyle(probe);
    const px = (v) => Math.round(parseFloat(v) || 0);
    const sides = (prop) => ["Top", "Right", "Bottom", "Left"].map((side) => px(cs[prop + side]));
    const result = { safe: sides("padding"), fullscreen: sides("margin") };
    probe.remove();
    return result;
  }

  /**
   * In fullscreen, drop the top text below iOS's X button only when the left page would
   * otherwise run under it (the button sits ~80px wide at the top-left of the safe area).
   */
  function updateFullscreenClasses(root) {
    const fs = !!fullscreenElement();
    root.classList.toggle("srd-fullscreen", fs);
    root.classList.remove("srd-clear-fs-button");
    if (!fs) return;
    const viewport = root.querySelector(".srd-viewport");
    const textLeft = parseFloat(getComputedStyle(viewport).paddingLeft) || 0;
    const insets = measureInsets(root.parentNode);
    root.style.setProperty("--srd-fs-button-bottom", `${insets.fullscreen[0]}px`);
    root.classList.toggle("srd-clear-fs-button", insets.fullscreen[0] > 0 && textLeft < insets.safe[3] + FS_BUTTON_CLEAR_PX);
  }

  const Position = global.SafariReaderPosition;

  /** Shared block anchor (position.js) → page-flip anchor in the reader's body. */
  function toFlipAnchor(anchor) {
    const body = readerRoot?.querySelector(".srd-body");
    if (!anchor || !body || !Position) return null;
    const blocks = Position.blocksIn(body);
    const hit = Position.findBlock(blocks, anchor);
    if (!hit) return null;
    const { node, offset } = Position.locate(hit.block, anchor.offset || 0);
    return { node, offset, ratio: hit.index / blocks.length };
  }

  /** Page-flip anchor → shared block anchor. */
  function toBlockAnchor(flip) {
    const body = readerRoot?.querySelector(".srd-body");
    if (!flip || !body || !Position) return null;
    const blocks = Position.blocksIn(body);
    if (!blocks.length) return null;
    const node = flip.node;
    if (!node) {
      const i = Math.min(blocks.length - 1, Math.floor((flip.ratio || 0) * blocks.length));
      return Position.makeAnchor(blocks[i], i, blocks.length, 0);
    }
    let i = blocks.findIndex((b) => b.contains(node));
    if (i < 0) {
      // Media or the reader header: use the next text block.
      i = blocks.findIndex((b) => node.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (i < 0) i = blocks.length - 1;
      return Position.makeAnchor(blocks[i], i, blocks.length, 0);
    }
    const offset = node.nodeType === Node.TEXT_NODE ? Position.countChars(blocks[i], node, flip.offset) : 0;
    return Position.makeAnchor(blocks[i], i, blocks.length, offset);
  }

  /**
   * Size the reader to the visible window (innerHeight tracks Safari's toolbar collapse;
   * CSS dvh can be stale while the toolbar animates), so pages reach the bottom edge.
   */
  function syncViewportSize() {
    if (!hostEl) return;
    const { w, h } = windowSize();
    if (w) hostEl.style.setProperty("--srd-vw", `${w}px`);
    if (h) hostEl.style.setProperty("--srd-vh", `${h}px`);
  }

  /**
   * viewport-fit=cover lets the reader reach the physical rounded corners (Safari otherwise
   * pillarboxes landscape pages to the safe area); safe-area insets keep text clear of the
   * camera housing and home indicator. The page's own meta is restored on exit.
   */
  function coverViewport() {
    if (viewportMetaRestore) return;
    let meta = document.querySelector('meta[name="viewport" i]');
    let restore;
    if (meta) {
      const original = meta.getAttribute("content");
      restore = () => {
        if (original == null) meta.removeAttribute("content");
        else meta.setAttribute("content", original);
      };
    } else {
      meta = document.createElement("meta");
      meta.name = "viewport";
      meta.setAttribute("content", "width=device-width, initial-scale=1");
      (document.head || document.documentElement).appendChild(meta);
      restore = () => meta.remove();
    }
    const parts = (meta.getAttribute("content") || "")
      .split(/[,;]/)
      .map((p) => p.trim())
      .filter((p) => p && !/^viewport-fit\s*=/i.test(p));
    parts.push("viewport-fit=cover");
    meta.setAttribute("content", parts.join(", "));
    viewportMetaRestore = restore;
  }

  function restoreViewport() {
    if (!viewportMetaRestore) return;
    viewportMetaRestore();
    viewportMetaRestore = null;
  }

  function readerCssUrl() {
    const runtime = globalThis.browser?.runtime || globalThis.chrome?.runtime;
    try {
      const url = runtime?.getURL?.(READER_CSS_PATH);
      if (url) return url;
    } catch (_) {
      /* not an extension context (demo page) */
    }
    return SCRIPT_SRC ? new URL("reader.css", SCRIPT_SRC).href : null;
  }

  /** reader.css text, fetched once; null when the fetch is blocked (caller falls back to <link>). */
  async function loadReaderCssText(url) {
    if (readerCssText != null) return readerCssText;
    try {
      const res = await fetch(url);
      if (res.ok) readerCssText = await res.text();
    } catch (_) {
      /* page CSP or missing web_accessible_resources entry */
    }
    return readerCssText;
  }

  function linkStylesheet(shadow, url) {
    return new Promise((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, CSS_LINK_TIMEOUT_MS);
      link.addEventListener("load", done, { once: true });
      link.addEventListener("error", done, { once: true });
      shadow.appendChild(link);
    });
  }

  /** Install reader.css as the shadow root's only stylesheet; resolves once it applies. */
  async function styleShadow(shadow) {
    const url = readerCssUrl();
    if (!url) return;
    const text = await loadReaderCssText(url);
    if (text == null) {
      await linkStylesheet(shadow, url);
      return;
    }
    if ("adoptedStyleSheets" in shadow && typeof CSSStyleSheet.prototype.replaceSync === "function") {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(text);
        shadow.adoptedStyleSheets = [sheet];
        return;
      } catch (_) {
        /* fall through to <style> */
      }
    }
    const style = document.createElement("style");
    style.textContent = text;
    shadow.appendChild(style);
  }

  /** Detached shadow host holding `root`; attached to the page only after styles apply. */
  async function createHost(root) {
    const host = document.createElement("div");
    host.id = ROOT_ID;
    const shadow = host.attachShadow({ mode: "open" });
    await styleShadow(shadow);
    shadow.appendChild(root);
    return host;
  }

  function applyTypography(root) {
    if (!root) return;
    root.dataset.theme = resolvedTheme();
    root.style.setProperty("--srd-font-family", FONT_STACKS[settings.typeface] || FONT_STACKS[DEFAULTS.typeface]);
    root.style.setProperty("--srd-font-size", `${settings.fontSize || 18}px`);
    root.style.setProperty("--srd-line-height", String(settings.lineHeight || 1.6));
    root.style.setProperty("--srd-paragraph-spacing", `${settings.paragraphSpacing || 1.1}em`);
    root.style.setProperty("--srd-side-margin", `${settings.sideMargin ?? DEFAULTS.sideMargin}px`);
    syncPageBackground(root);
  }

  /** Paint html/body in the theme's background (host.css) so no page colour shows around the reader. */
  function syncPageBackground(root) {
    if (!root?.isConnected) return;
    const bg = getComputedStyle(root).getPropertyValue("--srd-bg").trim();
    if (bg) document.documentElement.style.setProperty("--srd-page-bg", bg);
  }

  /** Prefer page icon links; null if nothing usable (caller shows letter mark). */
  function resolveFaviconHref() {
    const selectors = [
      'link[rel="apple-touch-icon"]',
      'link[rel="apple-touch-icon-precomposed"]',
      'link[rel="icon"]',
      'link[rel="shortcut icon"]',
    ];
    for (const sel of selectors) {
      const links = document.querySelectorAll(sel);
      for (const link of links) {
        const href = link.href || link.getAttribute("href");
        if (href) return href;
      }
    }
    return null;
  }

  function coverTitle(article) {
    const fromArticle = (article?.title || "").trim();
    if (fromArticle) return fromArticle;
    return (document.title || "Untitled").trim() || "Untitled";
  }

  function coverMarkLetter(title, siteName) {
    const source = (siteName || title || "?").trim();
    const ch = source.charAt(0);
    return ch ? ch.toUpperCase() : "?";
  }

  const CHECK_SVG =
    '<svg class="srd-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>';

  function optionRow(key, value, label, extra = "") {
    return `
          <label class="srd-option${extra ? " srd-option-swatch" : ""}">
            <input type="radio" name="srd-${key}" data-key="${key}" value="${value}" />
            ${CHECK_SVG}${extra}
            <span class="srd-option-name" data-font="${key === "typeface" ? value : ""}">${label}</span>
          </label>`;
  }

  function buildShell(article) {
    const themeOptions = THEMES.map((t) =>
      optionRow("theme", t.value, t.label, `<span class="srd-swatch srd-swatch-${t.value}" aria-hidden="true"></span>`)
    ).join("");
    const fontOptions = FONTS.map((f) => optionRow("typeface", f.value, f.label)).join("");
    const stepperRows = STEPPERS.map(
      (s) => `
          <div class="srd-stepper" data-stepper="${s.key}">
            <span class="srd-stepper-label" id="srd-step-${s.key}">${s.label}</span>
            <div class="srd-stepper-controls" role="group" aria-labelledby="srd-step-${s.key}">
              <button type="button" class="srd-step" data-dir="-1" aria-label="Decrease ${s.label.toLowerCase()}">−</button>
              <output class="srd-step-value" aria-live="polite"></output>
              <button type="button" class="srd-step" data-dir="1" aria-label="Increase ${s.label.toLowerCase()}">+</button>
            </div>
          </div>`
    ).join("");
    const root = document.createElement("div");
    root.className = "srd-root srd-welcome-mode";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Reader");
    // Tip: Safari Web Extensions cannot hide the browser chrome/address bar; immersive
    // reading relies on a real user scroll (welcome cover) — do not fake fullscreen APIs.

    const title = coverTitle(article);
    const siteName = (article.siteName || "").trim();
    const faviconHref = resolveFaviconHref();
    const mark = coverMarkLetter(title, siteName);

    root.innerHTML = `
      <section class="srd-welcome" aria-label="Welcome">
        <div class="srd-welcome-inner">
          <div class="srd-welcome-icon" aria-hidden="true">
            <img class="srd-welcome-favicon" alt="" hidden />
            <span class="srd-welcome-mark">${mark}</span>
          </div>
          <p class="srd-welcome-site"></p>
          <h1 class="srd-welcome-title"></h1>
          <p class="srd-welcome-hint">Scroll down to begin</p>
        </div>
      </section>
      <div class="srd-viewport">
        <article class="srd-article">
          <header class="srd-meta">
            <p class="srd-site"></p>
            <h1 class="srd-title"></h1>
            <p class="srd-byline"></p>
          </header>
          <div class="srd-body"></div>
        </article>
      </div>
      <div class="srd-progress-bar" aria-hidden="true"><div class="srd-progress-fill"></div></div>
      <div class="srd-scrub" aria-hidden="true"></div>
      <div class="srd-scrub-label" aria-hidden="true" hidden></div>
      <button type="button" class="srd-book-btn" aria-label="Reader menu" aria-expanded="false" aria-controls="srd-settings-panel">
        <svg class="srd-book-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 6.6C10.2 5.3 7.7 4.7 3.8 4.9v12.6c3.9-.2 6.4.4 8.2 1.8 1.8-1.4 4.3-2 8.2-1.8V4.9c-3.9-.2-6.4.4-8.2 1.7z" />
          <path d="M12 6.6v12.7" />
        </svg>
      </button>
      <div id="srd-settings-panel" class="srd-settings" hidden>
        <div class="srd-settings-head">
          <div class="srd-settings-heading">
            <h2 class="srd-settings-title">Reader</h2>
            <p class="srd-progress" aria-live="polite"></p>
          </div>
          <button type="button" class="srd-exit" aria-label="Exit reader">Exit</button>
        </div>
        <div class="srd-segmented" role="tablist" aria-label="Reader menu" hidden>
          <button type="button" role="tab" class="srd-segment" data-view="contents" aria-controls="srd-view-contents">Contents</button>
          <button type="button" role="tab" class="srd-segment" data-view="settings" aria-controls="srd-view-settings">Settings</button>
        </div>
        <div class="srd-view" id="srd-view-contents" role="tabpanel" data-view="contents" hidden>
          <ol class="srd-toc"></ol>
        </div>
        <div class="srd-view" id="srd-view-settings" role="tabpanel" data-view="settings">
          <div class="srd-group" role="radiogroup" aria-label="Theme">${themeOptions}</div>
          <div class="srd-group" role="radiogroup" aria-labelledby="srd-font-label">
            <p class="srd-group-label" id="srd-font-label">Font</p>${fontOptions}
          </div>
          <div class="srd-group srd-steppers">${stepperRows}</div>
        </div>
        <button type="button" class="srd-settings-done">Done</button>
      </div>
    `;

    root.querySelectorAll(".srd-option-name[data-font]").forEach((el) => {
      const stack = FONT_STACKS[el.dataset.font];
      if (stack) el.style.fontFamily = stack;
    });

    const welcomeSite = root.querySelector(".srd-welcome-site");
    welcomeSite.textContent = siteName;
    welcomeSite.hidden = !siteName;

    root.querySelector(".srd-welcome-title").textContent = title;

    const faviconImg = root.querySelector(".srd-welcome-favicon");
    const markEl = root.querySelector(".srd-welcome-mark");
    if (faviconHref) {
      faviconImg.addEventListener("load", () => {
        faviconImg.hidden = false;
        markEl.hidden = true;
      });
      faviconImg.addEventListener("error", () => {
        faviconImg.hidden = true;
        markEl.hidden = false;
        faviconImg.removeAttribute("src");
      });
      faviconImg.src = faviconHref;
    }

    root.querySelector(".srd-site").textContent = siteName;
    root.querySelector(".srd-title").textContent = title;
    root.querySelector(".srd-byline").textContent = article.byline || "";
    root.querySelector(".srd-body").innerHTML = article.content || "";

    return root;
  }

  function renderProgress(root) {
    const btn = root.querySelector(".srd-book-btn");
    const fill = root.querySelector(".srd-progress-fill");
    const panelProgress = root.querySelector(".srd-progress");
    if (!btn || !fill || !panelProgress) return;

    const { page, pages } = pageProgress;
    const known = pages > 0;
    const long = readingLocked && known ? `Page ${page} of ${pages}` : "";
    if (!root.classList.contains("srd-scrubbing")) {
      fill.style.transform = `scaleX(${known ? Math.min(1, page / pages) : 0})`;
    }
    btn.setAttribute("aria-label", long ? `Reader menu, page ${page} of ${pages}` : "Reader menu");
    panelProgress.textContent = long;
    panelProgress.hidden = !long;
  }

  function wireChrome(root) {
    root.querySelector(".srd-exit").addEventListener("click", () => exitReader());

    const panel = root.querySelector(".srd-settings");
    const bookBtn = root.querySelector(".srd-book-btn");
    const done = root.querySelector(".srd-settings-done");
    const viewport = root.querySelector(".srd-viewport");

    function forgetSettingsAnchor() {
      clearTimeout(settingsAnchorTimer);
      settingsAnchor = undefined;
    }

    function closePanel() {
      forgetSettingsAnchor();
      panel.hidden = true;
      bookBtn.setAttribute("aria-expanded", "false");
    }

    const toc = wireContents(root, closePanel);

    bookBtn.addEventListener("click", () => {
      const open = panel.hidden;
      forgetSettingsAnchor();
      panel.hidden = !open;
      bookBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        syncForm(root);
        renderProgress(root);
        toc.render();
      }
    });
    done.addEventListener("click", closePanel);

    function applySetting(key, value) {
      // Typography reflows the columns immediately, so anchor before applying it.
      if (settingsAnchor === undefined) settingsAnchor = captureAnchor();
      const anchor = settingsAnchor;
      clearTimeout(settingsAnchorTimer);
      settingsAnchorTimer = setTimeout(forgetSettingsAnchor, 2000);
      settings = { ...settings, [key]: value };
      persistSettings({ [key]: value });
      applyTypography(root);
      syncForm(root);
      updateLayoutMode(root, anchor);
    }

    panel.querySelectorAll("[data-key]").forEach((el) => {
      el.addEventListener("change", () => applySetting(el.getAttribute("data-key"), el.value));
    });

    for (const def of STEPPERS) {
      const row = panel.querySelector(`[data-stepper="${def.key}"]`);
      row.querySelectorAll(".srd-step").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = clampStep(def, settings[def.key] + Number(btn.dataset.dir) * def.step);
          if (next !== settings[def.key]) applySetting(def.key, next);
        });
      });
    }

    // In-article links (TOC, footnotes, back-links): extraction rewrote them to "#id". A default
    // hash jump would scroll the paged box (or the host page), so flip to the target instead;
    // the resulting page change records the new reading position.
    viewport.addEventListener("click", (e) => {
      const link = e.composedPath().find((el) => el instanceof Element && el.matches("a[href]"));
      const href = link?.getAttribute("href");
      if (!href?.startsWith("#")) return;
      e.preventDefault();
      if (!pageFlip?.enabled) return;
      let id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch (_) {
        /* keep raw */
      }
      const article = root.querySelector(".srd-article");
      const target = id
        ? article.querySelector(`[id="${CSS.escape(id)}"], [name="${CSS.escape(id)}"]`)
        : null;
      if (target) pageFlip.goToElement(target);
      else if (!id || id === "top") pageFlip.goTo(0);
    });

    viewport.addEventListener("srd-page-change", (e) => {
      pageProgress = { page: e.detail.page, pages: e.detail.pages };
      renderProgress(root);
      if (readingLocked) scheduleAnchorUpdate();
      // Fires after every relayout too, so page numbers track typography and rotation.
      if (!panel.hidden) toc.render();
    });

    wireScrub(root);
  }

  /**
   * Contents entries: the article's h1–h4, or the kept in-article <nav> table of contents
   * when it lists more targets. `depth` is 0–3 relative to the shallowest entry.
   */
  function collectContents(root) {
    const body = root.querySelector(".srd-body");
    const clean = (s) => s.replace(/\s+/g, " ").trim();
    const fromHeadings = [...body.querySelectorAll("h1, h2, h3, h4")]
      .filter((el) => !el.closest("nav"))
      .map((el) => ({ el, level: Number(el.tagName[1]), text: clean(el.textContent) }))
      .filter((e) => e.text);
    const fromNav = [];
    const nav = body.querySelector("nav");
    for (const a of nav ? nav.querySelectorAll('a[href^="#"]') : []) {
      let id = a.getAttribute("href").slice(1);
      try {
        id = decodeURIComponent(id);
      } catch (_) {
        /* keep raw */
      }
      const el = id && body.querySelector(`[id="${CSS.escape(id)}"], [name="${CSS.escape(id)}"]`);
      const text = clean(a.textContent);
      if (!el || !text) continue;
      let level = 0;
      for (let p = a.parentElement; p && p !== nav; p = p.parentElement) if (/^(OL|UL)$/.test(p.tagName)) level++;
      fromNav.push({ el, level, text });
    }
    const entries = fromNav.length > fromHeadings.length ? fromNav : fromHeadings;
    const min = Math.min(...entries.map((e) => e.level));
    for (const e of entries) e.depth = Math.min(3, e.level - min);
    return entries;
  }

  /** Contents / Settings views of the reader menu. Returns { render } to refresh page numbers. */
  function wireContents(root, closePanel) {
    const entries = collectContents(root);
    const list = root.querySelector(".srd-toc");
    const segmented = root.querySelector(".srd-segmented");
    const segments = [...segmented.querySelectorAll(".srd-segment")];
    const views = [...root.querySelectorAll(".srd-view")];
    const hasContents = entries.length >= 2;

    function setView(view) {
      for (const s of segments) s.setAttribute("aria-selected", s.dataset.view === view ? "true" : "false");
      for (const v of views) v.hidden = v.dataset.view !== view;
    }

    const items = entries.map((entry) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "srd-toc-item";
      btn.dataset.depth = String(entry.depth);
      btn.innerHTML = `${CHECK_SVG}<span class="srd-toc-title"></span><span class="srd-toc-page"></span>`;
      btn.querySelector(".srd-toc-title").textContent = entry.text;
      btn.addEventListener("click", () => {
        if (pageFlip?.enabled) pageFlip.goToElement(entry.el);
        closePanel();
      });
      li.append(btn);
      list.append(li);
      return btn;
    });

    segmented.hidden = !hasContents;
    segments.forEach((s) => s.addEventListener("click", () => setView(s.dataset.view)));
    setView(hasContents ? "contents" : "settings");

    function render() {
      if (!hasContents || !pageFlip?.enabled) return;
      const pages = entries.map((e) => pageFlip.pageOfElement(e.el));
      let current = -1;
      pages.forEach((p, i) => {
        if (p != null && p <= pageFlip.pageIndex) current = i;
      });
      items.forEach((btn, i) => {
        btn.querySelector(".srd-toc-page").textContent = pages[i] == null ? "" : String(pages[i] + 1);
        if (i === current) btn.setAttribute("aria-current", "location");
        else btn.removeAttribute("aria-current");
      });
    }

    return { render };
  }

  /**
   * Scrubbing the progress bar: a touch target over the bar maps x to a page, the fill and a
   * "Page n of N" label follow the finger, and pages flip live (once per frame, unanimated).
   * The resulting page changes record the reading position like any other flip.
   */
  function wireScrub(root) {
    const scrub = root.querySelector(".srd-scrub");
    const label = root.querySelector(".srd-scrub-label");
    const fill = root.querySelector(".srd-progress-fill");
    let pointerId = null;
    let x = 0;
    let frame = 0;

    function paint() {
      frame = 0;
      if (!pageFlip?.enabled) return;
      const bar = scrub.getBoundingClientRect();
      const ratio = bar.width ? Math.min(1, Math.max(0, (x - bar.left) / bar.width)) : 0;
      const pages = pageFlip.pageCount;
      const page = Math.min(pages - 1, Math.floor(ratio * pages));
      fill.style.transform = `scaleX(${ratio})`;
      label.textContent = `Page ${page + 1} of ${pages}`;
      const half = label.offsetWidth / 2;
      const host = root.getBoundingClientRect();
      const left = Math.min(host.width - half - 8, Math.max(half + 8, x - host.left));
      label.style.left = `${left}px`;
      if (page !== pageFlip.pageIndex) pageFlip.jumpTo(page);
    }

    function end(e) {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      cancelAnimationFrame(frame);
      x = e.clientX;
      paint();
      root.classList.remove("srd-scrubbing");
      label.hidden = true;
      renderProgress(root);
    }

    scrub.addEventListener("pointerdown", (e) => {
      if (pointerId != null || !readingLocked || !pageFlip?.enabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      pointerId = e.pointerId;
      try {
        scrub.setPointerCapture(pointerId);
      } catch (_) {
        /* synthetic pointers can't be captured */
      }
      root.classList.add("srd-scrubbing");
      label.hidden = false;
      x = e.clientX;
      paint();
    });
    scrub.addEventListener("pointermove", (e) => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      if (!frame) frame = requestAnimationFrame(paint);
    });
    scrub.addEventListener("pointerup", end);
    scrub.addEventListener("pointercancel", end);
    // Keep Safari from treating the drag as a scroll, edge swipe or text selection.
    scrub.addEventListener("touchstart", (e) => e.cancelable && e.preventDefault(), { passive: false });
    scrub.addEventListener("touchmove", (e) => e.cancelable && e.preventDefault(), { passive: false });
  }

  function syncForm(root) {
    root.querySelectorAll("[data-key]").forEach((el) => {
      const key = el.getAttribute("data-key");
      const value = settings[key];
      if (el.type === "radio") el.checked = el.value === value;
      else el.value = value;
    });
    for (const def of STEPPERS) {
      const row = root.querySelector(`[data-stepper="${def.key}"]`);
      if (!row) continue;
      const value = settings[def.key];
      row.querySelector(".srd-step-value").textContent = `${value.toFixed(def.decimals)}${def.unit}`;
      row.querySelector('[data-dir="-1"]').disabled = value <= def.min;
      row.querySelector('[data-dir="1"]').disabled = value >= def.max;
    }
  }

  function persistSettings(partial) {
    try {
      chrome.runtime.sendMessage({ type: "setSettings", payload: partial });
    } catch (_) {
      /* storage may be unavailable outside extension context */
    }
  }

  function captureAnchor() {
    if (!readingLocked && entryAnchor) return toFlipAnchor(entryAnchor);
    return pageFlip?.enabled ? pageFlip.captureAnchor() : null;
  }

  /** Page turns and relayouts emit bursts of page changes; record the settled one. */
  function scheduleAnchorUpdate() {
    clearTimeout(anchorTimer);
    anchorTimer = setTimeout(() => {
      anchorTimer = null;
      if (active && readingLocked && pageFlip?.enabled) Position?.update(toBlockAnchor(pageFlip.captureAnchor()));
    }, 200);
  }

  /**
   * Paginate for the current layout: two columns per page when wide, one when narrow.
   * `anchor` (captured before whatever changed the layout) is the page to land on after.
   */
  function updateLayoutMode(root, anchor = captureAnchor()) {
    const viewport = root.querySelector(".srd-viewport");
    const body = root.querySelector(".srd-article");
    if (!viewport || !body) return;

    syncViewportSize();

    // Lay out the final mode even behind the cover so the reveal at lock is not a reflow.
    // The viewport ignores pointers until lock, so page-flip input stays inert.
    const wide = isWide();
    root.classList.toggle("srd-wide", wide);
    root.classList.toggle("srd-narrow", !wide);

    if (!pageFlip) {
      pageFlip = new global.SafariReaderPageFlip.PageFlipController(viewport, body, {
        columns: wide ? 2 : 1,
      });
    }
    pageFlip.setColumns(wide ? 2 : 1);
    pageFlip.gapOverride = applySegmentLayout(root, wide);
    updateFullscreenClasses(root);
    pageFlip.enable();
    pageFlip.restoreAnchor(anchor);
    renderProgress(root);
  }

  /** Rotation can reset or clamp the document scroll; re-pin it so Safari's toolbar stays collapsed. */
  function keepToolbarCollapsed() {
    if (!readingLocked) return;
    const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (readingScrollY > maxY) readingScrollY = maxY;
    const y = window.scrollY || window.pageYOffset || 0;
    if (Math.abs(readingScrollY - y) > 2) window.scrollTo(0, readingScrollY);
  }

  /**
   * Debounced repagination for resize / rotation. The anchor is taken at the first
   * event of a burst — the column box keeps its old pixel geometry until relayout —
   * and applied once the burst ends and layout has settled (two frames).
   */
  function scheduleRelayout(root) {
    if (!active) return;
    if (pendingAnchor === undefined) pendingAnchor = captureAnchor();
    // Resize the reader box right away so it tracks toolbar collapse / rotation frames.
    syncViewportSize();
    clearTimeout(relayoutTimer);
    relayoutTimer = setTimeout(() => {
      relayoutTimer = null;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!active || relayoutTimer) return;
          const anchor = settingsAnchor !== undefined ? settingsAnchor : pendingAnchor;
          pendingAnchor = undefined;
          if (blockedReason()) {
            exitReader({ flipAnchor: anchor });
            return;
          }
          updateLayoutMode(root, anchor === undefined ? captureAnchor() : anchor);
          keepToolbarCollapsed();
        })
      );
    }, RELAYOUT_DEBOUNCE_MS);
  }

  function watchViewport(root) {
    const onChange = () => scheduleRelayout(root);
    const onRotate = () => {
      scheduleRelayout(root);
      clearTimeout(rotationTimer);
      rotationTimer = setTimeout(onChange, ROTATION_SETTLE_MS);
    };
    const mq = window.matchMedia(ORIENTATION_MQ);
    const vv = window.visualViewport;
    const so = window.screen?.orientation;
    if (mq.addEventListener) mq.addEventListener("change", onRotate);
    else mq.addListener(onRotate);
    window.addEventListener("resize", onChange, { passive: true });
    window.addEventListener("orientationchange", onRotate, { passive: true });
    vv?.addEventListener("resize", onChange, { passive: true });
    so?.addEventListener?.("change", onRotate);
    // Leaving fullscreen (swipe from the edge) keeps the reader open; Safari's bars come back,
    // so repaginate for the smaller window like after a rotation.
    const onFullscreenChange = () => {
      if (!fullscreenElement()) ownFullscreen = false;
      onRotate();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    resizeObs = new ResizeObserver(onChange);
    resizeObs.observe(root.querySelector(".srd-viewport"));
    // Unfolding exits (keeping the page being read) once it holds for UNFOLD_CONFIRM_MS: near
    // the fold threshold posture can flicker. Other posture or segment changes repaginate.
    const offPosture = Posture?.onChange(() => {
      clearTimeout(unfoldTimer);
      if (Posture.governs(settings.openOn) && !Posture.isFoldedBook()) {
        const anchor = pendingAnchor !== undefined ? pendingAnchor : captureAnchor();
        const layout = { page: (pageFlip?.pageIndex ?? 0) + 1, key: layoutKey(root) };
        unfoldTimer = setTimeout(() => {
          if (active && Posture.governs(settings.openOn) && !Posture.isFoldedBook()) exitReader({ flipAnchor: anchor, layout });
        }, UNFOLD_CONFIRM_MS);
      } else {
        onRotate();
      }
    });

    viewportListeners = () => {
      if (mq.removeEventListener) mq.removeEventListener("change", onRotate);
      else mq.removeListener(onRotate);
      window.removeEventListener("resize", onChange, { passive: true });
      window.removeEventListener("orientationchange", onRotate, { passive: true });
      vv?.removeEventListener("resize", onChange, { passive: true });
      so?.removeEventListener?.("change", onRotate);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
      clearTimeout(rotationTimer);
      rotationTimer = null;
      clearTimeout(unfoldTimer);
      unfoldTimer = null;
      resizeObs.disconnect();
      resizeObs = null;
      offPosture?.();
    };
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  /** Element fullscreen (Safari's "Fullscreen API" feature flag on iPhone) hides Safari's bars. */
  /** Fullscreen will be used: the Fullscreen API exists and the "Use fullscreen" setting is on. */
  function fullscreenSupported() {
    return settings.useFullscreen === true && fullscreenAvailable();
  }

  function fullscreenAvailable() {
    const el = document.documentElement;
    return !!(
      (document.fullscreenEnabled && typeof el.requestFullscreen === "function") ||
      (document.webkitFullscreenEnabled && typeof el.webkitRequestFullscreen === "function")
    );
  }

  /**
   * Fullscreen the whole document (the reader host is a fixed overlay inside it, so its
   * page-scroll handling and host rules keep working). Must be called synchronously from a
   * user-activation handler. Resolves true when granted.
   */
  function requestReaderFullscreen() {
    if (fullscreenElement()) return Promise.resolve(true);
    if (!fullscreenSupported()) return Promise.resolve(false);
    const el = document.documentElement;
    let result;
    try {
      if (document.fullscreenEnabled && el.requestFullscreen) {
        result = el.requestFullscreen({ navigationUI: "hide" });
      } else {
        el.webkitRequestFullscreen();
      }
    } catch (_) {
      return Promise.resolve(false);
    }
    const granted = (ok) => {
      if (ok) ownFullscreen = true;
      return ok;
    };
    if (result && typeof result.then === "function") return result.then(() => granted(true), () => false);
    // Prefixed API: no promise, only change / error events.
    return new Promise((resolve) => {
      const done = (ok) => {
        document.removeEventListener("webkitfullscreenchange", onChange);
        document.removeEventListener("webkitfullscreenerror", onError);
        clearTimeout(timer);
        resolve(granted(ok));
      };
      const onChange = () => done(!!fullscreenElement());
      const onError = () => done(false);
      const timer = setTimeout(() => done(!!fullscreenElement()), 1500);
      document.addEventListener("webkitfullscreenchange", onChange);
      document.addEventListener("webkitfullscreenerror", onError);
    });
  }

  function leaveFullscreen() {
    const owned = ownFullscreen;
    ownFullscreen = false;
    if (!owned || !fullscreenElement()) return;
    try {
      const p = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen?.();
      p?.catch?.(() => {});
    } catch (_) {
      /* already left */
    }
  }

  /**
   * The cover paginates in the window with Safari's bars; a tap then reads in the taller
   * fullscreen window, where the same paragraph can be a page earlier. When nothing changed
   * since the last fullscreen session (same paragraph, pose and settings), use its page number.
   */
  function layoutKey(root) {
    return [root?.classList.contains("srd-wide"), root?.classList.contains("srd-folded"), settings.typeface, settings.fontSize, settings.lineHeight, settings.paragraphSpacing, settings.sideMargin].join("|");
  }

  function sameAnchor(a, b) {
    return !!a && !!b && a.blockIndex === b.blockIndex && a.offset === b.offset && a.snippet === b.snippet;
  }

  function setWelcomeHint(root, tap) {
    const hint = root.querySelector(".srd-welcome-hint");
    if (!hint) return;
    let page = entryAnchor && pageFlip?.pageIndex > 0 ? pageFlip.pageIndex + 1 : 0;
    const last = lastFullscreenRead;
    if (tap && page && last && sameAnchor(last.anchor, entryAnchor) && last.layout === layoutKey(root)) page = last.page;
    const resume = page > 1 ? `continue from page ${page}` : "begin";
    hint.textContent = `${tap ? "Tap" : "Scroll down"} to ${resume}`;
  }

  /** Fullscreen granted: reveal the pages. Refused: fall back to scroll-down-to-begin. */
  function onFullscreenResult(root, ok) {
    if (!active || readerRoot !== root || readingLocked) return;
    if (ok) lockInReading(root);
    else setWelcomeHint(root, false);
  }

  function stopWelcomeTracking() {
    if (welcomeGestureCleanup) {
      welcomeGestureCleanup();
      welcomeGestureCleanup = null;
    }
    if (welcomeScrollHandler) {
      window.removeEventListener("scroll", welcomeScrollHandler, { passive: true });
      welcomeScrollHandler = null;
    }
    if (welcomeObserver) {
      welcomeObserver.disconnect();
      welcomeObserver = null;
    }
  }

  /** True when `el` can still scroll vertically in the direction of finger delta `dy`. */
  function canScrollVertically(el, dy) {
    if (!el || el.scrollHeight <= el.clientHeight + 1) return false;
    if (dy > 0) return el.scrollTop > 0;
    if (dy < 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    return true;
  }

  /**
   * Reading phase: the document stays scrolled away from the top (spacer kept) so iOS
   * Safari keeps its toolbar collapsed. Document scroll is frozen by cancelling vertical
   * touch pans (except inside the settings panel) and re-pinning scrollY.
   */
  function holdReadingScroll(root) {
    readingScrollY = window.scrollY || window.pageYOffset || 0;
    let lastY = 0;
    let pinQueued = false;

    const onTouchStart = (e) => {
      if (e.touches.length === 1) lastY = e.touches[0].clientY;
    };
    const onTouchMove = (e) => {
      if (!readingLocked || e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      const dy = y - lastY;
      lastY = y;
      // Document listeners see the shadow host as target; the panel is only in the composed path.
      const panel = e.composedPath().find((el) => el instanceof Element && el.classList.contains("srd-settings"));
      if (panel && canScrollVertically(panel, dy)) return;
      if (e.cancelable) e.preventDefault();
    };
    const onScroll = () => {
      if (pinQueued) return;
      pinQueued = true;
      requestAnimationFrame(() => {
        pinQueued = false;
        if (!readingLocked) return;
        const y = window.scrollY || window.pageYOffset || 0;
        // Downward drift (lock-in momentum) keeps the toolbar collapsed, so follow it;
        // only moving back toward the top is undone.
        if (y > readingScrollY) readingScrollY = y;
        else if (readingScrollY - y > 2) window.scrollTo(0, readingScrollY);
      });
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("scroll", onScroll, { passive: true });
    readingHold = () => {
      document.removeEventListener("touchstart", onTouchStart, { passive: true });
      document.removeEventListener("touchmove", onTouchMove, { passive: false });
      window.removeEventListener("scroll", onScroll, { passive: true });
    };
  }

  function teardownScrollHold() {
    stopWelcomeTracking();
    if (readingHold) {
      readingHold();
      readingHold = null;
    }
    const spacer = document.getElementById(WELCOME_SPACER_ID);
    if (spacer) spacer.remove();
    document.documentElement.classList.remove("srd-welcome-phase", "srd-reading-phase");
  }

  function applyWelcomeScrollOffset(root, scrollY) {
    const welcome = root.querySelector(".srd-welcome");
    if (!welcome) return;
    const vh = window.innerHeight || 1;
    const y = Math.max(0, Math.min(scrollY, vh));
    welcome.style.transform = `translate3d(0, ${-y}px, 0)`;
    const fade = Math.max(0, 1 - scrollY / (vh * 0.85));
    welcome.style.opacity = String(fade);
  }

  /**
   * After the user scrolls past the cover (real gesture), lock reading mode.
   * The spacer and current scroll offset are kept (scrolling back to the top would
   * re-expand Safari's toolbar); further document scroll is frozen instead.
   * Layout was already computed behind the cover, so this only reveals it.
   */
  function lockInReading(root) {
    if (!active || readingLocked) return;
    readingLocked = true;

    stopWelcomeTracking();
    document.documentElement.classList.remove("srd-welcome-phase");
    document.documentElement.classList.add("srd-reading-phase");
    holdReadingScroll(root);

    root.classList.remove("srd-welcome-mode");
    root.classList.add("srd-reading");

    const welcome = root.querySelector(".srd-welcome");
    if (welcome) welcome.remove();

    updateLayoutMode(root);
    if (pageFlip?.enabled) pageFlip.relayout();
    // The lock gesture is still collapsing Safari's toolbar; re-measure once it settles.
    scheduleRelayout(root);
  }

  /**
   * Welcome / cover gate: fixed reader still covers the host; document scroll is
   * briefly unlocked with a spacer so a real user pan can collapse iOS Safari chrome.
   * Cover translates with scrollY until the lock threshold.
   */
  function startWelcomeGate(root) {
    readingLocked = false;
    document.documentElement.classList.add("srd-welcome-phase");
    document.body.style.top = "";

    let spacer = document.getElementById(WELCOME_SPACER_ID);
    if (!spacer) {
      spacer = document.createElement("div");
      spacer.id = WELCOME_SPACER_ID;
      spacer.setAttribute("aria-hidden", "true");
      // Sized off the longer viewport side so rotating to landscape never clamps the
      // held reading offset (a clamp toward the top re-expands Safari's toolbar).
      spacer.style.cssText =
        "display:block;position:relative;width:1px;height:max(220vh,220vw);margin:0;padding:0;border:0;pointer-events:none;visibility:hidden;";
      document.body.appendChild(spacer);
    }

    const sentinel = document.createElement("div");
    sentinel.className = "srd-welcome-sentinel";
    sentinel.setAttribute("aria-hidden", "true");
    sentinel.style.cssText =
      "position:absolute;left:0;top:62vh;width:1px;height:1px;pointer-events:none;visibility:hidden;";
    spacer.appendChild(sentinel);

    applyWelcomeScrollOffset(root, 0);

    // Safari scrolls on its own while the reader mounts (viewport-fit / viewport reconfig,
    // scroll restoration, clamping the shrunken document); only a user gesture may lift
    // the cover, and anything before one is snapped back to the top.
    let gestureSeen = false;
    const onGesture = () => {
      gestureSeen = true;
    };
    const gestureEvents = ["touchstart", "touchmove", "wheel", "keydown"];
    for (const type of gestureEvents) document.addEventListener(type, onGesture, { passive: true });
    welcomeGestureCleanup = () => {
      for (const type of gestureEvents) document.removeEventListener(type, onGesture, { passive: true });
    };

    welcomeScrollHandler = () => {
      if (!active || readingLocked) return;
      const y = window.scrollY || window.pageYOffset || 0;
      if (!gestureSeen) {
        if (y > 1) window.scrollTo(0, 0);
        applyWelcomeScrollOffset(root, 0);
        return;
      }
      applyWelcomeScrollOffset(root, y);
      const vh = window.innerHeight || 1;
      if (y >= vh * WELCOME_LOCK_RATIO) {
        lockInReading(root);
      }
    };
    window.addEventListener("scroll", welcomeScrollHandler, { passive: true });

    if (typeof IntersectionObserver === "function") {
      welcomeObserver = new IntersectionObserver(
        (entries) => {
          if (!active || readingLocked || !gestureSeen) return;
          for (const entry of entries) {
            // Sentinel starts in view; once it leaves above the viewport, user has begun.
            if (!entry.isIntersecting && entry.boundingClientRect.top < 0) {
              lockInReading(root);
              return;
            }
          }
        },
        { threshold: 0, root: null }
      );
      welcomeObserver.observe(sentinel);
    }

    // With fullscreen available the cover is "Tap to begin": the tap is the user activation
    // fullscreen needs. Scrolling past the cover still works as before.
    const welcome = root.querySelector(".srd-welcome");
    if (welcome && fullscreenAvailable()) {
      welcome.addEventListener("click", () => {
        if (!active || readingLocked || !fullscreenSupported()) return;
        requestReaderFullscreen().then((ok) => onFullscreenResult(root, ok));
      });
    }

    // Land on the cover without relying on auto-scroll for chrome minimize.
    try {
      window.scrollTo(0, 0);
    } catch (_) {
      /* ignore */
    }
  }

  let entering = null;

  /** Async: the shadow stylesheet must apply before the first pagination pass. */
  async function enterReader(article, opts = {}) {
    if (settings.disabled) return { ok: false, error: "disabled" };
    if (active) return { ok: true, already: true };
    if (entering) return entering;
    if (!article) return { ok: false, error: "no-article" };
    const blocked = blockedReason();
    if (blocked) return { ok: false, error: blocked };
    entering = mountReader(article, opts).finally(() => {
      entering = null;
    });
    return entering;
  }

  /**
   * `opts.fullscreen`: promise from requestReaderFullscreen() made in the tap that opened the
   * reader (corner button); when it is granted the cover is skipped.
   */
  async function mountReader(article, { reason, anchor, fullscreen } = {}) {
    cancelRestoreHold();
    const root = buildShell(article);
    applyTypography(root);
    wireChrome(root);
    const host = await createHost(root);
    if (settings.disabled) return { ok: false, error: "disabled" };

    hostEl = host;
    readerRoot = root;
    coverViewport();
    syncViewportSize();
    lockedScrollY = window.scrollY || window.pageYOffset || 0;
    readingLocked = false;
    entryAnchor = anchor || null;
    document.documentElement.classList.add("srd-active");
    document.body.appendChild(host);
    active = true;
    // WebKit can ignore sheets adopted while the host was detached; re-adopting once
    // connected makes it re-evaluate them before the first pagination pass.
    const shadow = host.shadowRoot;
    if (shadow.adoptedStyleSheets?.length) shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets];
    syncPageBackground(root);

    updateLayoutMode(root);
    setWelcomeHint(root, fullscreenSupported());
    startWelcomeGate(root);
    watchViewport(root);
    if (fullscreen) fullscreen.then((ok) => onFullscreenResult(root, ok));
    notifyReaderChange();

    root.dataset.enterReason = reason || "manual";
    return { ok: true };
  }

  /**
   * Back to the normal page, scrolled to the paragraph being read. `flipAnchor` is a
   * page-flip anchor captured before a rotation changed the geometry.
   */
  function notifyReaderChange() {
    document.dispatchEvent(new CustomEvent("srd-reader-change", { detail: { active } }));
  }

  /**
   * Keep the normal page on `anchor` while the exit settles. Restoring the page's viewport meta
   * relayouts it, Safari's bars coming back resize it, and leaving fullscreen makes WebKit
   * scroll back to where the page was when fullscreen began (the reader's cover), after our
   * handlers run. Any touch, wheel or key hands the scroll back to the user.
   */
  function holdRestoredPage(anchor, wasFullscreen) {
    cancelRestoreHold();
    const reapply = () => {
      if (!active) Position.restorePage(anchor);
    };
    const later = () => setTimeout(reapply, 60);
    const timers = [setTimeout(reapply, 300)];
    const inputs = ["touchstart", "wheel", "keydown"];
    const events = ["fullscreenchange", "webkitfullscreenchange"];
    const stop = () => cancelRestoreHold();
    for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });
    for (const type of events) document.addEventListener(type, later);
    window.addEventListener("resize", later, { passive: true });
    const holdMs = wasFullscreen ? RESTORE_HOLD_FULLSCREEN_MS : RESTORE_HOLD_MS;
    timers.push(setTimeout(() => (reapply(), stop()), holdMs));
    restoreHold = () => {
      timers.forEach(clearTimeout);
      for (const type of inputs) window.removeEventListener(type, stop, { capture: true, passive: true });
      for (const type of events) document.removeEventListener(type, later);
      window.removeEventListener("resize", later, { passive: true });
    };
  }

  function cancelRestoreHold() {
    if (!restoreHold) return;
    const off = restoreHold;
    restoreHold = null;
    off();
  }

  /** `layout`: { page, key } as shown before whatever triggered the exit relaid the pages out. */
  function exitReader({ flipAnchor, layout } = {}) {
    const wasFullscreen = ownFullscreen && !!fullscreenElement();
    leaveFullscreen();
    clearTimeout(anchorTimer);
    anchorTimer = null;
    let anchor = null;
    if (active && readingLocked) anchor = toBlockAnchor(flipAnchor || pageFlip?.captureAnchor());
    if (anchor) Position?.update(anchor);
    if (anchor && wasFullscreen && pageFlip) {
      const shown = layout || { page: pageFlip.pageIndex + 1, key: layoutKey(readerRoot) };
      lastFullscreenRead = { anchor, page: shown.page, layout: shown.key };
    }
    else if (anchor) lastFullscreenRead = null;
    anchor = anchor || Position?.current() || null;
    Position?.flush();

    teardownScrollHold();
    if (viewportListeners) {
      viewportListeners();
      viewportListeners = null;
    }
    clearTimeout(relayoutTimer);
    relayoutTimer = null;
    pendingAnchor = undefined;
    pageProgress = { page: 0, pages: 0 };
    if (hostEl) hostEl.remove();
    hostEl = null;
    readerRoot = null;
    restoreViewport();
    document.documentElement.classList.remove("srd-active");
    document.documentElement.style.removeProperty("--srd-page-bg");
    document.body.style.top = "";
    entryAnchor = null;
    if (anchor && Position?.restorePage(anchor)) {
      holdRestoredPage(anchor, wasFullscreen);
    } else {
      window.scrollTo(0, lockedScrollY || 0);
    }
    if (pageFlip) {
      pageFlip.disable();
      pageFlip = null;
    }
    active = false;
    readingLocked = false;
    notifyReaderChange();
    return { ok: true };
  }

  function toggleReader(article, opts) {
    if (active) return exitReader();
    return enterReader(article, opts);
  }

  function setSettings(next) {
    const anchor = captureAnchor();
    settings = normalizeSettings(next);
    const root = readerRoot;
    if (root) syncForm(root);
    if (root) {
      applyTypography(root);
      if (settings.disabled) {
        exitReader();
        return;
      }
      if (!settings.useFullscreen) leaveFullscreen();
      updateLayoutMode(root, anchor);
      if (!readingLocked) setWelcomeHint(root, fullscreenSupported());
    }
  }

  function getSettings() {
    return { ...settings };
  }

  const darkMq = window.matchMedia?.(DARK_MQ);
  const onAppearanceChange = () => {
    if (readerRoot && settings.theme === "auto") applyTypography(readerRoot);
  };
  if (darkMq?.addEventListener) darkMq.addEventListener("change", onAppearanceChange);
  else darkMq?.addListener?.(onAppearanceChange);

  function isActive() {
    return active;
  }

  function isReadingLocked() {
    return readingLocked;
  }

  global.SafariReaderUI = {
    enterReader,
    exitReader,
    toggleReader,
    setSettings,
    getSettings,
    isActive,
    isReadingLocked,
    isWide,
    blockedReason,
    fullscreenSupported,
    fullscreenAvailable,
    measureInsets,
    requestFullscreen: requestReaderFullscreen,
    leaveFullscreen,
    normalizeSettings,
    FONTS,
    THEMES,
    resolvedTheme,
    DARK_MQ,
    DEFAULTS,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
