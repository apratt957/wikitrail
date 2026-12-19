// ─────────────────────────────────────────────
//  WikiTrail — capture.js
//  Reads the sources Wikipedia cites for the highlighted passage.
//
//  captureCitations() is injected into the page with
//  chrome.scripting.executeScript, so it must stay self-contained:
//  nothing outside its own body is available to it.
// ─────────────────────────────────────────────

function captureCitations() {
  const BLOCKS =
    "p, li, dd, dt, td, th, blockquote, figcaption, caption, h1, h2, h3, h4, h5, h6, div";

  // Numbered footnotes only — [a] and [note 1] are explanatory notes
  const isMarker = (el) =>
    el.matches("sup.reference") && /^\[\d+\]$/.test(el.textContent.trim());
  const isCitationNeeded = (el) => el.matches("sup.Template-Fact");

  const webUrl = (href) => (/^https?:\/\//i.test(href || "") ? href : null);

  function cleanText(el) {
    const copy = el.cloneNode(true);
    copy
      .querySelectorAll("style, .Z3988, .mw-cite-backlink")
      .forEach((n) => n.remove());
    return copy.textContent.replace(/\s+/g, " ").trim();
  }

  function byFragment(link) {
    const hash = (link.getAttribute("href") || "").split("#")[1];
    if (!hash) return null;
    let id = hash;
    try {
      if (!document.getElementById(id)) id = decodeURIComponent(hash);
    } catch (e) {}
    return document.getElementById(id);
  }

  // Structured data (COinS) sits just after the <cite> it describes
  function coinsFor(el) {
    const span =
      el.querySelector(".Z3988") ||
      (el.nextElementSibling?.matches(".Z3988") ? el.nextElementSibling : null);
    return span ? span.getAttribute("title") : null;
  }

  function describeSource(el) {
    const coins = coinsFor(el);
    const data = new URLSearchParams(coins || "");
    const ids = data.getAll("rft_id");
    const links = [...el.querySelectorAll("a.external")]
      .map((a) => webUrl(a.href))
      .filter(Boolean);
    const isArchive = (u) => /^https?:\/\/web\.archive\.org\//i.test(u);
    const doi = ids.find((id) => id.startsWith("info:doi/"));

    return {
      text: cleanText(el),
      url:
        ids.map(webUrl).find(Boolean) ||
        links.find((u) => !isArchive(u)) ||
        null,
      archiveUrl: links.find(isArchive) || null,
      doi: doi ? doi.slice("info:doi/".length) : null,
      isbn: data.get("rft.isbn"),
      coins,
    };
  }

  function resolve(sup, relation) {
    const link = sup.querySelector('a[href*="#cite_note"]');
    const item = link && byFragment(link);
    const body = item?.querySelector(".reference-text");
    if (!body) return null;

    // Short footnotes ("Smith 2004, p. 12") point on to the bibliography.
    // One footnote can bundle several of them.
    const works = [...body.querySelectorAll('a[href*="#CITEREF"]')]
      .map(byFragment)
      .filter(Boolean)
      .map((el) => describeSource(el.closest("cite") || el))
      // A footnote can point at the same work twice (different pages)
      .filter((w, i, all) => all.findIndex((x) => x.text === w.text) === i);

    const own = body.querySelector("cite");
    const main = works.length
      ? works[0]
      : own
        ? describeSource(own)
        : describeSource(body);

    return {
      ...main,
      // The footnote as Wikipedia words it (keeps page numbers)
      text: cleanText(body),
      // Full bibliography entries behind a short footnote
      works: works.map((w) => w.text),
      workCoins: works.map((w) => w.coins),
      marker: sup.textContent.trim().slice(1, -1),
      relation,
    };
  }

  // ── Find the selection ──
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed)
    return null;
  const range = selection.getRangeAt(0);

  // Last visible character selected. A triple-click ends at the start of
  // the *next* block, so range.endContainer can't be trusted for this.
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(
    root.nodeType === 3 ? root.parentNode : root,
    4, // NodeFilter.SHOW_TEXT
  );
  let lastNode = null;
  let lastOffset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (node.data.slice(start, end).trim()) {
      lastNode = node;
      lastOffset = end;
    }
  }
  if (!lastNode) return null;

  const tags = [...document.querySelectorAll("sup.reference, sup.Template-Fact")];

  // A tag counts as highlighted only if some of its text is selected,
  // not merely touched by the edge of the selection.
  const inside = tags.filter((el) => {
    const whole = document.createRange();
    whole.selectNodeContents(el);
    return (
      range.compareBoundaryPoints(3 /* START_TO_END */, whole) < 0 &&
      range.compareBoundaryPoints(1 /* END_TO_START */, whole) > 0
    );
  });

  let found = inside.filter(isMarker).map((el) => resolve(el, "highlighted"));
  let citationNeeded = inside.some(isCitationNeeded);

  // ── Nothing highlighted: take the next cluster in the same paragraph ──
  if (!inside.some(isMarker) && !citationNeeded) {
    const block = lastNode.parentElement.closest(BLOCKS);
    const end = document.createRange();
    end.setStart(lastNode, lastOffset);
    end.collapse(true);

    const after = tags.filter(
      (el) =>
        block?.contains(el) &&
        (isMarker(el) || isCitationNeeded(el)) &&
        end.comparePoint(el, 0) >= 0,
    );

    const cluster = [];
    for (const el of after) {
      if (cluster.length) {
        const gap = document.createRange();
        gap.setStartAfter(cluster[cluster.length - 1]);
        gap.setEndBefore(el);
        // Only other superscripts or spaces may separate [12][13]
        const between = gap.cloneContents();
        between.querySelectorAll("sup").forEach((n) => n.remove());
        if (between.textContent.trim()) break;
      }
      cluster.push(el);
    }

    // "citation needed" means a later footnote doesn't cover this text
    citationNeeded = cluster.some(isCitationNeeded);
    found = cluster.filter(isMarker).map((el) => resolve(el, "following"));
  }

  const permalink = document.querySelector("#t-permalink a");

  return {
    citations: found.filter(Boolean),
    citationNeeded,
    revisionUrl: permalink ? webUrl(permalink.href) : null,
  };
}
