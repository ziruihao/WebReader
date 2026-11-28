/**
 * "Full-width pages": on iPhone Duo's closed outer display Safari lays pages out at a
 * device-width (382) narrower than the screen (466) and keeps them out of the strip on the
 * right where its buttons sit. Rewriting the viewport meta to the real screen width at
 * scale 1 makes the page lay out across the whole display, with Safari's buttons floating
 * over it (the same approach as the Roomy Web / Duo Stretch extensions).
 *
 * - Applies only when the page's own layout is clearly narrower than the screen in the
 *   current orientation, so other iPhones, the open Duo and desktop-width pages are untouched.
 * - The extra width would let the page pan sideways under the strip; that is suppressed.
 * - Fixed / sticky bars at the top keep their content out of the strip so menus stay tappable.
 * - Off, and while the reader is open (it handles the viewport itself), the site's own meta
 *   is restored. Rotation, fold changes and the site rewriting its meta are re-measured.
 */
(function (global) {
  "use strict";

  const ROOT_CLASS = "srd-full-width";
  const ORIGINAL_ATTR = "data-srd-fw-original";
  const CREATED_ATTR = "data-srd-fw-created";
  const BAR_ATTR = "data-srd-fw-bar";
  /** Below this the difference is rounding or a scrollbar, not Safari's strip. */
  const MIN_GAIN_PX = 24;
  const SETTLE_MS = 120;
  const RESCAN_MS = 1000;

  let wanted = false;
  let suspended = false;
  let applied = null; // { base, target, content }
  let skip = null;
  let writing = false;
  let measureTimer = null;
  let rescanTimer = null;
  let observer = null;
  const bars = new Map();

  function meta() {
    return document.querySelector('meta[name="viewport" i]');
  }

  /** screen.width / height don't swap with rotation on iOS; pick the side across the view. */
  function screenWidth() {
    const w = global.screen?.width || 0;
    const h = global.screen?.height || 0;
    const landscape = global.matchMedia?.("(orientation: landscape)").matches;
    return landscape ? Math.max(w, h) : Math.min(w, h);
  }

  /** "Request Desktop Website" reports a Mac; such pages lay out at desktop widths anyway. */
  function desktopMode() {
    return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  }

  function write(m, content) {
    writing = true;
    m.setAttribute("content", content);
    Promise.resolve().then(() => (writing = false));
  }

  function siteContent() {
    const m = meta();
    if (!m || m.hasAttribute(CREATED_ATTR)) return null;
    return m.hasAttribute(ORIGINAL_ATTR) ? m.getAttribute(ORIGINAL_ATTR) : m.getAttribute("content");
  }

  function restoreMeta() {
    const m = meta();
    if (!m) return;
    writing = true;
    if (m.hasAttribute(CREATED_ATTR)) m.remove();
    else if (m.hasAttribute(ORIGINAL_ATTR)) {
      m.setAttribute("content", m.getAttribute(ORIGINAL_ATTR));
      m.removeAttribute(ORIGINAL_ATTR);
    }
    Promise.resolve().then(() => (writing = false));
  }

  /**
   * Same rewrite Roomy Web makes (read off the device): the site's directives in their order,
   * with width = screen width, initial-scale and minimum-scale = 1, and shrink-to-fit=no, e.g.
   * "width=device-width, initial-scale=1.0, user-scalable=yes, minimum-scale=0.25, maximum-scale=5.0"
   * → "width=466,initial-scale=1,user-scalable=yes,minimum-scale=1,maximum-scale=5.0,shrink-to-fit=no".
   */
  function widened(original, target) {
    const forced = { width: String(target), "initial-scale": "1", "minimum-scale": "1" };
    const seen = new Set();
    const parts = [];
    for (const raw of (original || "").split(/[,;]/)) {
      const p = raw.trim();
      if (!p) continue;
      const key = p.split("=")[0].trim().toLowerCase();
      if (key === "shrink-to-fit") continue;
      if (key in forced) {
        if (seen.has(key)) continue;
        seen.add(key);
        parts.push(`${key}=${forced[key]}`);
      } else parts.push(p.replace(/\s*=\s*/, "="));
    }
    if (!seen.has("width")) parts.unshift(`width=${target}`);
    for (const k of ["initial-scale", "minimum-scale"]) if (!seen.has(k)) parts.push(`${k}=${forced[k]}`);
    return [...parts, "shrink-to-fit=no"].join(",");
  }

  function setMeta(target) {
    let m = meta();
    if (!m) {
      m = document.createElement("meta");
      m.name = "viewport";
      m.setAttribute(CREATED_ATTR, "");
      (document.head || document.documentElement).appendChild(m);
    } else if (!m.hasAttribute(ORIGINAL_ATTR) && !m.hasAttribute(CREATED_ATTR)) {
      m.setAttribute(ORIGINAL_ATTR, m.getAttribute("content") || "");
    }
    const content = widened(m.hasAttribute(CREATED_ATTR) ? "" : m.getAttribute(ORIGINAL_ATTR), target);
    if (m.getAttribute("content") !== content) write(m, content);
    return content;
  }

  // ---- top bars ----

  function restoreBars() {
    for (const [el, saved] of bars) {
      for (const [prop, v] of Object.entries(saved)) {
        if (v) el.style.setProperty(prop, v.value, v.priority);
        else el.style.removeProperty(prop);
      }
      el.removeAttribute(BAR_ATTR);
    }
    bars.clear();
  }

  function clearBar(el, strip) {
    if (bars.has(el)) return;
    const cs = getComputedStyle(el);
    const saved = {};
    for (const prop of ["padding-right", "box-sizing"]) {
      const value = el.style.getPropertyValue(prop);
      saved[prop] = value ? { value, priority: el.style.getPropertyPriority(prop) } : null;
    }
    bars.set(el, saved);
    el.setAttribute(BAR_ATTR, "");
    if (cs.boxSizing !== "border-box") el.style.setProperty("box-sizing", "border-box", "important");
    el.style.setProperty("padding-right", `${(parseFloat(cs.paddingRight) || 0) + strip}px`, "important");
  }

  function scanBars() {
    rescanTimer = null;
    if (!applied) return;
    const strip = applied.target - applied.base;
    for (const el of [...bars.keys()]) if (!el.isConnected) bars.delete(el);
    for (const el of document.body?.querySelectorAll("*") || []) {
      if (bars.has(el) || el.id?.startsWith("safari-reader-duo")) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" && cs.position !== "sticky") continue;
      const r = el.getBoundingClientRect();
      if (r.top > 1 || r.height <= 0 || r.width < applied.target / 2 || r.right <= applied.base + 1) continue;
      clearBar(el, strip);
    }
  }

  function scheduleScan() {
    if (applied && !rescanTimer) rescanTimer = setTimeout(scanBars, RESCAN_MS);
  }

  // ---- sideways lock ----

  function onScroll() {
    if (!applied || global.scrollX === 0) return;
    if ((global.visualViewport?.scale ?? 1) > 1.01) return; // the user zoomed in: let them pan
    global.scrollTo(0, global.scrollY);
  }

  // ---- apply / measure ----

  function clear() {
    clearTimeout(measureTimer);
    clearTimeout(rescanTimer);
    measureTimer = rescanTimer = null;
    restoreBars();
    document.documentElement.classList.remove(ROOT_CLASS);
    document.documentElement.style.removeProperty("--srd-fw-strip");
    applied = null;
    restoreMeta();
  }

  /** Lay the page out with the site's meta, then widen it if Safari left part of the screen. */
  function measure() {
    measureTimer = null;
    if (!wanted || suspended) return;
    const base = document.documentElement.clientWidth;
    const target = screenWidth();
    if (desktopMode()) skip = "desktop website";
    else if (!target || base + MIN_GAIN_PX > target) skip = `page ${base} already fills screen ${target}`;
    else skip = null;
    if (skip) return;
    const content = setMeta(target);
    applied = { base, target, content };
    document.documentElement.classList.add(ROOT_CLASS);
    document.documentElement.style.setProperty("--srd-fw-strip", `${target - base}px`);
    setTimeout(scanBars, SETTLE_MS * 2);
  }

  function remeasure() {
    clearTimeout(measureTimer);
    restoreBars();
    document.documentElement.classList.remove(ROOT_CLASS);
    document.documentElement.style.removeProperty("--srd-fw-strip");
    applied = null;
    restoreMeta();
    // Safari re-lays the page out a frame or two after the meta changes.
    measureTimer = setTimeout(measure, SETTLE_MS);
  }

  function onViewportChange() {
    if (!wanted || suspended || writing) return;
    // Our own widening resizes the layout too: only a new screen width means a new posture.
    if (applied && applied.target === screenWidth()) return;
    if (!applied && measureTimer) return;
    remeasure();
  }

  function onMutations(records) {
    if (writing || suspended || !wanted) return;
    let metaChanged = false;
    for (const r of records) {
      const t = r.target;
      if (t.nodeName === "META" || [...(r.addedNodes || [])].some((n) => n.nodeName === "META")) metaChanged = true;
    }
    if (metaChanged) {
      // The site rewrote its viewport: that becomes the original, and we measure again.
      const m = meta();
      if (m && !m.hasAttribute(CREATED_ATTR) && applied && m.getAttribute("content") !== applied.content) {
        m.setAttribute(ORIGINAL_ATTR, m.getAttribute("content") || "");
      }
      remeasure();
    } else scheduleScan();
  }

  function listen(on) {
    if (on === !!observer) return;
    const method = on ? "addEventListener" : "removeEventListener";
    global[method]("resize", onViewportChange, { passive: true });
    global[method]("orientationchange", onViewportChange, { passive: true });
    global[method]("scroll", onScroll, { passive: true });
    if (on) {
      observer = new MutationObserver(onMutations);
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["content", "class"] });
    } else {
      observer.disconnect();
      observer = null;
    }
  }

  /** Bring the page in line with the setting. Safe to call repeatedly. */
  function apply(on) {
    wanted = !!on;
    if (!wanted) {
      listen(false);
      clear();
      skip = null;
      return;
    }
    listen(true);
    if (!suspended && !applied && !measureTimer) measure();
  }

  /** The reader takes over the viewport: give it the site's own meta. */
  function suspend() {
    suspended = true;
    clear();
  }

  function resume() {
    if (!suspended) return;
    suspended = false;
    if (wanted) remeasure();
  }

  /** A fold / posture change Safari may not report as a resize. */
  function refresh() {
    onViewportChange();
  }

  function state() {
    if (!wanted) return { mode: "off", site: siteContent() };
    if (suspended) return { mode: "reader open", site: siteContent() };
    if (applied) return { mode: "on", base: applied.base, target: applied.target, applied: applied.content, bars: bars.size, site: siteContent() };
    return { mode: "not needed", why: skip || "measuring", site: siteContent() };
  }

  global.SafariReaderFullWidth = { apply, suspend, resume, refresh, state };
})(typeof globalThis !== "undefined" ? globalThis : window);
