#!/usr/bin/env node
// Hämtar lärarnas och salarnas scheman från Skola24 och sparar dem per vecka som JSON
// i site/data/.
//
// 1. Lärarna (signatur och namn) läses från skolans webbplats. Går det inte samlas
//    signaturerna i stället in från alla klass-, sal- och kursscheman i Skola24.
// 2. Varje lärares eget schema hämtas med signaturen. Det innehåller alla lektioner
//    och möten, och arbetstiden som egna block ("WorktimeLesson").
// 3. Varje sals schema hämtas.
// 4. Lärarnas ämnen räknas fram ur kurskoderna med hjälp av Skolverkets API.
//
// Användning:  node scripts/fetch.mjs [antal veckor framåt]
// Utan antal hämtas resten av läsåret.
// Miljövariabler (valfria): SKOLA24_HOST, SKOLA24_UNIT, WEEKS_AHEAD, CONCURRENCY

import { mkdir, writeFile, readFile, readdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSubjectLookup } from './subjects.mjs';
import { loadStaff, STAFF_URL } from './staff.mjs';
import { buildDays, SLOT_START, SLOT_MINUTES, SLOT_COUNT } from './api.mjs';

const HOST = process.env.SKOLA24_HOST || 'varnamo.skola24.se';
const UNIT_NAME = process.env.SKOLA24_UNIT || 'Finnvedens gymnasium';
const WEEKS_ARG = String(process.argv[2] || process.env.WEEKS_AHEAD || '').trim();
const WEEKS_AHEAD = /^\d+$/.test(WEEKS_ARG) ? Number(WEEKS_ARG) : null; // null = resten av läsåret
const CONCURRENCY = Number(process.env.CONCURRENCY || 6);
const API = 'https://web.skola24.se/api';
// Publik nyckel som Skola24:s egen webbklient skickar med i varje anrop.
const X_SCOPE = '8a22163c-8662-4535-9050-bc5e1923df48';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data');
const API_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'api', 'v1');

// Selektionstyper i Skola24:s render-API.
const TYPE = { class: 0, course: 1, room: 3, signature: 4 };

async function post(path, body, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(API + path, {
        method: 'POST',
        headers: { 'X-Scope': X_SCOPE, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} från ${path}`);
      const json = await res.json();
      if (json.error || json.exception) throw new Error(`${path}: ${JSON.stringify(json.error || json.exception)}`);
      return json.data;
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 1000 * i * i));
    }
  }
}

async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

// ISO-vecka för ett datum (UTC).
function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return { year, week };
}

// Måndagen i en ISO-vecka, som YYYY-MM-DD.
function mondayOf(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() || 7) - 1) + (week - 1) * 7);
  return monday.toISOString().slice(0, 10);
}

const pad = (n) => String(n).padStart(2, '0');
const fromMinutes = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const weekId = ({ year, week }) => `${year}-W${pad(week)}`;

async function main() {
  const units = (await post('/services/skola24/get/timetable/viewer/units', {
    getTimetableViewerUnitsRequest: { hostName: HOST },
  })).getTimetableViewerUnitsResponse.units;
  const unit = units.find((u) => u.unitId.toLowerCase() === UNIT_NAME.toLowerCase());
  if (!unit) throw new Error(`Hittar inte skolan "${UNIT_NAME}" på ${HOST}`);

  const years = (await post('/get/active/school/years', { hostName: HOST, checkSchoolYearsFeatures: false }))
    .activeSchoolYears;

  const sel = await post('/get/timetable/selection', {
    hostName: HOST,
    unitGuid: unit.unitGuid,
    filters: { class: true, course: true, group: false, period: false, room: true, student: false, subject: false, teacher: false },
  });

  const rooms = new Set(sel.rooms.map((r) => r.name.trim()));
  const classes = new Set(sel.classes.map((c) => c.groupName.trim()));
  const courses = new Set(sel.courses.map((c) => c.id.trim()));
  const roomList = sel.rooms
    .map((r) => ({ id: r.eid, name: r.name.trim() }))
    .sort((a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true }));

  // En renderingsnyckel slutar fungera efter ungefär en minut (svaren blir då tomma
  // utan felmeddelande), så hämta en ny var 30:e sekund.
  let keyPromise = null, keyTime = 0;
  const renderKey = () => {
    if (!keyPromise || Date.now() - keyTime > 30000) {
      keyTime = Date.now();
      keyPromise = post('/get/timetable/render/key', '').then((d) => d.key);
      keyPromise.catch(() => { keyPromise = null; });
    }
    return keyPromise;
  };

  const now = new Date();
  const findYear = (date) => years.find((y) => y.from.slice(0, 10) <= date && date <= y.to.slice(0, 10));
  const today = now.toISOString().slice(0, 10);
  // Utan angivet antal veckor: hämta till och med sista veckan i det läsår som pågår
  // (Skola24 publicerar inte nästa läsår förrän det närmar sig).
  const lastDay = (findYear(today) || years[years.length - 1]).to.slice(0, 10);
  const weeks = [];
  for (let i = 0; WEEKS_AHEAD === null ? i < 60 : i <= WEEKS_AHEAD; i++) {
    const wk = isoWeek(new Date(now.getTime() + i * 7 * 86400000));
    const monday = mondayOf(wk.year, wk.week);
    if (WEEKS_AHEAD === null && i > 0 && monday > lastDay) break;
    const schoolYear = findYear(monday) || years[0];
    weeks.push({ ...wk, id: weekId(wk), monday, schoolYear: schoolYear.guid });
  }
  console.log(`Hämtar ${weeks.length} veckor: ${weeks[0].id} – ${weeks[weeks.length - 1].id}`);

  const render = async (wk, type, selection) => post('/render/timetable', {
    renderKey: await renderKey(), host: HOST, unitGuid: unit.unitGuid, schoolYear: wk.schoolYear,
    startDate: null, endDate: null, scheduleDay: 0, blackAndWhite: false,
    width: 1200, height: 800, selectionType: TYPE[type], selection,
    showHeader: false, periodText: '', week: wk.week, year: wk.year,
    privateFreeTextMode: false, privateSelectionMode: null, customerKey: '',
  });

  const SIG = /^[A-ZÅÄÖ][A-Za-zÅÄÖåäöéü]{1,3}$/;
  const isOther = (tok) => rooms.has(tok) || classes.has(tok) || courses.has(tok) || tok.includes('/');
  // Lärarsignaturer står på plats 1 i klass-, sal- och kursscheman.
  const teachersIn = (texts) => ((texts || [])[1] || '').split(/[,\s]+/)
    .filter((tok) => tok && SIG.test(tok) && !isOther(tok));

  // ---- 1. Lärare ----
  let staff = [], withoutSignature = [], staffSource = 'webbplats';
  try {
    ({ teachers: staff, withoutSignature } = await loadStaff());
    if (staff.length < 20) throw new Error(`bara ${staff.length} lärare hittades`);
    console.log(`Lärare från webbplatsen: ${staff.length} st (${withoutSignature.length} utan signatur)`);
  } catch (err) {
    // Reserv: samla in signaturerna ur klass-, sal- och kursscheman. Det tar en halv
    // minut per vecka, så bara de två första veckorna med lektioner och sedan var
    // sjätte vecka gås igenom.
    console.warn(`  ! Kunde inte läsa lärarlistan på webbplatsen (${err.message}); samlar in signaturer från Skola24`);
    staffSource = 'skola24';
    staff = [];
    const found = new Set();
    const sources = [
      ...sel.classes.map((c) => ({ type: 'class', id: c.groupGuid, name: c.groupName })),
      ...roomList.map((r) => ({ type: 'room', id: r.id, name: r.name })),
      ...sel.courses.map((c) => ({ type: 'course', id: c.eid, name: c.id })),
    ];
    let harvested = 0, lastHarvest = -Infinity;
    for (const [i, wk] of weeks.entries()) {
      if (harvested >= 2 && i - lastHarvest < 6) continue;
      let lessons = 0;
      await pool(sources, CONCURRENCY, async (src) => {
        try {
          for (const l of (await render(wk, src.type, src.id)).lessonInfo || []) {
            lessons++;
            teachersIn(l.texts).forEach((t) => found.add(t));
          }
        } catch (e) {
          console.warn(`  ! ${src.type} ${src.name}: ${e.message}`);
        }
      });
      if (lessons > 0) { harvested++; lastHarvest = i; }
      console.log(`Signaturer från ${wk.id}: ${found.size} st`);
    }
    staff = [...found].sort().map((sig) => ({ sig, name: '' }));
  }
  if (staff.length === 0) throw new Error('Hittade inga lärare');
  const signatures = staff.map((t) => t.sig);

  // Skola24:s webbklient krypterar signaturen innan den skickas; gör likadant.
  const encrypted = new Map();
  await pool(signatures, CONCURRENCY, async (sig) => {
    encrypted.set(sig, (await post('/encrypt/signature', { signature: sig })).signature);
  });

  // ---- Ämnen ----
  let subjectOf = () => null;
  try {
    subjectOf = await loadSubjectLookup();
  } catch (err) {
    console.warn(`  ! Kunde inte hämta ämnen från Skolverket: ${err.message}`);
  }
  const subjectCount = new Map(); // signatur -> Map(ämne -> antal lektioner)
  // Skolans egna koder som inte finns hos Skolverket: visa program eller skolform i stället.
  const localLabel = ({ c, g }) => {
    const program = (g.split(/[,/]/)[0] || '').trim().replace(/\d.*$/, '');
    if (/^PGÄ/.test(c) && program) return `PGÄ ${program}`; // programgemensamma ämnen
    if (program === 'AGY') return 'AGY';
    return null;
  };

  const classify = (texts) => {
    const c = [], g = [], r = [];
    for (const raw of texts || []) {
      const text = (raw || '').trim();
      if (!text) continue;
      const toks = text.split(/[,\s]+/).filter(Boolean);
      if (toks.every((x) => rooms.has(x))) r.push(text);
      else if (text.includes('/') || toks.every((x) => classes.has(x))) g.push(text);
      else c.push(text);
    }
    return { c: c.join(', '), g: g.join(', '), r: r.join(', ') };
  };

  await mkdir(OUT_DIR, { recursive: true });
  const written = [];
  const fetched = []; // { wk, teachers, roomData } för API-filerna
  const failures = { teacher: 0, room: 0 };

  for (const wk of weeks) {
    const t0 = Date.now();
    let failed = 0;

    // ---- 2. Lärarnas scheman ----
    const teachers = {};
    await pool(signatures, CONCURRENCY, async (sig) => {
      let data;
      try {
        data = await render(wk, 'signature', encrypted.get(sig));
      } catch (err) {
        failed++;
        console.warn(`  ! ${sig}: ${err.message}`);
        return;
      }
      const worktimeGuids = new Set();
      for (const b of data.boxList || []) {
        if (b.type === 'WorktimeLesson') (b.lessonGuids || []).forEach((g) => worktimeGuids.add(g));
      }
      const w = [], l = [];
      for (const li of data.lessonInfo || []) {
        const d = li.dayOfWeekNumber, s = li.timeStart.slice(0, 5), e = li.timeEnd.slice(0, 5);
        if (worktimeGuids.has(li.guidId)) w.push([d, s, e]);
        else l.push({ d, s, e, ...classify(li.texts) });
      }
      for (const lesson of l) {
        const subject = subjectOf(lesson.c) || localLabel(lesson);
        if (!subject) continue;
        if (!subjectCount.has(sig)) subjectCount.set(sig, new Map());
        const m = subjectCount.get(sig);
        m.set(subject, (m.get(subject) || 0) + 1);
      }
      if (!w.length && !l.length) return;
      w.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
      l.sort((a, b) => a.d - b.d || a.s.localeCompare(b.s));
      teachers[sig] = { w, l };
    });
    if (failed > signatures.length * 0.1) throw new Error(`För många misslyckade anrop (${failed}/${signatures.length}) för lärare ${wk.id}`);
    failures.teacher += failed;

    // ---- 3. Salarnas scheman ----
    let roomFailed = 0;
    const roomData = {};
    await pool(roomList, CONCURRENCY, async (room) => {
      let data;
      try {
        data = await render(wk, 'room', room.id);
      } catch (err) {
        roomFailed++;
        console.warn(`  ! sal ${room.name}: ${err.message}`);
        return;
      }
      const l = (data.lessonInfo || []).map((li) => {
        const t = teachersIn(li.texts);
        const rest = (li.texts || []).map((x, i) => (i === 1 && t.length ? '' : x));
        const { c, g } = classify(rest);
        return { d: li.dayOfWeekNumber, s: li.timeStart.slice(0, 5), e: li.timeEnd.slice(0, 5), c, g, t };
      });
      if (!l.length) return;
      l.sort((a, b) => a.d - b.d || a.s.localeCompare(b.s));
      roomData[room.name] = l;
    });
    if (roomFailed > roomList.length * 0.1) throw new Error(`För många misslyckade anrop (${roomFailed}/${roomList.length}) för salar ${wk.id}`);
    failures.room += roomFailed;

    const sortObj = (o) => Object.fromEntries(Object.keys(o).sort((a, b) => a.localeCompare(b, 'sv', { numeric: true })).map((k) => [k, o[k]]));
    await writeFile(join(OUT_DIR, `${wk.id}.json`),
      JSON.stringify({ week: wk.week, year: wk.year, monday: wk.monday, teachers: sortObj(teachers) }));
    await writeFile(join(OUT_DIR, `salar-${wk.id}.json`),
      JSON.stringify({ week: wk.week, year: wk.year, monday: wk.monday, rooms: sortObj(roomData) }));

    fetched.push({ wk, teachers, roomData });

    const withWork = Object.values(teachers).filter((t) => t.w.length).length;
    const lessons = Object.values(teachers).reduce((n, t) => n + t.l.length, 0);
    const bookings = Object.values(roomData).reduce((n, l) => n + l.length, 0);
    written.push({ id: wk.id, week: wk.week, year: wk.year, monday: wk.monday, teachers: Object.keys(teachers).length, withWorktime: withWork, rooms: Object.keys(roomData).length });
    console.log(`${wk.id}: ${Object.keys(teachers).length} lärare (${withWork} med arbetstid, ${lessons} lektioner), `
      + `${Object.keys(roomData).length} salar (${bookings} bokningar) – ${((Date.now() - t0) / 1000).toFixed(0)} s, ${failed + roomFailed} fel`);
  }

  // Ta bort veckor som inte längre hämtas (äldre än innevarande vecka).
  const keep = new Set(written.flatMap((w) => [`${w.id}.json`, `salar-${w.id}.json`]));
  for (const f of await readdir(OUT_DIR)) {
    if (/^(salar-)?\d{4}-W\d{2}\.json$/.test(f) && !keep.has(f)) await unlink(join(OUT_DIR, f));
  }

  const updated = new Date().toISOString();
  // Ämnen per lärare, flest lektioner först.
  const subjects = Object.fromEntries([...subjectCount.keys()].sort().map((sig) => [
    sig, [...subjectCount.get(sig)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'sv')).map(([n]) => n),
  ]));
  const roomNames = roomList.map((r) => r.name);
  // Salar som är bortvalda som förval på salsidan.
  const excludedRooms = new Set((await readFile(join(OUT_DIR, '..', 'salar-exkludera.txt'), 'utf8').catch(() => ''))
    .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));

  // ---- API-filer för Power Automate (en per skoldag) ----
  for (const sub of ['larare', 'salar']) await mkdir(join(API_DIR, sub), { recursive: true });
  const dates = [];
  for (const { wk, teachers, roomData } of fetched) {
    for (const day of buildDays({ wk, teacherData: teachers, roomData, signatures, subjects, rooms: roomNames, excludedRooms, updated })) {
      await writeFile(join(API_DIR, 'larare', `${day.date}.json`), JSON.stringify(day.teachers));
      await writeFile(join(API_DIR, 'salar', `${day.date}.json`), JSON.stringify(day.rooms));
      dates.push(day.date);
    }
  }
  const keepDates = new Set(dates.map((d) => `${d}.json`));
  for (const sub of ['larare', 'salar']) {
    for (const f of await readdir(join(API_DIR, sub))) {
      if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && !keepDates.has(f)) await unlink(join(API_DIR, sub, f));
    }
  }
  await writeFile(join(API_DIR, 'index.json'), JSON.stringify({
    skola: unit.unitId, uppdaterad: updated,
    beskrivning: 'Lärarnas och salarnas scheman per skoldag. Se docs/power-automate.md i repot.',
    larare: 'larare/{datum}.json', salar: 'salar/{datum}.json',
    tidStart: fromMinutes(SLOT_START), minuterPerTecken: SLOT_MINUTES, antalTecken: SLOT_COUNT,
    datum: dates,
  }, null, 2));
  console.log(`API: ${dates.length} dagar i site/api/v1/`);

  await writeFile(
    join(OUT_DIR, 'index.json'),
    JSON.stringify({
      school: unit.unitId, host: HOST, updated,
      staffSource, staffUrl: staffSource === 'webbplats' ? STAFF_URL : null,
      weeks: written,
      teachers: signatures,
      // Inga namn publiceras, bara hur många lärare på webbplatsen som saknar signatur.
      withoutSignature: withoutSignature.length,
      subjects,
      rooms: roomNames,
    }, null, 2),
  );
  console.log(`Klart. ${failures.teacher + failures.room} misslyckade anrop totalt.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
