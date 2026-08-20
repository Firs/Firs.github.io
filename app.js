/* Nede static reader — serverless, signupless, no analytics */
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const topMid = $("#topMid");
const topEnd = $("#topEnd");

let library = null;
const metaCache = new Map();
const chapCache = new Map();
const notesCache = new Map();
let grammarCache = null;
let grammarMap = new Map();

/** @type {Map<string, object>} */
let chapParas = new Map();
let chapNotes = {};
let panelState = null; // { sid, nl, en, pairId }

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => {
      const data = window.__NEDE_PENDING__;
      window.__NEDE_PENDING__ = null;
      s.remove();
      if (data == null) reject(new Error(src + " empty"));
      else resolve(data);
    };
    s.onerror = () => {
      s.remove();
      reject(new Error(src + " failed"));
    };
    document.head.appendChild(s);
  });
}

async function getJSON(path) {
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(path + " " + res.status);
    return await res.json();
  } catch (err) {
    return loadScript(path + ".js");
  }
}

async function loadLibrary() {
  if (!library) library = await getJSON("data/library.json");
  return library;
}
async function loadMeta(id) {
  if (!metaCache.has(id)) metaCache.set(id, await getJSON(`data/${id}/meta.json`));
  return metaCache.get(id);
}
async function loadChap(id, file) {
  const k = id + "/" + file;
  if (!chapCache.has(k)) chapCache.set(k, await getJSON(`data/${id}/${file}`));
  return chapCache.get(k);
}

async function loadNotes(id, file) {
  const k = id + "/" + file;
  if (notesCache.has(k)) return notesCache.get(k);
  try {
    const data = await getJSON(`data/${id}/notes/${file}`);
    notesCache.set(k, data && typeof data === "object" ? data : {});
  } catch {
    notesCache.set(k, {});
  }
  return notesCache.get(k);
}

async function loadGrammar() {
  if (grammarCache != null) return grammarCache;
  try {
    grammarCache = await getJSON("data/grammar.json");
  } catch {
    grammarCache = {};
  }
  grammarMap = indexGrammar(grammarCache);
  return grammarCache;
}

function indexGrammar(data) {
  const m = new Map();
  if (!data) return m;
  const list = Array.isArray(data)
    ? data
    : (Array.isArray(data.cards) ? data.cards : Object.values(data));
  for (const c of list) {
    if (c && typeof c === "object") m.set(c.id || "", c);
  }
  if (!Array.isArray(data) && !data.cards) {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object") m.set(v.id || k, v);
    }
  }
  m.delete("");
  return m;
}

function parseHash() {
  const h = (location.hash || "#/").replace(/^#\/?/, "");
  const parts = h.split("/").filter(Boolean);
  return { book: parts[0] || null, chap: parts[1] || null };
}

function isSwap() {
  try { return localStorage.getItem("nedeSwap") === "1"; }
  catch { return false; }
}

function saveSwap(on) {
  try { localStorage.setItem("nedeSwap", on ? "1" : "0"); }
  catch { /* private / blocked storage */ }
}

function applySwap(on) {
  const cols = app.querySelector(".cols");
  if (cols) cols.classList.toggle("swap", !!on);
  const btn = $("#swapBtn");
  if (btn) {
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.title = on ? "Nederlands links, Engels rechts" : "Engels links, Nederlands rechts";
  }
  if (panelState) fillPanel();
}

function syncHeaderH() {
  const bar = document.querySelector(".top");
  if (!bar) return;
  const h = Math.ceil(bar.getBoundingClientRect().height);
  if (h > 0) document.documentElement.style.setProperty("--header-h", h + "px");
}

let headerRO = null;
function bindHeaderSync() {
  const bar = document.querySelector(".top");
  if (!bar) return;
  syncHeaderH();
  if (!headerRO && window.ResizeObserver) {
    headerRO = new ResizeObserver(syncHeaderH);
    headerRO.observe(bar);
  }
  window.addEventListener("resize", syncHeaderH);
}

function fmtWords(n) {
  if (!n) return "";
  return n >= 1000 ? Math.round(n / 1000) + "k woorden" : n + " woorden";
}

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function pretty(s) {
  return esc(s).replace(/_([^_\n]{1,120})_/g, "<em>$1</em>");
}

function chapIndex(meta, chap) {
  if (chap == null || chap === "") return null;
  const n = parseInt(chap, 10);
  if (String(n) === String(chap) && meta.chapters[n]) return n;
  const byId = meta.chapters.findIndex((c) => c.id === chap || c.file === chap || c.file === chap + ".json");
  if (byId >= 0) return byId;
  if (!Number.isNaN(n)) {
    if (meta.chapters[n]) return n;
    if (n >= 1 && meta.chapters[n - 1]) return n - 1;
  }
  return null;
}

/* ---------- span wrapping ---------- */

function unitsOf(p) {
  if (!p) return [];
  if (p.words && p.words.length) return p.words;
  const spans = p.spans || [];
  const w = spans.filter((s) => /w\d+$/.test(s.id || ""));
  return w.length ? w : spans;
}

function tapUnits(p) {
  return unitsOf(p);
}

function findUnit(p, sid) {
  return unitsOf(p).find((s) => s.id === sid)
    || ((p && p.spans) || []).find((s) => s.id === sid);
}

function nonOverlap(ranges) {
  const sorted = ranges.slice().sort((a, b) => a.a - b.a || (a.b - a.a) - (b.b - b.a));
  const out = [];
  let end = 0;
  for (const r of sorted) {
    const a = Math.max(r.a, 0);
    const b = r.b;
    if (b <= a || a < end) continue;
    out.push({ ...r, a, b });
    end = b;
  }
  return out;
}

function wrapRanges(text, ranges, activeSid, markEn) {
  if (!text) return '<span class="empty">—</span>';
  if (!ranges.length) return pretty(text);
  let html = "";
  let pos = 0;
  for (const r of ranges) {
    if (r.a > pos) html += pretty(text.slice(pos, r.a));
    const inner = pretty(text.slice(r.a, r.b));
    const on = activeSid && r.s.id === activeSid;
    const body = (on && markEn) ? `<mark class="en-hit">${inner}</mark>` : inner;
    html += `<span class="span${on ? " on" : ""}" data-sid="${esc(r.s.id)}">${body}</span>`;
    pos = r.b;
  }
  if (pos < text.length) html += pretty(text.slice(pos));
  return html;
}

function nlRanges(nl, spans) {
  const out = [];
  let pos = 0;
  for (const s of spans) {
    const ni = s.ni != null ? s.ni : s.i_nl;
    const nj = s.nj != null ? s.nj : s.j_nl;
    if (Number.isFinite(ni) && Number.isFinite(nj) && nj > ni) {
      const a = Math.max(ni, 0);
      const b = Math.min(nj, nl.length);
      if (b > a) {
        out.push({ s, a, b });
        pos = b;
        continue;
      }
    }
    const t = s.t || "";
    if (!t) continue;
    let idx = nl.indexOf(t, pos);
    if (idx < 0) {
      const trim = t.trim();
      if (trim) idx = nl.indexOf(trim, pos);
      if (idx < 0) continue;
      out.push({ s, a: idx, b: idx + (nl.startsWith(t, idx) ? t.length : trim.length) });
      pos = idx + (nl.startsWith(t, idx) ? t.length : trim.length);
      continue;
    }
    out.push({ s, a: idx, b: idx + t.length });
    pos = idx + t.length;
  }
  return nonOverlap(out);
}

function enRanges(en, spans) {
  const out = [];
  for (const s of spans) {
    const i = s.i;
    const j = s.j;
    if (!Number.isFinite(i) || !Number.isFinite(j) || j <= i) continue;
    out.push({ s, a: Math.max(0, i), b: Math.min(en.length, j) });
  }
  return nonOverlap(out);
}

function nlHTML(p, activeSid) {
  const nl = p.nl || p.n || "";
  const units = tapUnits(p);
  if (units.length && nl) {
    const ranges = nlRanges(nl, units);
    if (ranges.length) return wrapRanges(nl, ranges, activeSid, false);
  }
  if (p.nl_spans && p.nl_spans.length) {
    return p.nl_spans.map((s) => `<span class="span">${pretty(s.t || s.text || "")}</span>`).join(" ");
  }
  return nl ? pretty(nl) : '<span class="empty">—</span>';
}

function enHTML(p, activeSid) {
  const en = p.en || p.e || "";
  const units = tapUnits(p);
  if (units.length && en) {
    const ranges = enRanges(en, units);
    if (ranges.length) return wrapRanges(en, ranges, activeSid, true);
  }
  return en ? pretty(en) : '<span class="empty">—</span>';
}

function pairHTML(p) {
  const sid = panelState && panelState.pairId === p.id ? panelState.sid : "";
  return `<div class="pair" data-id="${esc(p.id)}" tabindex="0">
    <div class="nl">${nlHTML(p, sid)}</div>
    <div class="en">${enHTML(p, sid)}</div>
  </div>`;
}

/* ---------- panel ---------- */

function ensurePanel() {
  if ($("#nedePanel")) return;
  const scrim = document.createElement("div");
  scrim.id = "nedeScrim";
  scrim.className = "np-scrim";
  scrim.hidden = true;
  scrim.addEventListener("click", closePanel);
  const aside = document.createElement("aside");
  aside.id = "nedePanel";
  aside.className = "np";
  aside.hidden = true;
  aside.setAttribute("aria-hidden", "true");
  aside.innerHTML = `
    <div class="np-head">
      <div class="np-kicker">Uitleg</div>
      <button type="button" class="np-close" id="npClose" aria-label="Sluiten">×</button>
    </div>
    <div class="np-body" id="npBody"></div>`;
  document.body.appendChild(scrim);
  document.body.appendChild(aside);
  $("#npClose").addEventListener("click", closePanel);
}

function homeCard(note) {
  if (!note || typeof note !== "object") return {};
  const home = isSwap() ? note.en : note.nl;
  if (home && typeof home === "object") return home;
  return {};
}

function headword(card) {
  if (card.lemma || card.l) {
    return { l: card.lemma || card.l, p: card.pos || card.p || "" };
  }
  const lemmas = card.lemmas || [];
  if (lemmas[0] && (lemmas[0].l || lemmas[0].lemma)) {
    return { l: lemmas[0].l || lemmas[0].lemma, p: lemmas[0].p || lemmas[0].pos || "" };
  }
  return null;
}

function senseDef(s) {
  return s.def || s.definition || s.gloss || s.d || "";
}

function senseEx(s) {
  const nl = s.example_nl || s.ex_nl || (s.example && s.example.nl) || "";
  const en = s.example_en || s.ex_en || (s.example && s.example.en) || "";
  if (nl || en) return { nl, en };
  if (typeof s.example === "string") return { txt: s.example };
  if (typeof s.pair === "string") return { txt: s.pair };
  return null;
}

function senseReg(s) {
  return s.register || s.reg || "";
}

function fillPanel() {
  ensurePanel();
  const body = $("#npBody");
  const panel = $("#nedePanel");
  const scrim = $("#nedeScrim");
  if (!panelState) {
    panel.hidden = true;
    panel.setAttribute("aria-hidden", "true");
    scrim.hidden = true;
    document.body.classList.remove("np-open");
    document.documentElement.style.removeProperty("--np-h");
    return;
  }
  const note = chapNotes[panelState.sid] || null;
  const card = homeCard(note);
  const dutchTutor = isSwap(); // EN left → Dutch card
  const emptyMsg = dutchTutor ? "Nog geen uitleg voor dit stuk." : "No explanation cooked yet.";

  const senses = Array.isArray(card.senses) ? card.senses : [];
  const lemmas = Array.isArray(card.lemmas) ? card.lemmas : [];
  const tr = card.tr || card.translation || "";
  const gloss = card.gloss || "";
  const idea = card.idea || "";
  const hw = headword(card);
  const cefr = (note && note.cefr) || card.cefr || "";
  const reg = (note && (note.reg || note.register)) || card.reg || card.register || "";
  const gids = (note && Array.isArray(note.g) ? note.g : null) || card.g || [];
  const hasNew = senses.length || tr;
  const hasOld = gloss || idea || lemmas.length;
  const hasAny = hasNew || hasOld || (hw && hw.l) || panelState.pos || gids.length;

  let html = "";
  html += `<div class="np-quote">`;
  html += `<div class="np-nl">${pretty(panelState.nl) || "—"}</div>`;
  html += `<div class="np-en">${pretty(panelState.en) || "—"}</div>`;
  html += `</div>`;

  if (cefr || reg) {
    html += `<div class="np-meta">${esc([cefr, reg].filter(Boolean).join(" · "))}</div>`;
  }

  const lemma = (hw && hw.l) || "";
  const pos = (hw && hw.p) || panelState.pos || "";
  if (lemma || pos) {
    const head = lemma || (pos ? panelState.nl : "");
    if (head) html += `<div class="np-lemma">${esc(head)}${pos ? ` <span class="np-pos">${esc(pos)}</span>` : ""}</div>`;
  }

  if (senses.length) {
    html += `<section class="np-sec"><h3>Betekenis</h3><ol class="np-senses">`;
    for (const s of senses) {
      const def = senseDef(s);
      const ex = senseEx(s);
      const sr = senseReg(s);
      html += `<li>`;
      if (def) html += `<p class="np-def">${esc(def)}</p>`;
      if (ex) {
        if (ex.nl || ex.en) {
          html += `<p class="np-ex"><span class="np-ex-nl">${esc(ex.nl)}</span>`;
          if (ex.nl && ex.en) html += `<span class="np-ex-dot"> · </span>`;
          html += `<span class="np-ex-en">${esc(ex.en)}</span></p>`;
        } else if (ex.txt) {
          html += `<p class="np-ex">${esc(ex.txt)}</p>`;
        }
      }
      if (sr) html += `<p class="np-sreg">${esc(sr)}</p>`;
      html += `</li>`;
    }
    html += `</ol></section>`;
  } else if (gloss || idea) {
    html += `<section class="np-sec"><h3>Betekenis</h3>`;
    if (gloss) html += `<p class="np-gloss">${esc(gloss)}</p>`;
    if (idea) html += `<p class="np-idea">${esc(idea)}</p>`;
    html += `</section>`;
  }

  if (!senses.length && lemmas.length) {
    html += `<section class="np-sec"><h3>Lemma's</h3><ul class="np-lemmas">`;
    for (const lem of lemmas) {
      const l = lem.l || lem.lemma || "";
      const p = lem.p || lem.pos || "";
      const g = lem.g || lem.gloss || "";
      html += `<li><span class="np-l">${esc(l)}</span>`;
      if (p) html += ` <span class="np-pos">${esc(p)}</span>`;
      if (g) html += ` <span class="np-lg">${esc(g)}</span>`;
      html += `</li>`;
    }
    html += `</ul></section>`;
  }

  if (tr) {
    html += `<section class="np-sec"><h3>Vertaling</h3><p class="np-tr">${esc(tr)}</p></section>`;
  }

  if (gids.length) {
    const cards = gids.map((id) => grammarMap.get(id)).filter(Boolean);
    if (cards.length) {
      html += `<section class="np-sec"><h3>Grammatica</h3>`;
      for (const g of cards) {
        const name = dutchTutor ? (g.name_nl || g.name_en) : (g.name_en || g.name_nl);
        const expl = dutchTutor ? (g.explanation_nl || g.explanation_en) : (g.explanation_en || g.explanation_nl);
        html += `<article class="np-gcard">`;
        html += `<div class="np-gname">${esc(name || g.id)}</div>`;
        if (expl) html += `<p>${esc(expl)}</p>`;
        if (g.example_nl || g.example_en) {
          html += `<p class="np-ex"><span class="np-ex-nl">${esc(g.example_nl || "")}</span>`;
          if (g.example_nl && g.example_en) html += `<span class="np-ex-dot"> · </span>`;
          html += `<span class="np-ex-en">${esc(g.example_en || "")}</span></p>`;
        }
        html += `</article>`;
      }
      html += `</section>`;
    }
  }

  if (!hasAny) {
    html += `<p class="np-empty">${esc(emptyMsg)}</p>`;
  }

  body.innerHTML = html;
  panel.hidden = false;
  panel.setAttribute("aria-hidden", "false");
  if (scrim) scrim.hidden = true;
  document.body.classList.add("np-open");
  const h = panel.getBoundingClientRect().height;
  if (h > 0) document.documentElement.style.setProperty("--np-h", h + "px");
  const pair = app.querySelector(`.pair[data-id="${panelState.pairId}"]`);
  if (pair) {
    const focus = pair.querySelector(".span.on") || pair.querySelector(".nl") || pair;
    try { focus.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch { /* ignore */ }
  }
}

function clearSpanHi() {
  app.querySelectorAll(".span.on").forEach((el) => el.classList.remove("on"));
  app.querySelectorAll("mark.en-hit").forEach((m) => {
    const parent = m.parentNode;
    if (!parent) return;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    m.remove();
  });
}

function highlightPair(pair) {
  app.querySelectorAll(".pair.on").forEach((x) => x.classList.remove("on"));
  if (pair) {
    pair.classList.add("on");
    const focus = pair.querySelector(".span.on") || pair.querySelector(".nl") || pair;
    try { focus.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch { /* ignore */ }
  }
}

function paintActiveSpan(sid, pair) {
  clearSpanHi();
  if (!sid || !pair) return;
  pair.querySelectorAll(`.span[data-sid="${(window.CSS && CSS.escape) ? CSS.escape(sid) : sid.replace(/"/g, "")}"]`).forEach((el) => {
    el.classList.add("on");
    if (el.closest(".en") && !el.querySelector("mark.en-hit")) {
      const m = document.createElement("mark");
      m.className = "en-hit";
      while (el.firstChild) m.appendChild(el.firstChild);
      el.appendChild(m);
    }
  });
}

function activateSpan(sid, pair) {
  if (!sid || !pair) return;
  const p = chapParas.get(pair.dataset.id);
  const span = findUnit(p, sid);
  const nl = span ? (span.t || "") : "";
  const en = span && p ? String(p.en || "").slice(span.i, span.j) : "";
  const pos = span && (span.pos || span.p) || "";
  panelState = { sid, nl, en, pairId: pair.dataset.id, pos };
  highlightPair(pair);
  paintActiveSpan(sid, pair);
  fillPanel();
}

function closePanel() {
  panelState = null;
  clearSpanHi();
  const panel = $("#nedePanel");
  const scrim = $("#nedeScrim");
  if (panel) {
    panel.hidden = true;
    panel.setAttribute("aria-hidden", "true");
  }
  if (scrim) scrim.hidden = true;
  document.body.classList.remove("np-open");
  document.documentElement.style.removeProperty("--np-h");
}

function bindCols() {
  const cols = app.querySelector(".cols");
  if (!cols) return;
  cols.addEventListener("click", (ev) => {
    const tok = ev.target.closest(".span[data-sid]");
    if (tok) {
      ev.stopPropagation();
      activateSpan(tok.dataset.sid, tok.closest(".pair"));
      return;
    }
    const pair = ev.target.closest(".pair");
    if (pair) {
      highlightPair(pair);
      closePanel();
    }
  });
  cols.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const tok = ev.target.closest && ev.target.closest(".span[data-sid]");
    if (tok) {
      ev.preventDefault();
      activateSpan(tok.dataset.sid, tok.closest(".pair"));
      return;
    }
    if (ev.target.classList && ev.target.classList.contains("pair")) {
      ev.preventDefault();
      highlightPair(ev.target);
    }
  });
}

/* ---------- routes ---------- */

async function renderLibrary() {
  closePanel();
  const lib = await loadLibrary();
  document.title = "Nede — NL ↔ EN";
  topMid.innerHTML = "";
  topEnd.innerHTML = "";
  const cards = (lib.books || []).map((b) => `
    <a class="card" href="#/${esc(b.id)}">
      <div class="author">${esc(b.author)}</div>
      <h2>${esc(b.title_nl)}</h2>
      <div class="sub">${esc(b.title_en)}</div>
      <div class="meta">${b.n_chapters || b.chapters || "?"} h. · ${fmtWords(b.words_nl || b.nl_words)} NL · ${fmtWords(b.words_en || b.en_words)} EN</div>
    </a>`).join("");
  const dropped = (lib.dropped || []).map((d) => `<li>${esc(typeof d === "string" ? d : (d.id + " — " + (d.why || d.reason || "")))}</li>`).join("");
  app.innerHTML = `
    <section class="hero">
      <h1>Nede</h1>
      <p>Een stille tweetalige lezer. Nederlands en Engels naast elkaar — wissel van kant met EN ↔ NL. Tik een alinea om het paar te markeren. Geen account, geen netwerk nadat een hoofdstuk geladen is.</p>
    </section>
    <div class="grid">${cards}</div>
    ${dropped ? `<section class="dropped"><h3>Niet opgenomen</h3><ul>${dropped}</ul></section>` : ""}
  `;
  syncHeaderH();
}

async function renderBook(id) {
  closePanel();
  const meta = await loadMeta(id);
  document.title = meta.title_nl + " — Nede";
  topMid.innerHTML = `<span class="crumb">${esc(meta.title_nl)}</span>`;
  topEnd.innerHTML = `<a class="navbtn" href="#/">Bibliotheek</a>`;
  const items = meta.chapters.map((c, i) => `
    <li><a href="#/${esc(id)}/${c.id || i}">
      <span><span class="t-nl">${esc(c.title_nl)}</span><br><span class="t-en">${esc(c.title_en)}</span></span>
      <span class="t-en">${c.n || c.pairs || "?"} ¶</span>
    </a></li>`).join("");
  app.innerHTML = `
    <section class="bookhead">
      <div class="author">${esc(meta.author)}</div>
      <h1>${esc(meta.title_nl)}</h1>
      <p class="sub">${esc(meta.title_en)}</p>
    </section>
    <ol class="chlist">${items}</ol>
    <p class="license">${esc(meta.license || meta.attribution || "")}</p>
  `;
  syncHeaderH();
}

async function renderChap(id, chapKey) {
  const meta = await loadMeta(id);
  const i = chapIndex(meta, chapKey);
  if (i == null) { location.hash = "#/" + id; return; }
  const chMeta = meta.chapters[i];
  const [ch, notes] = await Promise.all([
    loadChap(id, chMeta.file),
    loadNotes(id, chMeta.file),
    loadGrammar()
  ]);
  chapNotes = notes || {};
  chapParas = new Map();
  const paras = ch.paras || ch.pairs || ch.paragraphs || [];
  for (const p of paras) if (p && p.id) chapParas.set(p.id, p);
  closePanel();
  document.title = `${ch.title_nl || chMeta.title_nl} — ${meta.title_nl}`;
  const prev = i > 0 ? `#/${id}/${meta.chapters[i - 1].id || i - 1}` : "";
  const next = i < meta.chapters.length - 1 ? `#/${id}/${meta.chapters[i + 1].id || i + 1}` : "";
  const opts = meta.chapters.map((c, j) =>
    `<option value="${c.id || j}" ${j === i ? "selected" : ""}>${j + 1}. ${esc(c.title_nl)}</option>`
  ).join("");
  topMid.innerHTML = `<select class="chap" id="chapSel">${opts}</select>`;
  const swapped = isSwap();
  topEnd.innerHTML = `
    <a class="navbtn" href="#/${esc(id)}">Inhoud</a>
    <button type="button" class="navbtn" id="swapBtn" aria-pressed="${swapped ? "true" : "false"}" aria-label="Wissel Engels en Nederlands" title="${swapped ? "Nederlands links, Engels rechts" : "Engels links, Nederlands rechts"}">EN ↔ NL</button>
    <button type="button" class="navbtn" id="prevBtn" ${prev ? "" : "disabled"}>←</button>
    <button type="button" class="navbtn" id="nextBtn" ${next ? "" : "disabled"}>→</button>
  `;
  const rows = paras.map(pairHTML).join("");
  app.innerHTML = `
    <section class="bookhead">
      <div class="author">${esc(meta.author)} · ${esc(meta.title_nl)}</div>
      <h1>${esc(ch.title_nl || chMeta.title_nl)}</h1>
      <p class="sub">${esc(ch.title_en || chMeta.title_en)}</p>
    </section>
    <div class="cols${swapped ? " swap" : ""}">
      <div class="lab">Nederlands</div>
      <div class="lab en">English</div>
      ${rows}
    </div>
    <p class="license">${esc(meta.license || meta.attribution || "")}</p>
  `;
  $("#chapSel").onchange = (e) => { location.hash = `#/${id}/${e.target.value}`; };
  $("#prevBtn").onclick = () => { if (prev) location.hash = prev; };
  $("#nextBtn").onclick = () => { if (next) location.hash = next; };
  $("#swapBtn").onclick = () => {
    const nextSwap = !isSwap();
    saveSwap(nextSwap);
    applySwap(nextSwap);
  };
  bindCols();
  window.scrollTo(0, 0);
  syncHeaderH();
}

async function route() {
  try {
    const { book, chap } = parseHash();
    if (!book) return renderLibrary();
    if (chap == null || chap === "") return renderBook(book);
    return renderChap(book, chap);
  } catch (err) {
    app.innerHTML = `<p class="warn">Kon dit niet laden (${esc(err.message)}). Als je het bestand lokaal opent, zou de .js-tweeling moeten laden; anders: <code>python3 -m http.server</code> in deze map.</p>`;
  }
}

ensurePanel();
bindHeaderSync();
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") closePanel();
});
window.addEventListener("hashchange", route);
route();
