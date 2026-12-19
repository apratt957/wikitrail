// ─────────────────────────────────────────────
//  WikiTrail — citations.js
//  Converts the structured data (COinS) saved with a source into APA 7 or
//  MLA 9, entirely on this machine. Only what Wikipedia supplied is used.
//
//  Known limits: editors aren't in the data, and titles keep Wikipedia's
//  capitalisation (changing it automatically would damage proper names).
// ─────────────────────────────────────────────

const CITATION_STYLES = { wikipedia: "Wikipedia", apa: "APA", mla: "MLA" };

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MLA_MONTHS = [
  "Jan.",
  "Feb.",
  "Mar.",
  "Apr.",
  "May",
  "June",
  "July",
  "Aug.",
  "Sept.",
  "Oct.",
  "Nov.",
  "Dec.",
];

function parseCoins(coins) {
  const data = new URLSearchParams(coins || "");
  const get = (key) => (data.get(key) || "").trim();

  // The first author is split into last/first; any others are in rft.au
  const authors = data.getAll("rft.au").map((a) => a.trim());
  if (get("rft.aulast")) {
    const first = [get("rft.aulast"), get("rft.aufirst")]
      .filter(Boolean)
      .join(", ");
    if (authors[0] !== first) authors.unshift(first);
  }

  const ids = data.getAll("rft_id");
  const doi = ids.find((id) => id.startsWith("info:doi/"));
  const article = get("rft.atitle");
  const book = get("rft.btitle") || get("rft.title");
  const journal = get("rft.jtitle");
  const genre = get("rft.genre");

  return {
    authors: authors.filter(Boolean),
    // `part` sits inside `whole`: an article in a journal, a chapter in a book
    part: article,
    whole: article ? journal || book : book || journal,
    isBookPart: Boolean(article && !journal && book),
    isJournal: Boolean(journal && (genre === "article" || get("rft.volume"))),
    isWebPage:
      !article && genre === "unknown" && !get("rft.isbn") && !get("rft.pub"),
    date: get("rft.date"),
    volume: get("rft.volume"),
    issue: get("rft.issue"),
    pages: get("rft.pages"),
    edition: get("rft.edition"),
    publisher: get("rft.pub") || get("rft.inst"),
    doi: doi ? doi.slice("info:doi/".length) : "",
    url: ids.find((id) => /^https?:\/\//i.test(id)) || "",
  };
}

// "2015-10-14", "2006-11" or "2010". Anything else is passed through as `raw`.
function parseDate(value) {
  const m = value.match(/^(\d{4})(?:-(\d\d))?(?:-(\d\d))?(?:\/.*)?$/);
  if (!m) return { raw: value };
  // A range ("start/end") is reduced to its year rather than misreported
  if (value.includes("/")) return { year: m[1] };
  return { year: m[1], month: Number(m[2]) || 0, day: Number(m[3]) || 0 };
}

function apaDate(value) {
  if (!value) return "n.d.";
  const d = parseDate(value);
  if (d.raw) return d.raw;
  if (!d.month) return d.year;
  return `${d.year}, ${MONTHS[d.month - 1]}${d.day ? ` ${d.day}` : ""}`;
}

function mlaDate(value) {
  if (!value) return "";
  const d = parseDate(value);
  if (d.raw) return d.raw;
  if (!d.month) return d.year;
  return `${d.day ? `${d.day} ` : ""}${MLA_MONTHS[d.month - 1]} ${d.year}`;
}

// "Betty Alexandra" → "B. A.", "Jean-Paul" → "J.-P.", "MA" → "M. A."
function initials(given) {
  return given
    .split(/[\s.]+/)
    .filter(Boolean)
    .flatMap((word) => (/^[A-Z]{2,3}$/.test(word) ? word.split("") : [word]))
    .map((word) =>
      word
        .split("-")
        .filter(Boolean)
        .map((bit) => `${bit[0]}.`)
        .join("-"),
    )
    .join(" ");
}

// Names without a comma (organisations) are left exactly as written
function splitName(name) {
  const [last, ...rest] = name.split(",");
  return { last: last.trim(), given: rest.join(",").trim() };
}

function apaAuthors(authors) {
  const names = authors.map((name) => {
    const { last, given } = splitName(name);
    return given ? `${last}, ${initials(given)}` : last;
  });
  if (names.length < 2) return names[0] || "";
  if (names.length > 20)
    return `${names.slice(0, 19).join(", ")}, . . . ${names[names.length - 1]}`;
  return `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`;
}

function mlaAuthors(authors) {
  if (authors.length === 0) return "";
  if (authors.length > 2) return `${authors[0]}, et al`;
  if (authors.length === 1) return authors[0];
  const { last, given } = splitName(authors[1]);
  return `${authors[0]}, and ${given ? `${given} ${last}` : last}`;
}

const endStop = (text) => (/[.?!]["”]?$/.test(text) ? text : `${text}.`);
const editionLabel = (e) => (/\bed(n|ition)?\b\.?/i.test(e) ? e : `${e} ed.`);
const pageLabel = (p) =>
  /^\d+$/.test(p) ? `p. ${p}` : /^\d+\s*[–-]/.test(p) ? `pp. ${p}` : p;
const doiUrl = (doi) => `https://doi.org/${doi}`;

// Each formatter returns segments: [{ text, italic }]
function formatApa(s) {
  const out = [];
  const add = (text, italic = false) => text && out.push({ text, italic });
  const title = s.part || s.whole;
  const titleItalic = !s.part;
  const date = `(${apaDate(s.date)}).`;
  const authors = apaAuthors(s.authors);
  const addTitle = () => {
    add(title, titleItalic);
    if (titleItalic && s.edition) add(` (${editionLabel(s.edition)})`);
    add(endStop(title).slice(title.length) + " ");
  };

  if (authors) {
    add(`${endStop(authors)} ${date} `);
    addTitle();
  } else {
    addTitle();
    add(`${date} `);
  }

  if (s.part && s.isBookPart) {
    add("In ");
    add(s.whole, true);
    const extra = [
      s.edition && editionLabel(s.edition),
      s.pages && pageLabel(s.pages),
    ].filter(Boolean);
    if (extra.length) add(` (${extra.join(", ")})`);
    add(". ");
    if (s.publisher) add(`${endStop(s.publisher)} `);
  } else if (s.part) {
    add(s.whole, true);
    if (s.volume) {
      add(", ");
      add(s.volume, true);
    }
    if (s.issue) add(`(${s.issue})`);
    if (s.pages) add(`, ${s.pages}`);
    if (s.whole) add(". ");
  } else if (s.publisher) {
    add(`${endStop(s.publisher)} `);
  }

  add(s.doi ? doiUrl(s.doi) : s.url);
  return out;
}

function formatMla(s, accessed) {
  const out = [];
  const add = (text, italic = false) => text && out.push({ text, italic });
  const authors = mlaAuthors(s.authors);
  if (authors) add(`${endStop(authors)} `);

  // A title stands alone (italic) unless it's a page or part of something
  if (s.part) add(`“${endStop(s.part)}” `);
  else if (s.isWebPage) add(`“${endStop(s.whole)}” `);
  else {
    add(s.whole, true);
    add(endStop(s.whole).slice(s.whole.length) + " ");
  }

  const location = s.doi ? doiUrl(s.doi) : s.url.replace(/^https?:\/\//i, "");
  const details = [
    s.edition && editionLabel(s.edition),
    s.volume && `vol. ${s.volume}`,
    s.issue && `no. ${s.issue}`,
    !s.isJournal && s.publisher,
    mlaDate(s.date),
    s.pages && pageLabel(s.pages),
    location,
  ].filter(Boolean);

  if (s.part && s.whole) {
    add(s.whole, true);
    if (details.length) add(", ");
  }
  if (details.length) add(endStop(details.join(", ")));
  else if (s.part && s.whole) add(".");

  // Access date: the day the note was saved
  if (accessed && !s.doi && s.url) {
    const d = new Date(accessed);
    add(
      ` Accessed ${d.getDate()} ${MLA_MONTHS[d.getMonth()]} ${d.getFullYear()}.`,
    );
  }
  return out;
}

// Returns null when there isn't enough to build a reference honestly
function formatCitation(coins, style, accessed) {
  if (!coins || style === "wikipedia") return null;
  const source = parseCoins(coins);
  if (!source.part && !source.whole) return null;
  const segments =
    style === "apa" ? formatApa(source) : formatMla(source, accessed);
  const last = segments[segments.length - 1];
  last.text = last.text.trimEnd();
  return segments.filter((s) => s.text);
}

// The lines to display for one saved citation in the chosen style. Used by
// the drawer, search and both exports so they always agree.
function citationLines(citation, style, accessed) {
  const works = citation.works || [];
  const plain = (text, extra) => ({
    segments: [{ text, italic: false }],
    ...extra,
  });
  const convert = (text, coins, extra = {}) => {
    if (style === "wikipedia") return plain(text, extra);
    const segments = formatCitation(coins, style, accessed);
    return segments
      ? { segments, ...extra }
      : plain(text, { ...extra, unconverted: true });
  };

  // An ordinary footnote is itself the reference
  if (works.length === 0) return [convert(citation.text, citation.coins)];

  // A short footnote keeps its wording (it has the page cited), followed by
  // the bibliography entries it points to
  return [
    plain(citation.text),
    ...works.map((work, i) =>
      convert(
        work,
        citation.workCoins ? citation.workCoins[i] : i === 0 && citation.coins,
        { work: true },
      ),
    ),
  ];
}
