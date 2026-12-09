'use strict';
// Lärarsidan: vilka lärare är lektionsfria och i tjänst en viss tid?

const STORE = 'lediga-larare-v1';
const settings = { workFrom: '08:00', workTo: '16:30', aplBusy: true, names: '' };
let index = null;

function isApl(lesson) {
  return /^APL/i.test(lesson.c) || /\/APL/i.test(lesson.g);
}

// Namn publiceras inte; var och en kan lägga in egna, som bara sparas i webbläsaren.
function teacherNames() {
  const map = new Map();
  const bySig = new Map([...(index?.teachers || [])].map((s) => [s.toLowerCase(), s]));
  for (const line of settings.names.split('\n')) {
    const m = line.trim().match(/^(\S+)[\s,;:\-–]+(.+)$/);
    if (m) map.set(bySig.get(m[1].toLowerCase()) || m[1], m[2].trim());
  }
  return map;
}

// ---------- Inställningar ----------

function loadSettings() {
  const saved = loadStore(STORE);
  // Före version 2 var APL avstängt som standard; använd inte det gamla sparade värdet.
  if (saved.settingsVersion !== 2) delete saved.aplBusy;
  Object.assign(settings, saved);
  $('workFrom').value = settings.workFrom;
  $('workTo').value = settings.workTo;
  $('aplBusy').checked = settings.aplBusy;
  $('names').value = settings.names;
}

function saveSettings() {
  Object.assign(settings, {
    workFrom: $('workFrom').value || '08:00',
    workTo: $('workTo').value || '16:30',
    aplBusy: $('aplBusy').checked,
    settingsVersion: 2,
    names: $('names').value,
  });
  localStorage.setItem(STORE, JSON.stringify(settings));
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
  const wFrom = toMin(settings.workFrom), wTo = toMin(settings.workTo);
  const groups = { free: [], guess: [], partial: [], busy: [], off: [], unknown: [] };

  for (const sig of index.teachers) {
    const t = week.teachers[sig] || { w: [], l: [] };
    const lessons = t.l.filter((l) => l.d === day)
      .map((l) => ({ ...l, sm: toMin(l.s), em: toMin(l.e), apl: isApl(l) }));
    const work = mergeBlocks(t.w.filter((w) => w[0] === day).map(([, s, e]) => ({ s, e, sm: toMin(s), em: toMin(e) })));
    const hasWorktime = t.w.length > 0;
    const busy = lessons.filter((l) => settings.aplBusy || !l.apl);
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

function blocksOf(entry) {
  return [
    ...entry.work.map((b) => ({ sm: b.sm, em: b.em, cls: 'tl-w', tip: `Arbetstid ${b.s}–${b.e}` })),
    ...entry.lessons.map((l) => ({
      sm: l.sm, em: l.em,
      cls: l.apl && !settings.aplBusy ? 'tl-l apl' : 'tl-l',
      tip: `${l.s}–${l.e} ${[l.c, l.g, l.r].filter(Boolean).join(' · ')}${l.apl ? ' (APL)' : ''}`,
    })),
  ];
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
  const q = readQuery(index);
  if (!q) return;
  let week;
  try {
    week = await loadJson(`data/${q.wk.id}.json`);
  } catch (e) {
    return showNotice(e.message);
  }
  if (!q.same()) return; // användaren hann ändra något medan veckan laddades

  const groups = classify(week, q.wk.dow, q.qFrom, q.qTo);
  const names = teacherNames();
  const subjects = index.subjects || {};
  const filter = $('filter').value.trim().toLowerCase();
  const matches = (sig) => !filter || [sig, names.get(sig) || '', ...(subjects[sig] || [])]
    .some((x) => x.toLowerCase().includes(filter));

  const times = [];
  for (const t of Object.values(week.teachers)) {
    for (const x of [...t.l.map((l) => [l.d, l.s, l.e]), ...t.w]) {
      if (x[0] === q.wk.dow) times.push([toMin(x[1]), toMin(x[2])]);
    }
  }
  if (!times.length) {
    showNotice(`Inga lektioner eller arbetstider alls i schemat ${DAYS[q.wk.dow]} ${q.date} – lov eller studiedag?`);
  }
  const range = dayRange(times, [[q.qFrom, q.qTo], [toMin(settings.workFrom), toMin(settings.workTo)]]);
  const scale = scaleHtml(range);

  const sortKey = (e) => (names.get(e.sig) || e.sig).toLowerCase();
  let html = `<h2 class="summary">${capitalize(DAYS[q.wk.dow])} ${q.date}, ${q.from}–${q.to} · vecka ${q.wk.week}</h2>`;
  for (const g of GROUPS) {
    const list = groups[g.key].filter((e) => matches(e.sig)).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'sv'));
    html += groupHtml(g, list, scale, (e) => `
      <li>
        <div class="who"><span class="sig">${esc(e.sig)}</span>${subjects[e.sig] ? ` <span class="subjects">(${esc(subjects[e.sig].join(', '))})</span>` : ''}${names.has(e.sig) ? `<span class="name">${esc(names.get(e.sig))}</span>` : ''}</div>
        ${timelineHtml(blocksOf(e), q.qFrom, q.qTo, range)}
        <div class="detail small">${detailText(e, g.key)}</div>
      </li>`);
  }
  $('results').innerHTML = html;
}

// ---------- Start ----------

(async () => {
  loadSettings();
  for (const id of ['workFrom', 'workTo', 'aplBusy']) {
    $(id).addEventListener('change', () => { saveSettings(); render(); });
  }
  $('names').addEventListener('input', () => { saveSettings(); render(); });
  index = await startPage(render);
  if (!index) return;
  if (index.staffSource === 'webbplats') {
    const missing = Number(index.withoutSignature) || 0;
    $('staffInfo').innerHTML = `Vilka lärare som visas avgörs av <a href="${esc(index.staffUrl)}">skolans webbplats</a>, som läses av varje natt.`
      + (missing ? ` ${missing} lärare saknar signatur där och kan därför inte visas.` : '');
  }
  render();
})();
