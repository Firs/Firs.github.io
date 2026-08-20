/* Nede static reader — serverless, signupless, no analytics */
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const topMid = $("#topMid");
const topEnd = $("#topEnd");

let library = null;
const metaCache = new Map();
const chapCache = new Map();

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
}

function fmtWords(n) {
  if (!n) return "";
  return n >= 1000 ? Math.round(n / 1000) + "k woorden" : n + " woorden";
}

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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

async function renderLibrary() {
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
      <p>Een stille tweetalige lezer. Nederlands links, Engels rechts. Tik een alinea om het paar te markeren. Geen account, geen netwerk nadat een hoofdstuk geladen is.</p>
    </section>
    <div class="grid">${cards}</div>
    ${dropped ? `<section class="dropped"><h3>Niet opgenomen</h3><ul>${dropped}</ul></section>` : ""}
  `;
}

async function renderBook(id) {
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
}

function nlHTML(p) {
  if (p.nl_spans && p.nl_spans.length) {
    return p.nl_spans.map((s) => `<span class="span">${esc(s.t || s.text || "")}</span>`).join(" ");
  }
  const nl = p.nl || p.n || "";
  return nl ? esc(nl) : '<span class="empty">—</span>';
}

function pairHTML(p) {
  const en = p.en || p.e || "";
  const enShow = en ? esc(en) : '<span class="empty">—</span>';
  return `<div class="pair" data-id="${esc(p.id)}" tabindex="0">
    <div class="nl">${nlHTML(p)}</div>
    <div class="en">${enShow}</div>
  </div>`;
}

async function renderChap(id, chapKey) {
  const meta = await loadMeta(id);
  const i = chapIndex(meta, chapKey);
  if (i == null) { location.hash = "#/" + id; return; }
  const chMeta = meta.chapters[i];
  const ch = await loadChap(id, chMeta.file);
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
  const rows = (ch.paras || ch.pairs || ch.paragraphs || []).map(pairHTML).join("");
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
  app.querySelectorAll(".pair").forEach((el) => {
    const on = () => {
      app.querySelectorAll(".pair.on").forEach((x) => x.classList.remove("on"));
      el.classList.add("on");
      el.scrollIntoView({ block: "nearest" });
    };
    el.addEventListener("click", on);
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); on(); }
    });
  });
  window.scrollTo(0, 0);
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

window.addEventListener("hashchange", route);
route();
