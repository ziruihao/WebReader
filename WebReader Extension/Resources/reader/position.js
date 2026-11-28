/**
 * Shared reading position for reader and normal page.
 *
 * An anchor is { blockIndex, offset, snippet, blocks, ts }:
 *   blockIndex — index among the extracted article's text blocks (as rendered in the reader)
 *   offset     — non-whitespace characters before the position inside that block
 *                (whitespace differs between page and extracted markup, visible text does not)
 *   snippet    — normalized start of the block's text, used to match blocks across both DOMs
 *   blocks     — extracted block count, so a fallback can map by relative position
 * Persisted per article in storage.local under "pos:<normalized url>", capped LRU.
 */
(function (global) {
  "use strict";

  const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, dt, dd, td, th";
  const SNIPPET_LEN = 64;
  const KEY_PREFIX = "pos:";
  const MAX_ENTRIES = 200;
  const SAVE_THROTTLE_MS = 800;
  const TRACKING_PARAMS = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref|ref_src|ref_url|source|si|_hsenc|_hsmi|mkt_tok|cmpid|ocid)$/i;
  /** Restored text sits this far below the top edge (or below a sticky header). */
  const TOP_PAD = 12;

  function normalize(s) {
    return (s || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function snippetOf(el) {
    return normalize(el.textContent).slice(0, SNIPPET_LEN);
  }

  /** Leaf text blocks in document order (a block containing another block is skipped). */
  function blocksIn(root) {
    if (!root) return [];
    const out = [];
    for (const el of root.querySelectorAll(BLOCK_SELECTOR)) {
      if (el.querySelector(BLOCK_SELECTOR)) continue;
      if (!/\S/.test(el.textContent)) continue;
      out.push(el);
    }
    return out;
  }

  function nonSpaceCount(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (!/\s/.test(s[i])) n++;
    return n;
  }

  /** Non-whitespace characters in `block` before (node, offset). */
  function countChars(block, node, offset) {
    const range = document.createRange();
    range.selectNodeContents(block);
    try {
      range.setEnd(node, offset);
    } catch (_) {
      return 0;
    }
    return nonSpaceCount(range.toString());
  }

  /** Text position in `block` after `count` non-whitespace characters. */
  function locate(block, count) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let last = null;
    let seen = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const data = node.data;
      for (let i = 0; i < data.length; i++) {
        if (/\s/.test(data[i])) continue;
        if (seen === count) return { node, offset: i };
        seen++;
      }
      last = node;
    }
    return last ? { node: last, offset: last.data.length } : { node: block, offset: 0 };
  }

  /**
   * Block in `blocks` that `anchor` refers to: exact snippet match nearest the expected index,
   * then a shorter prefix match, then the same relative position.
   */
  function findBlock(blocks, anchor) {
    if (!anchor || !blocks.length) return null;
    const expected = anchor.blocks ? Math.round((anchor.blockIndex / anchor.blocks) * blocks.length) : anchor.blockIndex;
    const nearest = (pred) => {
      let best = -1;
      for (let i = 0; i < blocks.length; i++) {
        if (pred(blocks[i]) && (best < 0 || Math.abs(i - expected) < Math.abs(best - expected))) best = i;
      }
      return best;
    };
    let i = -1;
    if (anchor.snippet) {
      i = nearest((b) => snippetOf(b) === anchor.snippet);
      if (i < 0) {
        const prefix = anchor.snippet.slice(0, 24);
        i = nearest((b) => snippetOf(b).startsWith(prefix));
      }
    }
    if (i < 0) i = Math.max(0, Math.min(blocks.length - 1, expected || 0));
    return { block: blocks[i], index: i };
  }

  function makeAnchor(block, index, total, offset) {
    return { blockIndex: index, offset, snippet: snippetOf(block), blocks: total, ts: Date.now() };
  }

  /** origin + pathname + non-tracking query params; hash dropped. */
  function articleKey(href = location.href) {
    try {
      const url = new URL(href);
      const params = [...url.searchParams].filter(([k]) => !TRACKING_PARAMS.test(k)).sort(([a], [b]) => a.localeCompare(b));
      const query = params.length ? `?${new URLSearchParams(params)}` : "";
      return `${url.origin}${url.pathname}${query}`;
    } catch (_) {
      return String(href).split("#")[0];
    }
  }

  function storage() {
    const s = globalThis.browser?.storage?.local || globalThis.chrome?.storage?.local;
    return s && typeof s.get === "function" ? s : null;
  }

  function storageGet(keys) {
    const s = storage();
    if (!s) return Promise.resolve({});
    return new Promise((resolve) => {
      try {
        const p = s.get(keys, (r) => resolve(r || {}));
        if (p && typeof p.then === "function") p.then((r) => resolve(r || {}), () => resolve({}));
      } catch (_) {
        resolve({});
      }
    });
  }

  function storageSet(items) {
    try {
      storage()?.set(items);
    } catch (_) {
      /* storage unavailable */
    }
  }

  let current = null;
  let saveTimer = null;
  let pruned = false;

  function persistNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!current) return;
    storageSet({ [KEY_PREFIX + articleKey()]: { anchor: current, ts: current.ts } });
    if (!pruned) {
      pruned = true;
      prune();
    }
  }

  async function prune() {
    const all = await storageGet(null);
    const entries = Object.entries(all).filter(([k]) => k.startsWith(KEY_PREFIX));
    if (entries.length <= MAX_ENTRIES) return;
    entries.sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
    const stale = entries.slice(MAX_ENTRIES).map(([k]) => k);
    try {
      storage()?.remove(stale);
    } catch (_) {
      /* ignore */
    }
  }

  /** Record the live position (either mode); persisted throttled. */
  function update(anchor) {
    if (!anchor) return;
    current = { ...anchor, ts: Date.now() };
    if (!saveTimer) saveTimer = setTimeout(persistNow, SAVE_THROTTLE_MS);
  }

  async function loadSaved() {
    const key = KEY_PREFIX + articleKey();
    const r = await storageGet(key);
    const anchor = r[key]?.anchor || null;
    if (anchor && (!current || (anchor.ts || 0) > (current.ts || 0))) current = anchor;
    return current;
  }

  // ---- normal page ----

  let pageBlocks = null;
  let extracted = null;

  function pageRoot() {
    return global.SafariReaderExtract?.findArticleRoot?.(document) || document.body;
  }

  function getPageBlocks() {
    if (!pageBlocks || !pageBlocks.length || !pageBlocks[0].isConnected) pageBlocks = blocksIn(pageRoot());
    return pageBlocks;
  }

  /** Snippets of the extracted article's blocks (what the reader renders), computed once. */
  function extractedSnippets() {
    if (extracted) return extracted;
    const article = global.SafariReaderExtract?.extractArticle?.(document);
    if (!article) return null;
    const tpl = document.createElement("template");
    tpl.innerHTML = article.content;
    extracted = blocksIn(tpl.content).map(snippetOf);
    return extracted;
  }

  /** Bottom edge of fixed/sticky bars covering the top of the viewport. */
  function topInset() {
    let inset = 0;
    const x = Math.round((window.innerWidth || 0) / 2);
    for (const el of document.elementsFromPoint?.(x, 2) || []) {
      if (el === document.documentElement || el === document.body) continue;
      const pos = getComputedStyle(el).position;
      if (pos !== "fixed" && pos !== "sticky") continue;
      const r = el.getBoundingClientRect();
      if (r.top <= 2 && r.height < window.innerHeight * 0.4) inset = Math.max(inset, r.bottom);
    }
    return inset;
  }

  /**
   * Last restorePage() target and the scroll position it produced. Until the page moves away,
   * capturePage() returns it as is: the caret probe only resolves to the start of the top
   * line, which would pull a mid-line reader anchor back (possibly onto the previous page).
   */
  let restored = null;

  /** Anchor for the paragraph at the top of the visible page, or null. */
  function capturePage() {
    if (restored && Math.abs((window.scrollY || 0) - restored.y) < 2) return restored.anchor;
    restored = null;
    const blocks = getPageBlocks();
    const snippets = extractedSnippets();
    if (!blocks.length || !snippets?.length) return null;
    const y = topInset() + TOP_PAD;
    let lo = 0;
    let hi = blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid].getBoundingClientRect().bottom <= y) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < blocks.length; i++) {
      const block = blocks[i];
      const snippet = snippetOf(block);
      const hint = Math.round((i / blocks.length) * snippets.length);
      let best = -1;
      for (let j = 0; j < snippets.length; j++) {
        if (snippets[j] === snippet && (best < 0 || Math.abs(j - hint) < Math.abs(best - hint))) best = j;
      }
      if (best < 0) continue;
      const rect = block.getBoundingClientRect();
      let offset = 0;
      if (rect.top < y) {
        const caret = document.caretRangeFromPoint?.(rect.left + 2, y + 2);
        if (caret && block.contains(caret.startContainer)) offset = countChars(block, caret.startContainer, caret.startOffset);
      }
      return makeAnchor(block, best, snippets.length, offset);
    }
    return null;
  }

  /** Scroll the normal page so the anchored text sits at the top. Returns true on success. */
  function restorePage(anchor) {
    const blocks = getPageBlocks();
    const hit = findBlock(blocks, anchor);
    if (!hit) return false;
    let top;
    if (anchor.offset > 0) {
      const { node, offset } = locate(hit.block, anchor.offset);
      const range = document.createRange();
      if (node.nodeType === Node.TEXT_NODE) {
        range.setStart(node, offset);
        range.setEnd(node, Math.min(offset + 1, node.data.length));
      } else {
        range.selectNodeContents(node);
      }
      top = range.getClientRects()[0]?.top;
    }
    if (top == null) top = hit.block.getBoundingClientRect().top;
    const y = (window.scrollY || 0) + top - topInset() - TOP_PAD;
    window.scrollTo(0, Math.max(0, y));
    restored = { anchor, y: window.scrollY || 0 };
    return true;
  }

  global.SafariReaderPosition = {
    blocksIn,
    snippetOf,
    countChars,
    locate,
    findBlock,
    makeAnchor,
    articleKey,
    update,
    current: () => current,
    loadSaved,
    flush: persistNow,
    capturePage,
    restorePage,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
