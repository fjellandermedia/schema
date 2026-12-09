#!/usr/bin/env node
// Hämtar schemat för en skola i Skola24 och sparar alla lektioner per vecka som JSON
// i site/data/. Lärarnas egna scheman är inte publika för Finnvedens gymnasium, så
// lärarnas lektioner byggs ihop från klass-, sal- och kursscheman (där lärarnas
// signaturer står med på varje lektion).
//
// Användning:  node scripts/fetch.mjs [antal veckor framåt]
// Miljövariabler (valfria): SKOLA24_HOST, SKOLA24_UNIT, WEEKS_AHEAD, CONCURRENCY

import { mkdir, writeFile, readdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = process.env.SKOLA24_HOST || 'varnamo.skola24.se';
const UNIT_NAME = process.env.SKOLA24_UNIT || 'Finnvedens gymnasium';
const WEEKS_AHEAD = Number(process.argv[2] ?? process.env.WEEKS_AHEAD ?? 4);
const CONCURRENCY = Number(process.env.CONCURRENCY || 6);
const API = 'https://web.skola24.se/api';
// Publik nyckel som Skola24:s egen webbklient skickar med i varje anrop.
const X_SCOPE = '8a22163c-8662-4535-9050-bc5e1923df48';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data');

// Selektionstyper i Skola24:s render-API.
const TYPE = { class: 0, course: 1, room: 3 };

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
  const targets = [
    ...sel.classes.map((c) => ({ type: 'class', id: c.groupGuid, name: c.groupName })),
    ...sel.rooms.map((r) => ({ type: 'room', id: r.eid, name: r.name })),
    ...sel.courses.map((c) => ({ type: 'course', id: c.eid, name: c.id })),
  ];

  const renderKey = (await post('/get/timetable/render/key', '')).key;

  const now = new Date();
  const weeks = [];
  for (let i = 0; i <= WEEKS_AHEAD; i++) {
    weeks.push(isoWeek(new Date(now.getTime() + i * 7 * 86400000)));
  }

  await mkdir(OUT_DIR, { recursive: true });
  const written = [];
  const allTeachers = new Set();

  for (const wk of weeks) {
    const monday = mondayOf(wk.year, wk.week);
    const schoolYear = years.find((y) => y.from.slice(0, 10) <= monday && monday <= y.to.slice(0, 10)) || years[0];
    const t0 = Date.now();
    let failed = 0;

    const rendered = await pool(targets, CONCURRENCY, async (t) => {
      try {
        const data = await post('/render/timetable', {
          renderKey, host: HOST, unitGuid: unit.unitGuid, schoolYear: schoolYear.guid,
          startDate: null, endDate: null, scheduleDay: 0, blackAndWhite: false,
          width: 1200, height: 800, selectionType: TYPE[t.type], selection: t.id,
          showHeader: false, periodText: '', week: wk.week, year: wk.year,
          privateFreeTextMode: false, privateSelectionMode: null, customerKey: '',
        });
        return { t, lessons: data.lessonInfo || [] };
      } catch (err) {
        failed++;
        console.warn(`  ! ${t.type} ${t.name}: ${err.message}`);
        return { t, lessons: [] };
      }
    });
    if (failed > targets.length * 0.1) {
      throw new Error(`För många misslyckade anrop (${failed}/${targets.length}) för vecka ${weekId(wk)}`);
    }

    // Samma lektion (guidId) syns i flera scheman; slå ihop dem.
    const byGuid = new Map();
    for (const { t, lessons } of rendered) {
      for (const l of lessons) {
        let e = byGuid.get(l.guidId);
        if (!e) {
          e = { day: l.dayOfWeekNumber, start: l.timeStart.slice(0, 5), end: l.timeEnd.slice(0, 5), texts: [], seenIn: new Set() };
          byGuid.set(l.guidId, e);
        }
        e.seenIn.add(t.type);
        e.texts.push({ type: t.type, texts: l.texts.map((s) => (s || '').trim()) });
      }
    }

    // Pass 1: lärarsignaturer står på plats 1 i alla tre schematyperna. Samla de
    // som ser ut som signaturer och inte är en sal, klass, kurs eller grupp.
    const SIG = /^[A-ZÅÄÖ][A-Za-zÅÄÖåäöéü]{1,3}$/;
    const isOther = (tok) => rooms.has(tok) || classes.has(tok) || courses.has(tok) || tok.includes('/');
    const teachers = new Set();
    for (const e of byGuid.values()) {
      for (const { texts } of e.texts) {
        for (const tok of (texts[1] || '').split(/[,\s]+/)) {
          if (tok && SIG.test(tok) && !isOther(tok)) teachers.add(tok);
        }
      }
    }

    // Pass 2: plocka ut lärare, sal, grupp och kurs ur alla texter på lektionen.
    const lessons = [];
    for (const e of byGuid.values()) {
      const t = new Set(), r = new Set(), g = new Set(), c = new Set(), other = new Set();
      for (const { texts } of e.texts) {
        for (const text of texts) {
          if (!text) continue;
          const toks = text.split(/[,\s]+/).filter(Boolean);
          if (toks.every((x) => rooms.has(x))) { toks.forEach((x) => r.add(x)); continue; }
          if (toks.every((x) => classes.has(x))) { toks.forEach((x) => g.add(x)); continue; }
          if (text.includes('/')) { g.add(text); continue; }
          if (courses.has(text)) { c.add(text); continue; }
          const found = toks.filter((x) => teachers.has(x));
          found.forEach((x) => t.add(x));
          if (found.length === 0) other.add(text);
        }
      }
      if (t.size === 0) continue; // lektioner utan lärare är ointressanta här
      lessons.push({
        d: e.day, s: e.start, e: e.end,
        t: [...t].sort(),
        c: [...c, ...other].join(', '),
        g: [...g].join(', '),
        r: [...r].join(', '),
      });
    }
    teachers.forEach((t) => allTeachers.add(t));
    lessons.sort((a, b) => a.d - b.d || a.s.localeCompare(b.s) || a.c.localeCompare(b.c));

    const id = weekId(wk);
    await writeFile(
      join(OUT_DIR, `${id}.json`),
      JSON.stringify({ week: wk.week, year: wk.year, monday, teachers: [...teachers].sort(), lessons }),
    );
    written.push({ id, week: wk.week, year: wk.year, monday, lessons: lessons.length, teachers: teachers.size });
    console.log(`${id}: ${lessons.length} lektioner, ${teachers.size} lärare (${((Date.now() - t0) / 1000).toFixed(0)} s, ${failed} fel)`);
  }

  // Ta bort veckor som inte längre hämtas (äldre än innevarande vecka).
  const keep = new Set(written.map((w) => `${w.id}.json`));
  for (const f of await readdir(OUT_DIR)) {
    if (/^\d{4}-W\d{2}\.json$/.test(f) && !keep.has(f)) await unlink(join(OUT_DIR, f));
  }

  await writeFile(
    join(OUT_DIR, 'index.json'),
    JSON.stringify({
      school: unit.unitId, host: HOST, updated: new Date().toISOString(),
      weeks: written, teachers: [...allTeachers].sort(),
    }, null, 2),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
