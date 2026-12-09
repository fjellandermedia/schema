'use strict';

const $ = (id) => document.getElementById(id);
const STORE = 'lediga-larare-v1';

const state = {
  index: null,
  weeks: new Map(), // id -> Promise<weekdata>
  settings: { workFrom: '08:00', workTo: '16:30', aplBusy: false, names: '' },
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
    Object.assign(state.settings, JSON.parse(localStorage.getItem(STORE) || '{}'));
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
  const weeks = state.index.weeks.map((w) => w.week);
  $('meta').textContent = `${state.index.school} · schema från Skola24 för vecka ${weeks[0]}–${weeks[weeks.length - 1]} · uppdaterat ${upd.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}`;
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

function classify(week, day, qFrom, qTo) {
  const { workFrom, workTo, aplBusy } = state.settings;
  const wFrom = toMin(workFrom), wTo = toMin(workTo);
  const perTeacher = new Map([...(state.index.teachers || []), ...week.teachers].map((t) => [t, []]));
  for (const l of week.lessons) {
    if (l.d !== day) continue;
    for (const t of l.t) {
      if (!perTeacher.has(t)) perTeacher.set(t, []);
      perTeacher.get(t).push({ ...l, sm: toMin(l.s), em: toMin(l.e), apl: isApl(l) });
    }
  }

  const groups = { between: [], edge: [], busy: [], offwork: [], none: [] };
  for (const [sig, lessons] of perTeacher) {
    lessons.sort((a, b) => a.sm - b.sm);
    const busy = lessons.filter((l) => aplBusy || !l.apl);
    const entry = { sig, lessons };
    const now = busy.filter((l) => l.sm < qTo && l.em > qFrom);
    if (now.length) {
      entry.now = now;
      groups.busy.push(entry);
      continue;
    }
    if (!busy.length) {
      entry.onlyApl = lessons.length > 0;
      groups.none.push(entry);
      continue;
    }
    const before = busy.filter((l) => l.em <= qFrom).reduce((a, l) => (!a || l.em > a.em ? l : a), null);
    const after = busy.filter((l) => l.sm >= qTo).reduce((a, l) => (!a || l.sm < a.sm ? l : a), null);
    entry.before = before;
    entry.after = after;
    entry.freeFrom = before ? before.em : null;
    entry.freeTo = after ? after.sm : null;
    if (before && after) {
      groups.between.push(entry);
    } else {
      const dayStart = Math.min(wFrom, busy[0].sm);
      const dayEnd = Math.max(wTo, Math.max(...busy.map((l) => l.em)));
      if (qFrom >= dayStart && qTo <= dayEnd) {
        entry.freeFrom ??= dayStart;
        entry.freeTo ??= dayEnd;
        groups.edge.push(entry);
      } else {
        groups.offwork.push(entry);
      }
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
  const pct = (m) => (((m - lo) / (hi - lo)) * 100).toFixed(2);
  let html = `<div class="tl" aria-hidden="true">`;
  html += `<div class="tl-q" style="left:${pct(qFrom)}%;width:${pct(qTo) - pct(qFrom)}%"></div>`;
  for (const l of entry.lessons) {
    const cls = l.apl && !state.settings.aplBusy ? 'tl-l apl' : 'tl-l';
    const tip = `${l.s}–${l.e} ${lessonLabel(l)}${l.apl ? ' (APL)' : ''}`;
    html += `<div class="${cls}" data-tip="${esc(tip)}" style="left:${pct(l.sm)}%;width:${pct(l.em) - pct(l.sm)}%"></div>`;
  }
  return html + '</div>';
}

function detailText(entry, kind) {
  const fmt = (l) => `${l.s}–${l.e} ${esc(l.c || '')}${l.r ? ` <span class="room">${esc(l.r)}</span>` : ''}`;
  switch (kind) {
    case 'between':
    case 'edge': {
      const parts = [];
      parts.push(`Ledig <strong>${fromMin(entry.freeFrom)}–${fromMin(entry.freeTo)}</strong>`);
      if (entry.before) parts.push(`före: ${fmt(entry.before)}`);
      if (entry.after) parts.push(`efter: ${fmt(entry.after)}`);
      if (!entry.before) parts.push('ingen lektion innan');
      if (!entry.after) parts.push('ingen lektion efter');
      return parts.join(' · ');
    }
    case 'busy':
      return entry.now.map(fmt).join(' · ');
    case 'offwork':
      return 'Har lektioner denna dag men tiden ligger utanför arbetstiden';
    case 'none':
      return entry.onlyApl ? 'Bara APL denna dag' : 'Inga lektioner denna dag';
  }
  return '';
}

const GROUPS = [
  { key: 'between', title: 'Lediga mellan två lektioner', note: 'Har lektion både före och efter, så de är troligen på skolan.', open: true, tone: 'good' },
  { key: 'edge', title: 'Lediga före första eller efter sista lektionen', note: 'Har lektioner denna dag och tiden ligger inom arbetstiden.', open: true, tone: 'ok' },
  { key: 'busy', title: 'Har lektion', open: false, tone: 'busy' },
  { key: 'offwork', title: 'Utanför arbetstid', open: false, tone: 'muted' },
  { key: 'none', title: 'Inga lektioner denna dag', note: 'Kan vara lediga, i tjänst utan lektioner eller arbeta deltid.', open: false, tone: 'muted' },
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
  const matches = (sig) => !filter || sig.toLowerCase().includes(filter) || (names.get(sig) || '').toLowerCase().includes(filter);

  const dayLessons = week.lessons.filter((l) => l.d === wk.dow);
  if (!dayLessons.length) {
    showNotice(`Inga lektioner alls i schemat ${DAYS[wk.dow]} ${date} – lov eller studiedag?`);
  }
  let lo = 480, hi = 990;
  for (const l of dayLessons) {
    lo = Math.min(lo, toMin(l.s));
    hi = Math.max(hi, toMin(l.e));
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
          <div class="who"><span class="sig">${esc(e.sig)}</span>${names.has(e.sig) ? `<span class="name">${esc(names.get(e.sig))}</span>` : ''}</div>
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
