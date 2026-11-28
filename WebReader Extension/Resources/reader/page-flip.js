/**
 * Kindle-like horizontal page-flip, used in both layouts: two columns per spread
 * (wide / landscape) or one column per page (narrow / portrait).
 *
 * Strategy: fill a fixed-height viewport with CSS multi-column content,
 * then translate by one page at a time. Each page is exactly `columns`
 * equal columns (+ gutters between them) — never N×viewport-width as the column
 * box width (that packs 3+ columns into the visible stage and clips the left).
 */
(function (global) {
  "use strict";

  const DEFAULT_MARGIN_PX = 16; // keep in sync with CSS --srd-side-margin

  class PageFlipController {
    /**
     * @param {HTMLElement} viewport  — overflow hidden; sized to visible reader area
     * @param {HTMLElement} columnBox — the multi-column element inside viewport
     * @param {{columns?: 1|2}} [opts]
     */
    constructor(viewport, columnBox, { columns = 2 } = {}) {
      this.viewport = viewport;
      this.columnBox = columnBox;
      this.columns = columns === 1 ? 1 : 2;
      this.enabled = false;
      this.pageIndex = 0;
      this._onKey = this._onKey.bind(this);
      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onMediaLoad = this._onMediaLoad.bind(this);
      this._relayoutQueued = false;
      this._pointerStartX = null;
      this._pageWidth = 0;
      this._pageCount = 1;
      /** Column gap in px that replaces 2 × margin (folded: hinge + a margin on each side). */
      this.gapOverride = null;
    }

    enable() {
      if (this.enabled) {
        this.relayout();
        return;
      }
      this.enabled = true;
      this.viewport.classList.add("srd-paging");
      this.columnBox.classList.add("srd-columns-paged");
      this.viewport.addEventListener("keydown", this._onKey);
      this.viewport.addEventListener("pointerdown", this._onPointerDown);
      this.viewport.addEventListener("pointerup", this._onPointerUp);
      this.columnBox.addEventListener("load", this._onMediaLoad, true);
      this.viewport.setAttribute("tabindex", "0");
      this.relayout();
      this.goTo(0);
    }

    disable() {
      if (!this.enabled) return;
      this.enabled = false;
      this.viewport.classList.remove("srd-paging");
      this.columnBox.classList.remove("srd-columns-paged");
      this.viewport.removeEventListener("keydown", this._onKey);
      this.viewport.removeEventListener("pointerdown", this._onPointerDown);
      this.viewport.removeEventListener("pointerup", this._onPointerUp);
      this.columnBox.removeEventListener("load", this._onMediaLoad, true);
      this.columnBox.style.transform = "";
      this.columnBox.style.height = "";
      this.columnBox.style.removeProperty("--srd-col-h");
      this.columnBox.style.columnWidth = "";
      this.columnBox.style.columnGap = "";
      this.columnBox.style.columnFill = "";
      this.columnBox.style.width = "";
      this.pageIndex = 0;
      this._pageWidth = 0;
      this._pageCount = 1;
    }

    /** Content-box size (clientWidth/Height include padding — do not use raw). */
    _contentBox() {
      const cs = getComputedStyle(this.viewport);
      const padX =
        (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY =
        (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      return {
        w: this.viewport.clientWidth - padX,
        h: this.viewport.clientHeight - padY,
      };
    }

    /** @returns {boolean} true when the column count changed (caller must relayout). */
    setColumns(n) {
      const next = n === 1 ? 1 : 2;
      if (next === this.columns) return false;
      this.columns = next;
      return true;
    }

    /**
     * Measure pages: each page is exactly `columns` columns (two-column spreads
     * have one inner gutter).
     *
     * Width math: with gap G and K columns per page, C = (W−(K−1)G)/K and a page is W.
     * For N pages, total width must be N·W + (N−1)·G — not N·W —
     * and each flip advances by W+G so column K·k lands on the left edge.
     * W/H are the viewport content box so side padding stays as balanced margins.
     * G is twice the Margins setting: each page keeps its own margin on its inner side.
     */
    relayout() {
      if (!this.enabled) return;
      const { w, h } = this._contentBox();
      if (w < 40 || h < 40) return;

      const margin = parseFloat(getComputedStyle(this.viewport).getPropertyValue("--srd-side-margin"));
      const gap = this.gapOverride ?? 2 * (Number.isFinite(margin) ? margin : DEFAULT_MARGIN_PX);
      const cols = this.columns;
      const colW = cols === 2 ? (w - gap) / 2 : w;

      this.columnBox.style.height = `${h}px`;
      this.columnBox.style.setProperty("--srd-col-h", `${h}px`);
      this.columnBox.style.columnWidth = `${colW}px`;
      this.columnBox.style.columnGap = `${gap}px`;
      this.columnBox.style.columnFill = "auto";
      // One spread wide so overflow columns extend scrollWidth (do not set N*w yet).
      this.columnBox.style.width = `${w}px`;
      this.columnBox.style.transform = "translate3d(0,0,0)";

      void this.columnBox.offsetHeight;
      const scrollW = this.columnBox.scrollWidth;

      let numCols = Math.max(cols, Math.ceil((scrollW + gap) / (colW + gap)));
      if (numCols % cols) numCols += cols - (numCols % cols); // whole pages only

      const pageCount = numCols / cols;
      // N pages of width W plus the gutters that sit between pages:
      // total = N·W + (N−1)·G
      const totalW = pageCount * w + (pageCount - 1) * gap;
      this.columnBox.style.width = `${totalW}px`;

      this._pageWidth = w + gap; // advance so next left column aligns
      this._pageCount = pageCount;

      this.goTo(Math.min(this.pageIndex, this._pageCount - 1));
      this._emitProgress();
    }

    get pageCount() {
      return this._pageCount || 1;
    }

    goTo(index) {
      if (!this.enabled) return;
      const max = this.pageCount - 1;
      this.pageIndex = Math.max(0, Math.min(index, max));
      const step = this._pageWidth || this._contentBox().w;
      const x = this.pageIndex * step;
      this.columnBox.style.transform = `translate3d(${-x}px, 0, 0)`;
      this._emitProgress();
    }

    /**
     * Content position at the top of the current page: the first text character
     * (or media element) laid out on it. Positions are measured relative to the
     * column box itself, so they are valid mid page-turn and before a relayout
     * (the box keeps its pixel geometry until relayout() restyles it).
     */
    captureAnchor() {
      if (!this.enabled || !this._pageWidth) return null;
      const ratio = this.pageCount > 1 ? this.pageIndex / this.pageCount : 0;
      const origin = this.columnBox.getBoundingClientRect().left;
      const start = this.pageIndex * this._pageWidth - 1;
      const end = start + this._pageWidth;
      const range = document.createRange();
      const firstRectAtOrAfter = (rects) => {
        for (const r of rects) {
          if ((r.width || r.height) && r.left - origin >= start) return r;
        }
        return null;
      };

      const walker = document.createTreeWalker(
        this.columnBox,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
        {
          acceptNode(node) {
            if (node.nodeType === Node.TEXT_NODE) {
              return /\S/.test(node.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
            return /^(IMG|VIDEO|SVG|CANVAS|IFRAME|svg)$/.test(node.nodeName)
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_SKIP;
          },
        }
      );

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        let rects;
        if (node.nodeType === Node.TEXT_NODE) {
          range.selectNodeContents(node);
          rects = range.getClientRects();
        } else {
          rects = node.getClientRects();
        }
        const hit = firstRectAtOrAfter(rects);
        if (!hit) continue;
        if (hit.left - origin >= end) return { node: null, offset: 0, ratio };
        if (node.nodeType !== Node.TEXT_NODE) return { node, offset: 0, ratio };
        return { node, offset: this._firstOffsetOnPage(node, range, origin, start), ratio };
      }
      return { node: null, offset: 0, ratio };
    }

    /** Text flows monotonically through columns, so binary-search the first char on the page. */
    _firstOffsetOnPage(textNode, range, origin, start) {
      let lo = 0;
      let hi = textNode.data.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(textNode, mid);
        range.setEnd(textNode, mid + 1);
        const r = range.getClientRects()[0];
        if (r && r.left - origin >= start) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    }

    /** Page index that currently contains `anchor`, or null if it cannot be located. */
    pageOfAnchor(anchor) {
      const node = anchor?.node;
      if (!node || !this._pageWidth || !this.columnBox.contains(node)) return null;
      let rect;
      if (node.nodeType === Node.TEXT_NODE) {
        const range = document.createRange();
        const len = node.data.length;
        const at = Math.min(anchor.offset || 0, Math.max(0, len - 1));
        range.setStart(node, at);
        range.setEnd(node, Math.min(at + 1, len));
        rect = range.getClientRects()[0];
      } else {
        rect = node.getClientRects()[0];
      }
      if (!rect) return null;
      const origin = this.columnBox.getBoundingClientRect().left;
      return Math.floor((rect.left - origin + 1) / this._pageWidth);
    }

    /** Page that holds `el`'s first box; empty anchors (`<a id>`) are measured via a range. */
    pageOfElement(el) {
      if (!this._pageWidth || !this.columnBox.contains(el)) return null;
      let rect = [...el.getClientRects()].find((r) => r.width || r.height) || null;
      if (!rect) {
        const range = document.createRange();
        range.selectNode(el);
        rect = range.getClientRects()[0] || range.getBoundingClientRect();
      }
      if (!rect) return null;
      const origin = this.columnBox.getBoundingClientRect().left;
      return Math.max(0, Math.floor((rect.left - origin + 1) / this._pageWidth));
    }

    /** Turn to the page holding `el` (in-article links). Returns false if it is not laid out. */
    goToElement(el) {
      const page = this.pageOfElement(el);
      if (page == null) return false;
      this.goTo(page);
      return true;
    }

    /** Land on the page holding `anchor` (falls back to the same relative progress). */
    restoreAnchor(anchor) {
      if (!this.enabled || !anchor) return;
      let page = this.pageOfAnchor(anchor);
      if (page == null) page = Math.floor((anchor.ratio || 0) * this.pageCount);
      this._withoutTransition(() => this.goTo(page));
    }

    /** Unanimated goTo, for scrubbing. */
    jumpTo(index) {
      this._withoutTransition(() => this.goTo(index));
    }

    /** Jumps caused by relayout should not animate like a page turn. */
    _withoutTransition(fn) {
      const box = this.columnBox;
      box.style.transition = "none";
      fn();
      void box.offsetWidth;
      requestAnimationFrame(() => {
        box.style.transition = "";
      });
    }

    next() {
      this.goTo(this.pageIndex + 1);
    }

    prev() {
      this.goTo(this.pageIndex - 1);
    }

    _onKey(e) {
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
        e.preventDefault();
        this.next();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        this.prev();
      }
    }

    /** Late-loading images change column flow; coalesce into one relayout per frame. */
    _onMediaLoad() {
      if (this._relayoutQueued) return;
      this._relayoutQueued = true;
      requestAnimationFrame(() => {
        this._relayoutQueued = false;
        this.relayout();
      });
    }

    _onPointerDown(e) {
      this._pointerStartX = e.clientX;
      this._pointerOnLink = e.composedPath().some((el) => el instanceof Element && el.matches("a[href]"));
    }

    _onPointerUp(e) {
      if (this._pointerStartX == null) return;
      const dx = e.clientX - this._pointerStartX;
      this._pointerStartX = null;
      if (Math.abs(dx) < 40) {
        // A tap on a link belongs to the link (its click follows), not to the flip zones.
        if (this._pointerOnLink) return;
        // Tap zones: left third = prev, right third = next
        const rect = this.viewport.getBoundingClientRect();
        const rel = (e.clientX - rect.left) / rect.width;
        if (rel < 0.33) this.prev();
        else if (rel > 0.67) this.next();
        return;
      }
      if (dx < 0) this.next();
      else this.prev();
    }

    _emitProgress() {
      this.viewport.dispatchEvent(
        new CustomEvent("srd-page-change", {
          detail: { page: this.pageIndex + 1, pages: this.pageCount },
          bubbles: true,
        })
      );
    }
  }

  global.SafariReaderPageFlip = { PageFlipController };
})(typeof globalThis !== "undefined" ? globalThis : window);
