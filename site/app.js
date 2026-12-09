'use strict';

const $ = (id) => document.getElementById(id);
const STORE = 'lediga-larare-v1';

const state = {
  index: null,
  weeks: new Map(), // id -> Promise<weekdata>
  settings: { workFrom: '08:00', workTo: '16:30', aplBusy: true, names: '' },
};

// ---------- Hjälpfunktioner ----------

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const fromMin = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const pad = (n) => String(n).padStart(2, '0');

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

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DAYS = ['', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'];

function isApl(lesson) {
  return /^APL/i.test(lesson.c) || /\/APL/i.test(lesson.g);
}

function parseNames(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\S+)[\s,;:\-–]+(.+)$/);
    if (m) map.set(m[1], m[2].trim());
  }
  return map;
}

// ---------- Inställningar och URL ----------

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
    // Före version 2 var APL avstängt som standard; använd inte det gamla sparade värdet.
    if (saved.settingsVersion !== 2) delete saved.aplBusy;
    Object.assign(state.settings, saved);
  } catch { /* ignorera trasig lagring */ }
  $('workFrom').value = state.settings.workFrom;
  $('workTo').value = state.settings.workTo;
  $('aplBusy').checked = state.settings.aplBusy;
  $('names').value = state.settings.names;
}

function saveSettings() {
  state.settings = {
    workFrom: $('workFrom').value || '08:00',
    workTo: $('workTo').value || '16:30',
    aplBusy: $('aplBusy').checked,
    settingsVersion: 2,
    names: $('names').value,
  };
  localStorage.setItem(STORE, JSON.stringify(state.settings));
}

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

// ---------- Data ----------

async function loadIndex() {
  const res = await fetch('data/index.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error('Kunde inte läsa data/index.json');
  state.index = await res.json();
  const upd = new Date(state.index.updated);
  const ws = state.index.weeks;
  const first = ws[0], last = ws[ws.length - 1];
  const range = first.year === last.year
    ? `vecka ${first.week}–${last.week} ${last.year}`
    : `vecka ${first.week} ${first.year} – vecka ${last.week} ${last.year}`;
  $('meta').textContent = `${state.index.school} · schema från Skola24 för ${range} · uppdaterat ${upd.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}`;
}

function loadWeek(id) {
  if (!state.weeks.has(id)) {
    state.weeks.set(id, fetch(`data/${id}.json`, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`Kunde inte läsa veckan ${id}`);
      return r.json();
    }));
  }
  return state.weeks.get(id);
}

// ---------- Logik ----------

// Slå ihop arbetstidsblock som ligger kant i kant.
function mergeBlocks(blocks) {
  const out = [];
  for (const b of [...blocks].sort((a, b) => a.sm - b.sm)) {
    const last = out[out.length - 1];
    if (last && b.sm <= last.em) last.em = Math.max(last.em, b.em);
    else out.push({ ...b });
  }
  return out;
}

function classify(week, day, qFrom, qTo) {
  const { workFrom, workTo, aplBusy } = state.settings;
  const wFrom = toMin(workFrom), wTo = toMin(workTo);
  const sigs = new Set([...(state.index.teachers || []), ...Object.keys(week.teachers)]);

  const groups = { free: [], guess: [], partial: [], busy: [], off: [], unknown: [] };
  for (const sig of sigs) {
    const t = week.teachers[sig] || { w: [], l: [] };
    const lessons = t.l.filter((l) => l.d === day)
      .map((l) => ({ ...l, sm: toMin(l.s), em: toMin(l.e), apl: isApl(l) }));
    const work = mergeBlocks(t.w.filter((w) => w[0] === day).map(([, s, e]) => ({ s, e, sm: toMin(s), em: toMin(e) })));
    const hasWorktime = t.w.length > 0;
    const busy = lessons.filter((l) => aplBusy || !l.apl);
    const entry = { sig, lessons, work, hasWorktime };

    const now = busy.filter((l) => l.sm < qTo && l.em > qFrom);
    if (now.length) {
      entry.now = now;
      groups.busy.push(entry);
      continue;
    }

    const before = busy.filter((l) => l.em <= qFrom).reduce((a, l) => (!a || l.em > a.em ? l : a), null);
    const after = busy.filter((l) => l.sm >= qTo).reduce((a, l) => (!a || l.sm < a.sm ? l : a), null);
    entry.before = before;
    entry.after = after;

    if (hasWorktime) {
      // Arbetstiden finns i Skola24: använd den.
      const covered = work.reduce((n, b) => n + Math.max(0, Math.min(b.em, qTo) - Math.max(b.sm, qFrom)), 0);
      if (covered >= qTo - qFrom) {
        const block = work.find((b) => b.sm <= qFrom && b.em >= qTo);
        entry.freeFrom = Math.max(block.sm, before ? before.em : 0);
        entry.freeTo = Math.min(block.em, after ? after.sm : 24 * 60);
        groups.free.push(entry);
      } else if (covered > 0) {
        groups.partial.push(entry);
      } else {
        groups.off.push(entry);
      }
      continue;
    }

    // Ingen arbetstid i Skola24: uppskatta utifrån lektionerna och standardarbetstiden.
    if (!busy.length) {
      entry.onlyApl = lessons.length > 0;
      groups.unknown.push(entry);
      continue;
    }
    const dayStart = Math.min(wFrom, busy[0].sm);
    const dayEnd = Math.max(wTo, Math.max(...busy.map((l) => l.em)));
    if ((before && after) || (qFrom >= dayStart && qTo <= dayEnd)) {
      entry.freeFrom = before ? before.em : dayStart;
      entry.freeTo = after ? after.sm : dayEnd;
      groups.guess.push(entry);
    } else {
      groups.off.push(entry);
    }
  }
  return groups;
}

// ---------- Rendering ----------

function lessonLabel(l) {
  return [l.c, l.g, l.r].filter(Boolean).join(' · ');
}

function timeline(entry, qFrom, qTo, range) {
  const [lo, hi] = range;
  const pct = (m) => ((Math.min(Math.max(m, lo), hi) - lo) / (hi - lo)) * 100;
  const pos = (a, b) => `left:${pct(a).toFixed(2)}%;width:${(pct(b) - pct(a)).toFixed(2)}%`;
  let html = `<div class="tl" aria-hidden="true">`;
  for (const b of entry.work) {
    html += `<div class="tl-w" data-tip="Arbetstid ${b.s}–${b.e}" style="${pos(b.sm, b.em)}"></div>`;
  }
  html += `<div class="tl-q" style="${pos(qFrom, qTo)}"></div>`;
  for (const l of entry.lessons) {
    const cls = l.apl && !state.settings.aplBusy ? 'tl-l apl' : 'tl-l';
    const tip = `${l.s}–${l.e} ${lessonLabel(l)}${l.apl ? ' (APL)' : ''}`;
    html += `<div class="${cls}" data-tip="${esc(tip)}" style="${pos(l.sm, l.em)}"></div>`;
  }
  return html + '</div>';
}

function detailText(entry, kind) {
  const fmt = (l) => `${l.s}–${l.e} ${esc(l.c || '')}${l.r ? ` <span class="room">${esc(l.r)}</span>` : ''}`;
  const workText = () => entry.work.length
    ? `arbetstid ${entry.work.map((b) => `${b.s}–${b.e}`).join(', ')}`
    : 'ingen arbetstid denna dag';
  const around = () => [
    entry.before ? `före: ${fmt(entry.before)}` : 'ingen lektion innan',
    entry.after ? `efter: ${fmt(entry.after)}` : 'ingen lektion efter',
  ];
  switch (kind) {
    case 'free':
      return [`Ledig <strong>${fromMin(entry.freeFrom)}–${fromMin(entry.freeTo)}</strong>`, ...around()].join(' · ');
    case 'guess':
      return [
        `Ledig <strong>${fromMin(entry.freeFrom)}–${fromMin(entry.freeTo)}</strong>`,
        entry.before && entry.after ? 'mellan två lektioner' : null,
        ...around(),
      ].filter(Boolean).join(' · ');
    case 'partial':
      return `Lektionsfri, men bara delvis i tjänst: ${workText()}`;
    case 'busy':
      return [...new Set(entry.now.map(fmt))].join(' · ');
    case 'off':
      return entry.hasWorktime ? `Inte i tjänst · ${workText()}` : 'Tiden ligger utanför standardarbetstiden';
    case 'unknown':
      return entry.onlyApl ? 'Bara APL denna dag' : 'Inga lektioner denna dag';
  }
  return '';
}

const GROUPS = [
  { key: 'free', title: 'Lektionsfria och i tjänst', note: 'Enligt arbetstiden som är inlagd i Skola24.', open: true, tone: 'good' },
  { key: 'guess', title: 'Lektionsfria – arbetstid saknas i Skola24', note: 'Uppskattat: har lektioner samma dag, och tiden ligger mellan två lektioner eller inom standardarbetstiden (se Inställningar).', open: true, tone: 'ok' },
  { key: 'partial', title: 'Lektionsfria, men bara delvis i tjänst', open: false, tone: 'ok' },
  { key: 'busy', title: 'Har lektion eller möte', open: false, tone: 'busy' },
  { key: 'off', title: 'Inte i tjänst', open: false, tone: 'muted' },
  { key: 'unknown', title: 'Arbetstid saknas och inga lektioner denna dag', open: false, tone: 'muted' },
];

async function render() {
  const date = $('date').value, from = $('from').value, to = $('to').value;
  const notice = $('notice'), out = $('results');
  notice.hidden = true;
  out.innerHTML = '';
  if (!state.index || !date || !from || !to) return;
  writeHash();

  const qFrom = toMin(from), qTo = toMin(to);
  if (qTo <= qFrom) return showNotice('Sluttiden måste vara efter starttiden.');
  const wk = isoWeekOf(date);
  if (wk.dow > 5) return showNotice('Det är helg den dagen.');
  if (!state.index.weeks.some((w) => w.id === wk.id)) {
    const ws = state.index.weeks.map((w) => w.week);
    return showNotice(`Schemat för vecka ${wk.week} finns inte hämtat. Tillgängliga veckor: ${ws.join(', ')}.`);
  }

  let week;
  try {
    week = await loadWeek(wk.id);
  } catch (e) {
    return showNotice(e.message);
  }
  // Användaren kan ha hunnit ändra något medan veckan laddades.
  if (date !== $('date').value || from !== $('from').value || to !== $('to').value) return;

  const groups = classify(week, wk.dow, qFrom, qTo);
  const names = parseNames(state.settings.names);
  const filter = $('filter').value.trim().toLowerCase();
  const subjects = state.index.subjects || {};
  const matches = (sig) => !filter || [sig, names.get(sig) || '', ...(subjects[sig] || [])]
    .some((x) => x.toLowerCase().includes(filter));

  let lo = 480, hi = 990, any = false;
  for (const t of Object.values(week.teachers)) {
    for (const x of [...t.l.map((l) => [l.d, l.s, l.e]), ...t.w]) {
      if (x[0] !== wk.dow) continue;
      any = true;
      lo = Math.min(lo, toMin(x[1]));
      hi = Math.max(hi, toMin(x[2]));
    }
  }
  if (!any) {
    showNotice(`Inga lektioner eller arbetstider alls i schemat ${DAYS[wk.dow]} ${date} – lov eller studiedag?`);
  }
  lo = Math.min(lo, qFrom, toMin(state.settings.workFrom));
  hi = Math.max(hi, qTo, toMin(state.settings.workTo));
  lo = Math.floor(lo / 60) * 60;
  hi = Math.ceil(hi / 60) * 60;

  const hours = [];
  for (let h = lo; h <= hi; h += 60) hours.push(h);
  const scale = `<div class="scale" aria-hidden="true">${hours.map((h) => `<span style="left:${(((h - lo) / (hi - lo)) * 100).toFixed(2)}%">${h / 60}</span>`).join('')}</div>`;

  const sortKey = (e) => (names.get(e.sig) || e.sig).toLowerCase();
  let html = `<h2 class="summary">${DAYS[wk.dow][0].toUpperCase() + DAYS[wk.dow].slice(1)} ${date}, ${from}–${to} · vecka ${wk.week}</h2>`;
  for (const g of GROUPS) {
    const list = groups[g.key].filter((e) => matches(e.sig)).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'sv'));
    html += `<details class="group ${g.tone}" ${g.open ? 'open' : ''}>
      <summary><span class="count">${list.length}</span> ${g.title}</summary>
      ${g.note ? `<p class="muted small note">${g.note}</p>` : ''}
      ${list.length ? scale : ''}
      <ul class="teachers">${list.map((e) => `
        <li>
          <div class="who"><span class="sig">${esc(e.sig)}</span>${subjects[e.sig] ? ` <span class="subjects">(${esc(subjects[e.sig].join(', '))})</span>` : ''}${names.has(e.sig) ? `<span class="name">${esc(names.get(e.sig))}</span>` : ''}</div>
          ${timeline(e, qFrom, qTo, [lo, hi])}
          <div class="detail small">${detailText(e, g.key)}</div>
        </li>`).join('')}
      </ul>
    </details>`;
  }
  out.innerHTML = html;
}

function showNotice(text) {
  const n = $('notice');
  n.textContent = text;
  n.hidden = false;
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

// ---------- Start ----------

async function main() {
  loadSettings();
  initQuery();
  initTooltip();

  for (const id of ['date', 'from', 'to']) $(id).addEventListener('change', render);
  $('filter').addEventListener('input', render);
  for (const id of ['workFrom', 'workTo', 'aplBusy']) {
    $(id).addEventListener('change', () => { saveSettings(); render(); });
  }
  $('names').addEventListener('input', () => { saveSettings(); render(); });
  $('query').addEventListener('submit', (e) => { e.preventDefault(); render(); });
  window.addEventListener('hashchange', () => { initQuery(); render(); });

  try {
    await loadIndex();
  } catch (e) {
    $('meta').textContent = '';
    showNotice(`${e.message}. Har schemat hämtats? Kör "node scripts/fetch.mjs".`);
    return;
  }
  render();
}

main();
