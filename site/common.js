'use strict';
// Gemensamt för lärar- och salsidan.

const $ = (id) => document.getElementById(id);

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const pad = (n) => String(n).padStart(2, '0');
const fromMin = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAYS = ['', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'];
const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

function isoWeekOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dow);
  const year = dt.getUTCFullYear();
  const week = Math.ceil(((dt - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return { year, week, dow, id: `${year}-W${pad(week)}` };
}

function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function loadStore(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}');
  } catch {
    return {};
  }
}

// ---------- Datum, tid och URL ----------

// Fyll i datum och tid från adressen (#d=…&f=…&t=…) eller med rimliga förval.
function initQuery() {
  const p = new URLSearchParams(location.hash.slice(1));
  const now = new Date();
  let date = localDateStr(now);
  let from;
  const dow = now.getDay();
  if (dow === 6 || dow === 0) {
    const next = new Date(now);
    next.setDate(now.getDate() + (dow === 6 ? 2 : 1));
    date = localDateStr(next);
    from = 600;
  } else {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    from = nowMin >= 480 && nowMin <= 960 ? Math.floor(nowMin / 5) * 5 : 600;
  }
  $('date').value = p.get('d') || date;
  $('from').value = p.get('f') || fromMin(from);
  $('to').value = p.get('t') || fromMin(Math.min(from + 60, 23 * 60 + 55));
}

function writeHash() {
  const p = new URLSearchParams({ d: $('date').value, f: $('from').value, t: $('to').value });
  history.replaceState(null, '', '#' + p.toString());
}

// Behåll datum och tid när man byter sida.
function linkNav() {
  document.querySelectorAll('nav.switch a').forEach((a) => {
    a.addEventListener('click', () => { a.href = a.getAttribute('href').split('#')[0] + location.hash; });
  });
}

// ---------- Data ----------

const cache = new Map();
function loadJson(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(path, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`Kunde inte läsa ${path}`);
      return r.json();
    }));
  }
  return cache.get(path);
}

async function loadIndex() {
  const index = await loadJson('data/index.json');
  const upd = new Date(index.updated);
  const ws = index.weeks;
  const first = ws[0], last = ws[ws.length - 1];
  const range = first.year === last.year
    ? `vecka ${first.week}–${last.week} ${last.year}`
    : `vecka ${first.week} ${first.year} – vecka ${last.week} ${last.year}`;
  $('meta').textContent = `${index.school} · schema från Skola24 för ${range} · uppdaterat ${upd.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}`;
  return index;
}

function showNotice(text) {
  const n = $('notice');
  n.textContent = text;
  n.hidden = false;
}

// Läser och kontrollerar datum och tid. Returnerar null (och visar ett meddelande) om
// något inte går att visa.
function readQuery(index) {
  const date = $('date').value, from = $('from').value, to = $('to').value;
  $('notice').hidden = true;
  $('results').innerHTML = '';
  if (!index || !date || !from || !to) return null;
  writeHash();
  const qFrom = toMin(from), qTo = toMin(to);
  if (qTo <= qFrom) return showNotice('Sluttiden måste vara efter starttiden.'), null;
  const wk = isoWeekOf(date);
  if (wk.dow > 5) return showNotice('Det är helg den dagen.'), null;
  if (!index.weeks.some((w) => w.id === wk.id)) {
    const ws = index.weeks;
    return showNotice(`Schemat för vecka ${wk.week} ${wk.year} finns inte hämtat. Schemat finns för vecka ${ws[0].week} ${ws[0].year} – vecka ${ws[ws.length - 1].week} ${ws[ws.length - 1].year}.`), null;
  }
  return { date, from, to, qFrom, qTo, wk, same: () => date === $('date').value && from === $('from').value && to === $('to').value };
}

// ---------- Tidslinje ----------

// Tidsintervall för tidslinjerna: hela timmar som täcker alla tider.
function dayRange(times, extra) {
  let lo = 480, hi = 990;
  for (const [s, e] of [...times, ...extra]) {
    lo = Math.min(lo, s);
    hi = Math.max(hi, e);
  }
  return [Math.floor(lo / 60) * 60, Math.ceil(hi / 60) * 60];
}

function scaleHtml([lo, hi]) {
  const hours = [];
  for (let h = lo; h <= hi; h += 60) hours.push(h);
  return `<div class="scale" aria-hidden="true">${hours.map((h) => `<span style="left:${(((h - lo) / (hi - lo)) * 100).toFixed(2)}%">${h / 60}</span>`).join('')}</div>`;
}

// blocks: [{ sm, em, cls, tip }]
function timelineHtml(blocks, qFrom, qTo, [lo, hi]) {
  const pct = (m) => ((Math.min(Math.max(m, lo), hi) - lo) / (hi - lo)) * 100;
  const pos = (a, b) => `left:${pct(a).toFixed(2)}%;width:${(pct(b) - pct(a)).toFixed(2)}%`;
  const block = (b) => `<div class="${b.cls}"${b.tip ? ` data-tip="${esc(b.tip)}"` : ''} style="${pos(b.sm, b.em)}"></div>`;
  return `<div class="tl" aria-hidden="true">${blocks.filter((b) => b.cls === 'tl-w').map(block).join('')}`
    + `<div class="tl-q" style="${pos(qFrom, qTo)}"></div>`
    + `${blocks.filter((b) => b.cls !== 'tl-w').map(block).join('')}</div>`;
}

function groupHtml(g, items, scale, itemHtml) {
  return `<details class="group ${g.tone}" ${g.open ? 'open' : ''}>
    <summary><span class="count">${items.length}</span> ${g.title}</summary>
    ${g.note ? `<p class="muted small note">${g.note}</p>` : ''}
    ${items.length ? scale : ''}
    <ul class="teachers">${items.map(itemHtml).join('')}</ul>
  </details>`;
}

// ---------- Tooltip ----------

function initTooltip() {
  const tip = $('tooltip');
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.hidden = true; return; }
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
  });
  document.addEventListener('pointermove', (e) => {
    if (tip.hidden) return;
    const x = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
    tip.style.left = `${x}px`;
    tip.style.top = `${e.clientY + 16}px`;
  });
}

// Gemensam start: koppla formuläret, läs index och rita.
async function startPage(render) {
  initQuery();
  initTooltip();
  linkNav();
  for (const id of ['date', 'from', 'to']) $(id).addEventListener('change', render);
  $('filter').addEventListener('input', render);
  $('query').addEventListener('submit', (e) => { e.preventDefault(); render(); });
  window.addEventListener('hashchange', () => { initQuery(); render(); });
  try {
    const index = await loadIndex();
    return index;
  } catch (e) {
    $('meta').textContent = '';
    showNotice(`${e.message}. Har schemat hämtats? Kör "node scripts/fetch.mjs".`);
    return null;
  }
}
