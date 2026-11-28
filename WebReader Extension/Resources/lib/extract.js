/**
 * Article extraction: Mozilla Readability (lib/readability.js, Apache-2.0) first, then the
 * reader's own cleanup pass (in-page link targets, avatars, byline repeats, share bars).
 * A density heuristic stands in when Readability finds nothing.
 *
 * Do not rely on Safari's native Reader Mode — there is no public API for it.
 */
(function (global) {
  "use strict";

  const ARTICLE_SELECTORS = [
    "article",
    "[role='main'] article",
    "main article",
    ".post-content",
    ".entry-content",
    ".article-body",
    "#article-body",
    "main",
  ];

  function textDensityScore(el) {
    const text = (el.innerText || "").trim();
    if (text.length < 200) return 0;
    const links = el.querySelectorAll("a").length;
    const paragraphs = el.querySelectorAll("p").length;
    return text.length + paragraphs * 80 - links * 40;
  }

  function pickBestCandidate(doc) {
    let best = null;
    let bestScore = 0;
    for (const sel of ARTICLE_SELECTORS) {
      const nodes = doc.querySelectorAll(sel);
      for (const node of nodes) {
        const score = textDensityScore(node);
        if (score > bestScore) {
          bestScore = score;
          best = node;
        }
      }
    }
    if (best) return best;

    // Fallback: densest <div> with paragraphs
    for (const div of doc.querySelectorAll("div")) {
      const score = textDensityScore(div);
      if (score > bestScore) {
        bestScore = score;
        best = div;
      }
    }
    return best;
  }

  /** Visually hidden labels ("opens in new window"); they show once page classes are stripped. */
  const SCREEN_READER_ONLY = ["visuallyhidden", "visually-hidden", "sr-only", "screen-reader-text", "a11y-hidden"];

  const JUNK_SELECTOR = [
    "script", "style", "link", "noscript", "iframe", "nav", "aside", "form",
    "button", "input", "select", "textarea", "dialog",
    "[role='navigation']", "[role='complementary']", "[role='button']", "[role='toolbar']",
    "[role='menu']", "[role='tooltip']",
    ".advert", ".ads", ".ad", ".social-share", ".comments",
    // Medium story furniture (author row, clap/share bar, title/subtitle duplicates)
    ".speechify-ignore", ".pw-subtitle-paragraph",
    "[data-testid='authorPhoto']", "[data-testid='authorName']", "[data-testid='storyReadTime']",
    "[data-testid='storyPublishDate']", "[data-testid='headerClapButton']", "[data-testid='subtitle']",
    "[data-testid*='Avatar' i]",
    ...SCREEN_READER_ONLY.map((c) => `.${c}`),
  ].join(", ");

  /** Loose matches that could hit a content wrapper; only removed when they hold little text. */
  const FUZZY_JUNK_SELECTOR =
    "[aria-hidden='true'], [class*='avatar' i], [class*='share-bar' i], [class*='social' i]";

  /** Attributes that survive cleanup; everything else (class/style/id/data-*) carries host layout. */
  const KEEP_ATTRS = new Set([
    "href", "src", "srcset", "sizes", "alt", "title", "colspan", "rowspan", "lang", "dir",
    "start", "type", "datetime", "cite", "controls", "poster",
  ]);

  const FURNITURE_TEXT = /^(?:follow|following|listen|share|save|more|·|\||\d[\d.,]*k?|\d+\s*min(?:ute)?s?\s*read|published in.*|sign up|sign in|member-only story|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:, \d{4})?|\d+ (?:hours?|days?|minutes?) ago)$/i;

  function normalizeText(s) {
    return (s || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function isTitleDuplicate(text, title) {
    const t = normalizeText(text);
    const ref = normalizeText(title);
    if (!t || !ref) return false;
    return t === ref || ref.startsWith(`${t} `) || ref.startsWith(`${t}|`) || t.startsWith(ref);
  }

  function isAvatarImage(img, byline) {
    const w = Number(img.getAttribute("width")) || 0;
    const h = Number(img.getAttribute("height")) || 0;
    if ((w && w <= 96) || (h && h <= 96)) return true;
    const alt = normalizeText(img.getAttribute("alt"));
    if (/avatar|profile|headshot/.test(alt)) return true;
    return Boolean(byline && alt && alt === normalizeText(byline));
  }

  /** Short block whose children are mostly controls/labels (Follow, read time, clap counts, share icons). */
  function isActionCluster(el) {
    if (el.querySelector("p, h1, h2, h3, h4, blockquote, pre, figure, picture, video, table, ul, ol")) {
      return false;
    }
    const text = normalizeText(el.textContent);
    if (text.length > 120) return false;
    const controls = el.querySelectorAll("[aria-label], svg, a[href*='/m/signin'], a[href*='share']").length;
    if (controls >= 2) return true;
    if (!text) return Boolean(el.querySelector("svg"));
    return text.split(/\s*[·|]\s*|\s{2,}/).every((part) => !part || FURNITURE_TEXT.test(part));
  }

  /** Target id of a link into this page ("#id", or this page's URL + "#id"), else null. */
  function inPageTarget(a) {
    const href = a.getAttribute("href");
    if (!href) return null;
    let hash;
    if (href.startsWith("#")) {
      hash = href;
    } else {
      try {
        const url = new URL(href, document.baseURI);
        if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash) return null;
        hash = url.hash;
      } catch (_) {
        return null;
      }
    }
    try {
      return decodeURIComponent(hash.slice(1));
    } catch (_) {
      return hash.slice(1);
    }
  }

  /** Navigation made only of in-page links (a table of contents) is content, not chrome. */
  function isTableOfContents(el) {
    const links = el.querySelectorAll("a[href]");
    return links.length >= 2 && [...links].every((a) => inPageTarget(a) != null);
  }

  /**
   * Rewrite in-page links to plain "#id" and return the ids they point at; those ids (and
   * matching legacy `name` anchors) survive attribute stripping so the reader can jump to them.
   */
  function collectLinkTargets(root) {
    const targets = new Set();
    for (const a of root.querySelectorAll("a[href]")) {
      const id = inPageTarget(a);
      if (id == null) continue;
      a.setAttribute("href", `#${encodeURIComponent(id)}`);
      if (id) targets.add(id);
    }
    return targets;
  }

  function stripAttributes(root, targets = new Set()) {
    for (const el of [root, ...root.querySelectorAll("*")]) {
      if (el.tagName === "IMG") {
        const lazy = el.getAttribute("data-src") || el.getAttribute("data-lazy-src");
        if (lazy && !el.getAttribute("src")) el.setAttribute("src", lazy);
        const lazySet = el.getAttribute("data-srcset");
        if (lazySet && !el.getAttribute("srcset")) el.setAttribute("srcset", lazySet);
      }
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        if (KEEP_ATTRS.has(name)) continue;
        if ((name === "id" || name === "name") && targets.has(attr.value)) continue;
        el.removeAttribute(attr.name);
      }
    }
  }

  function removeEmptyWrappers(root) {
    const wrappers = [...root.querySelectorAll("div, section, span, header, footer, p")].reverse();
    for (const el of wrappers) {
      if (el.hasAttribute("id") || el.hasAttribute("name")) continue;
      if (!el.textContent.trim() && !el.querySelector("img, picture, video, svg, canvas, iframe, hr, br, [id], [name]")) {
        el.remove();
      }
    }
  }

  function cleanClone(node, { title, byline } = {}) {
    const clone = node.cloneNode(true);
    clone.querySelectorAll(JUNK_SELECTOR).forEach((el) => {
      if (el.matches("nav, [role='navigation']") && isTableOfContents(el)) return;
      el.remove();
    });
    clone.querySelectorAll(FUZZY_JUNK_SELECTOR).forEach((el) => {
      if (clone.contains(el) && el.querySelectorAll("p").length < 3) el.remove();
    });

    // Leading title headings duplicate the reader's own header.
    clone.querySelectorAll("h1, h2").forEach((h) => {
      if (isTitleDuplicate(h.textContent, title)) h.remove();
    });

    clone.querySelectorAll("img").forEach((img) => {
      if (isAvatarImage(img, byline)) (img.closest("a") || img).remove();
    });

    // Byline lines already shown in the header (author name alone, or name + date/read time).
    if (byline) {
      clone.querySelectorAll("a, span, p, div").forEach((el) => {
        if (!clone.contains(el)) return;
        const text = normalizeText(el.textContent);
        if (text && text === normalizeText(byline) && text.length < 80) el.remove();
      });
    }

    // Deepest-first so the smallest furniture container goes, not the article wrapper.
    [...clone.querySelectorAll("div, section, header, footer, span, p")].reverse().forEach((el) => {
      if (el !== clone && clone.contains(el) && isActionCluster(el)) el.remove();
    });

    stripAttributes(clone, collectLinkTargets(clone));
    clone.querySelectorAll("img").forEach((img) => img.setAttribute("loading", "eager"));
    removeEmptyWrappers(clone);
    return clone;
  }

  function extractTitle(doc) {
    const og = doc.querySelector('meta[property="og:title"]');
    if (og?.content) return og.content.trim();
    const h1 = doc.querySelector("h1");
    if (h1?.innerText) return h1.innerText.trim();
    return (doc.title || "Untitled").trim();
  }

  function extractByline(doc) {
    const author =
      doc.querySelector('meta[name="author"]')?.content ||
      doc.querySelector('[rel="author"]')?.textContent ||
      doc.querySelector(".byline, .author, [itemprop='author']")?.textContent;
    return author ? author.trim() : "";
  }

  function extractSiteName(doc) {
    return (
      doc.querySelector('meta[property="og:site_name"]')?.content ||
      location.hostname ||
      ""
    );
  }

  /** Readability on a copy of the page; null when it finds no article or isn't loaded. */
  function readabilityArticle(root) {
    if (typeof global.Readability !== "function" || !root.documentElement) return null;
    let parsed;
    try {
      parsed = new global.Readability(root.cloneNode(true), { classesToPreserve: SCREEN_READER_ONLY }).parse();
    } catch (_) {
      return null;
    }
    if (!parsed?.content) return null;
    let title = (parsed.title || extractTitle(root)).trim();
    // Readability keeps "Title · Site" (it only splits on | - – — \ / > »); a lone h1 inside it is the title.
    const h1s = root.querySelectorAll("h1");
    const h1 = h1s.length === 1 ? (h1s[0].textContent || "").replace(/\s+/g, " ").trim() : "";
    if (h1 && h1.length < title.length && title.includes(h1)) title = h1;
    const byline = (parsed.byline || extractByline(root)).trim();
    // An inert document: nothing in Readability's HTML loads or runs before attributes are stripped.
    const inert = new DOMParser().parseFromString(parsed.content, "text/html");
    const cleaned = cleanClone(inert.body, { title, byline });
    const text = (cleaned.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length < 120) return null;
    return {
      title,
      byline,
      // Not parsed.siteName: its JSON-LD publisher fallback reads "Wikimedia Foundation, Inc.".
      siteName: extractSiteName(root).trim(),
      content: cleaned.innerHTML,
      excerpt: (parsed.excerpt || text).slice(0, 180),
      length: text.length,
      _extractor: "readability",
    };
  }

  function heuristicArticle(root) {
    const candidate = pickBestCandidate(root);
    if (!candidate) return null;

    const title = extractTitle(root);
    const byline = extractByline(root);
    const cleaned = cleanClone(candidate, { title, byline });
    const text = (cleaned.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length < 120) return null;

    return {
      title,
      byline,
      siteName: extractSiteName(root),
      content: cleaned.innerHTML,
      excerpt: text.slice(0, 180),
      length: text.length,
      _extractor: "heuristic",
    };
  }

  /**
   * @returns {{ title: string, byline: string, siteName: string, content: string, excerpt: string, length: number } | null}
   */
  function extractArticle(doc) {
    const root = doc || document;
    return readabilityArticle(root) || heuristicArticle(root);
  }

  /**
   * Lightweight heuristic: does this page look like an article?
   * Used by auto-enter-on-landscape (feature detection, not UA sniffing).
   */
  function looksLikeArticle(doc) {
    const root = doc || document;
    if (typeof global.isProbablyReaderable === "function") {
      try {
        if (global.isProbablyReaderable(root)) return true;
      } catch (_) {
        /* fall through to the heuristics */
      }
    }
    if (root.querySelector('meta[property="og:type"][content*="article"]')) {
      return true;
    }
    if (root.querySelector('script[type="application/ld+json"]')) {
      try {
        const raw = root.querySelector('script[type="application/ld+json"]').textContent;
        if (/Article|NewsArticle|BlogPosting/i.test(raw || "")) return true;
      } catch (_) {
        /* ignore */
      }
    }
    const candidate = pickBestCandidate(root);
    if (!candidate) return false;
    return textDensityScore(candidate) >= 400;
  }

  global.SafariReaderExtract = {
    extractArticle,
    findArticleRoot: pickBestCandidate,
    looksLikeArticle,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
