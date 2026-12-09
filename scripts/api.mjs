// Bygger API-filer för Power Automate och PowerApps: en fil per skoldag för lärare och en
// för salar, där logiken redan är uträknad. Se docs/power-automate.md.
//
// Varje lärare och sal har en sträng "tider" med ett tecken per fem minuter från 06:00
// till 20:00 (168 tecken). Ett flöde kan då svara på "vem är ledig 10:00–11:00?" genom att
// titta på en bit av strängen, utan att behöva räkna med lektioner och arbetstider.

export const SLOT_START = 6 * 60; // 06:00
export const SLOT_MINUTES = 5;
export const SLOT_COUNT = (20 * 60 - SLOT_START) / SLOT_MINUTES; // till 20:00

// Samma förval som webbsidan.
const WORK_FROM = 8 * 60, WORK_TO = 16 * 60 + 30;

export const TEACHER_LEGEND = {
  A: 'Ledig och i tjänst enligt arbetstiden i Skola24',
  U: 'Ledig och troligen i tjänst (arbetstid saknas i Skola24; uppskattat utifrån lektionerna och arbetstiden 08:00–16:30)',
  L: 'Lektion, möte, APL eller annat bokat',
  '-': 'Inte i tjänst, eller okänt',
};
export const ROOM_LEGEND = { F: 'Ledig', B: 'Bokad' };

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const slotStart = (i) => SLOT_START + i * SLOT_MINUTES;

// Sammanhängande ledig tid, t.ex. [{ fran: '09:55', till: '11:15', typ: 'A' }].
function freeRuns(tider, freeChars) {
  const runs = [];
  for (let i = 0; i < tider.length;) {
    if (!freeChars.includes(tider[i])) { i++; continue; }
    let j = i;
    while (j < tider.length && tider[j] === tider[i]) j++;
    runs.push({ fran: fromMin(slotStart(i)), till: fromMin(slotStart(j)), typ: tider[i] });
    i = j;
  }
  return runs;
}

// Ett tecken per femminutersintervall. Ett intervall räknas som upptaget om något
// överlappar det, men som arbetstid bara om arbetstiden täcker hela intervallet.
function teacherSlots(lessons, work, hasWorktime) {
  const slots = new Array(SLOT_COUNT).fill('-');
  const busy = lessons.map((l) => [toMin(l.s), toMin(l.e)]);
  let free = 'A', ranges = work.map(([, s, e]) => [toMin(s), toMin(e)]);
  if (!hasWorktime) {
    // Uppskattning som på webbsidan: dagar med lektioner, standardarbetstiden utökad
    // till första lektionens start och sista lektionens slut.
    free = 'U';
    ranges = busy.length
      ? [[Math.min(WORK_FROM, ...busy.map((b) => b[0])), Math.max(WORK_TO, ...busy.map((b) => b[1]))]]
      : [];
  }
  for (let i = 0; i < SLOT_COUNT; i++) {
    const a = slotStart(i), b = a + SLOT_MINUTES;
    if (busy.some(([s, e]) => s < b && e > a)) slots[i] = 'L';
    else if (ranges.some(([s, e]) => s <= a && e >= b)) slots[i] = free;
  }
  return slots.join('');
}

function roomSlots(bookings) {
  const slots = new Array(SLOT_COUNT).fill('F');
  for (const bk of bookings) {
    const s = toMin(bk.s), e = toMin(bk.e);
    for (let i = 0; i < SLOT_COUNT; i++) {
      const a = slotStart(i);
      if (s < a + SLOT_MINUTES && e > a) slots[i] = 'B';
    }
  }
  return slots.join('');
}

const DAYS = ['måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag'];

function addDays(isoDate, n) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Gemensamma fält i början av varje dagfil.
function header(date, wk, day, updated, legend) {
  return {
    datum: date, vecka: wk.week, ar: wk.year, veckodag: DAYS[day - 1], uppdaterad: updated,
    tidStart: fromMin(SLOT_START), minuterPerTecken: SLOT_MINUTES, antalTecken: SLOT_COUNT,
    teckenforklaring: legend,
  };
}

// Returnerar [{ date, teachers, rooms }] för måndag–fredag i veckan.
export function buildDays({ wk, teacherData, roomData, signatures, names, subjects, rooms, excludedRooms, updated }) {
  const out = [];
  for (let day = 1; day <= 5; day++) {
    const date = addDays(wk.monday, day - 1);
    const larare = signatures.map((sig) => {
      const t = teacherData[sig] || { w: [], l: [] };
      // APL räknas som upptagen tid, som förvalt på webbsidan.
      const lessons = t.l.filter((l) => l.d === day);
      const work = t.w.filter((w) => w[0] === day);
      const tider = teacherSlots(lessons, work, t.w.length > 0);
      return {
        signatur: sig,
        namn: names[sig] || '',
        amnen: (subjects[sig] || []).join(', '),
        arbetstidISkola24: t.w.length > 0,
        arbetstid: work.map(([, s, e]) => ({ fran: s, till: e })),
        tider,
        ledigt: freeRuns(tider, 'AU'),
        lektioner: lessons.map((l) => ({ fran: l.s, till: l.e, kurs: l.c, grupp: l.g, sal: l.r })),
      };
    });
    const salar = rooms.map((name) => {
      const bookings = (roomData[name] || []).filter((b) => b.d === day);
      const tider = roomSlots(bookings);
      return {
        sal: name,
        // Står i site/salar-exkludera.txt, alltså bortvald som förval på salsidan.
        exkluderad: excludedRooms.has(name),
        tider,
        ledigt: freeRuns(tider, 'F').map(({ fran, till }) => ({ fran, till })),
        bokningar: bookings.map((b) => ({ fran: b.s, till: b.e, kurs: b.c, larare: b.t.join(', '), grupp: b.g })),
      };
    });
    out.push({
      date,
      teachers: { ...header(date, wk, day, updated, TEACHER_LEGEND), larare },
      rooms: { ...header(date, wk, day, updated, ROOM_LEGEND), salar },
    });
  }
  return out;
}
