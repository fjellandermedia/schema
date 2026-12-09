// Översätter kurskoder i schemat (t.ex. MATE1A00X, ENGENG07, SVBSVE51) till ämnesnamn
// med hjälp av Skolverkets öppna API för ämnes- och kursplaner.

const API = 'https://api.skolverket.se/syllabus/v1/subjects';
// Gymnasieskola, anpassad gymnasieskola och vuxenutbildning, både gällande och äldre planer
// (skolan har elever som läser enligt både Gy11 och Gy25).
const SCHOOL_TYPES = ['GY', 'GYAN', 'VUXGY'];
const TIMESPANS = ['LATEST', 'EXPIRED'];

// Ämnen på grundskolenivå (t.ex. introduktionsprogram) har korta koder som inte finns i
// gymnasiets planer.
const SHORT = {
  BI: 'Biologi', BL: 'Bild', EN: 'Engelska', FY: 'Fysik', GE: 'Geografi', HI: 'Historia',
  KE: 'Kemi', MA: 'Matematik', MU: 'Musik', RE: 'Religionskunskap', SH: 'Samhällskunskap',
  SV: 'Svenska', SVA: 'Svenska som andraspråk', TK: 'Teknik',
};

// Språk för moderna språk (Gy25 lägger språkkoden sist, t.ex. MODO1000XDEU).
const LANGUAGES = { DEU: 'Tyska', FRA: 'Franska', SPA: 'Spanska', ITA: 'Italienska', CHI: 'Kinesiska', ZHO: 'Kinesiska', JPN: 'Japanska', RUS: 'Ryska' };

export async function loadSubjectLookup() {
  const courses = new Map(); // kurskod -> ämnesnamn
  const subjects = new Map(); // ämneskod -> ämnesnamn
  for (const type of SCHOOL_TYPES) {
    for (const span of TIMESPANS) {
      const res = await fetch(`${API}?schooltype=${type}&timespan=${span}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 404) continue; // tomt svar
      if (!res.ok) throw new Error(`Skolverket svarade ${res.status} för ${type}/${span}`);
      for (const s of (await res.json()).subjects || []) {
        if (!subjects.has(s.code)) subjects.set(s.code, s.name);
        for (const c of s.courses || []) if (!courses.has(c.code)) courses.set(c.code, s.name);
      }
    }
  }

  return (code) => {
    code = (code || '').trim();
    if (!code) return null;
    if (SHORT[code]) return SHORT[code];
    let name = courses.get(code);
    if (!name) {
      // Lokala varianter av Gy25-kurser (t.ex. ENGENG07C, MODE1000XARA): matcha på
      // ämneskoden, som i Gy25 är fyra tecken. Kortare koder ger för många felträffar.
      const prefix = code.slice(0, 4);
      if (/^[A-ZÅÄÖ]{4}$/.test(prefix) && subjects.has(prefix)) name = subjects.get(prefix);
    }
    if (!name) return null;
    if (/^Moderna språk/.test(name)) {
      const lang = LANGUAGES[code.slice(-3)];
      if (lang) return lang;
    }
    return name;
  };
}
