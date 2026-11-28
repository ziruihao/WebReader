/**
 * Device Posture + Viewport Segments (Safari 27.1 on iPhone Duo, behind feature flags).
 *
 * What auto-opens the reader ("Open reader on" setting):
 * - "fold": book pose only. Rotation never auto-enters, even when posture can't be detected.
 * - "rotate": landscape, as on any iPhone.
 * - "auto" (default): "fold" whenever there is any sign this is a foldable — the posture API
 *   exists (its flags are off by default, so this alone is not enough), this device has
 *   reported "folded" before, or the screen has iPhone Duo's short side (382 pt outer,
 *   669 pt inner display); "rotate" otherwise.
 * In fold mode, book pose (folded, segments side by side or unknown, in any orientation)
 * shows the reader and continuous / laptop pose (segments stacked) goes back to the page.
 */
(function (global) {
  "use strict";

  const FOLDABLE_KEY = "srd:foldable";
  const FOLDED_MQ = "(device-posture: folded)";
  const CONTINUOUS_MQ = "(device-posture: continuous)";
  const STACKED_MQ = "(vertical-viewport-segments: 2)";
  const SIDE_BY_SIDE_MQ = "(horizontal-viewport-segments: 2)";
  /** Short side of iPhone Duo's displays in CSS px (outer 382, inner 669); no other iPhone or iPad matches. */
  const DUO_SHORT_SIDES = [382, 669];

  let foldableSeen = false;

  function storage() {
    const s = global.browser?.storage?.local || global.chrome?.storage?.local;
    return s && typeof s.get === "function" ? s : null;
  }

  function matches(query) {
    try {
      return global.matchMedia(query).matches;
    } catch (_) {
      return false;
    }
  }

  // WebKit echoes unknown media features back from matchMedia().media instead of "not all",
  // so support is detected by one of the feature's values matching.
  function postureQuerySupported() {
    return matches(FOLDED_MQ) || matches(CONTINUOUS_MQ);
  }

  function segmentsQuerySupported() {
    return [1, 2].some((n) => matches(`(horizontal-viewport-segments: ${n})`) || matches(`(vertical-viewport-segments: ${n})`));
  }

  function supported() {
    return !!global.navigator?.devicePosture || postureQuerySupported();
  }

  function segmentsSupported() {
    return (!!global.viewport && "segments" in global.viewport) || segmentsQuerySupported();
  }

  function looksLikeDuoScreen() {
    const w = global.screen?.width || 0;
    const h = global.screen?.height || 0;
    if (!w || !h) return false;
    const short = Math.min(w, h);
    return DUO_SHORT_SIDES.some((s) => Math.abs(short - s) <= 1);
  }

  /** "folded" | "continuous" | null when the API is unavailable. */
  function type() {
    const t = global.navigator?.devicePosture?.type;
    let result = t === "folded" || t === "continuous" ? t : null;
    if (!result && matches(FOLDED_MQ)) result = "folded";
    if (!result && matches(CONTINUOUS_MQ)) result = "continuous";
    if (result === "folded") noteFolded();
    return result;
  }

  /** Viewport segments as plain rects (client coordinates), or null when unknown. */
  function segments() {
    const list = global.viewport?.segments;
    if (!list || typeof list.length !== "number" || !list.length) return null;
    return Array.from(list, (r) => {
      const left = r.left ?? r.x;
      const top = r.top ?? r.y;
      return { left, top, width: r.width, height: r.height, right: left + r.width, bottom: top + r.height };
    });
  }

  /** The two side-by-side segments [left, right] of book pose, or null. */
  function bookSegments() {
    const segs = segments();
    if (!segs || segs.length !== 2) return null;
    const [a, b] = [...segs].sort((x, y) => x.left - y.left);
    const sideBySide = b.left >= a.right - 1 && Math.abs(a.top - b.top) < 2 && Math.abs(a.height - b.height) < 2;
    return sideBySide ? [a, b] : null;
  }

  /**
   * Laptop pose: only when segments show the hinge running across the screen. Without
   * segment data (Viewport Segments flag off) the viewport's shape says nothing about the
   * hinge — iPhone Duo held landscape and folded is book pose — so a fold counts as book.
   */
  function isStacked() {
    const segs = segments();
    if (segs && segs.length === 2) return !bookSegments();
    if (segmentsQuerySupported()) return matches(STACKED_MQ);
    return false;
  }

  /** Book pose: folded with the fold running top to bottom. */
  function isFoldedBook() {
    if (type() !== "folded") return false;
    return matches(SIDE_BY_SIDE_MQ) || !isStacked();
  }

  function noteFolded() {
    if (foldableSeen) return;
    foldableSeen = true;
    try {
      storage()?.set({ [FOLDABLE_KEY]: true });
    } catch (_) {
      /* storage unavailable */
    }
  }

  /** { mode: "fold" | "rotate", why } for the "Open reader on" setting. */
  function activation(openOn = "auto") {
    if (openOn === "fold" || openOn === "rotate") return { mode: openOn, why: "setting" };
    type();
    if (supported()) return { mode: "fold", why: "posture API present" };
    if (foldableSeen) return { mode: "fold", why: "seen folded before" };
    if (looksLikeDuoScreen()) return { mode: "fold", why: "iPhone Duo screen size" };
    return { mode: "rotate", why: "no foldable detected" };
  }

  /** True when posture, not rotation, decides whether the reader auto-opens. */
  function governs(openOn) {
    return activation(openOn).mode === "fold";
  }

  /** What Safari reports here, for the diagnostics line in the popup / settings page. */
  function report(openOn) {
    const segs = segments();
    const { mode, why } = activation(openOn);
    return {
      postureApi: !!global.navigator?.devicePosture,
      postureMediaQuery: postureQuerySupported(),
      posture: type(),
      segmentsApi: segmentsSupported(),
      segments: segs ? segs.length : null,
      segmentRects: segs ? segs.map((s) => [s.left, s.top, s.width, s.height].map(Math.round)) : null,
      bookPose: isFoldedBook(),
      knownFoldable: foldableSeen,
      screen: `${global.screen?.width || 0}×${global.screen?.height || 0}`,
      viewport: `${global.innerWidth}×${global.innerHeight}`,
      duoScreen: looksLikeDuoScreen(),
      openOn: openOn || "auto",
      mode,
      why,
      at: new Date().toISOString(),
    };
  }

  function load() {
    const s = storage();
    if (!s) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (r) => {
        if (r?.[FOLDABLE_KEY]) foldableSeen = true;
        resolve();
      };
      try {
        const p = s.get(FOLDABLE_KEY, done);
        if (p && typeof p.then === "function") p.then(done, () => resolve());
      } catch (_) {
        resolve();
      }
    });
  }

  /** Calls `fn` on posture or segment-layout changes. Returns an unsubscribe function. */
  function onChange(fn) {
    const offs = [];
    const dp = global.navigator?.devicePosture;
    if (dp?.addEventListener) {
      dp.addEventListener("change", fn);
      offs.push(() => dp.removeEventListener("change", fn));
    }
    for (const query of [FOLDED_MQ, SIDE_BY_SIDE_MQ, STACKED_MQ]) {
      let mq;
      try {
        mq = global.matchMedia(query);
      } catch (_) {
        continue;
      }
      if (!mq.addEventListener) continue;
      mq.addEventListener("change", fn);
      offs.push(() => mq.removeEventListener("change", fn));
    }
    return () => offs.forEach((off) => off());
  }

  global.SafariReaderPosture = {
    supported,
    type,
    segments,
    bookSegments,
    isFoldedBook,
    activation,
    governs,
    report,
    load,
    onChange,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
