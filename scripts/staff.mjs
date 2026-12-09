// Läser lärarlistan (signatur och namn) från skolans webbplats.

export const STAFF_URL = process.env.STAFF_URL
  || 'https://www.figy.se/finnvedensgymnasium/kontaktaoss/larare.4.1ed72c1016edb76bccd5f82.html';

const decode = (s) => s
  .replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/\s+/g, ' ')
  .trim();

// "Petersson, Magnus, Bygg" -> "Magnus Petersson (Bygg)"
function displayName(raw) {
  const [last, first, ...rest] = raw.split(',').map((x) => x.trim()).filter(Boolean);
  if (!first) return last || raw;
  return `${first} ${last}${rest.length ? ` (${rest.join(', ')})` : ''}`;
}

// Returnerar { teachers: [{ sig, name }], withoutSignature: [namn] }.
export async function loadStaff() {
  const res = await fetch(STAFF_URL, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Webbplatsen svarade ${res.status}`);
  const html = await res.text();
  const table = html.match(/<table[^>]*larare-tabell[\s\S]*?<\/table>/i);
  if (!table) throw new Error('Hittar inte lärartabellen på webbplatsen');

  const teachers = [], withoutSignature = [];
  const seen = new Set();
  for (const row of table[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => decode(m[1]));
    if (cells.length < 2 || !cells[1]) continue;
    const sig = cells[0], name = displayName(cells[1]);
    if (!sig) {
      withoutSignature.push(name);
    } else if (!seen.has(sig.toLowerCase())) {
      seen.add(sig.toLowerCase());
      teachers.push({ sig, name });
    }
  }
  return { teachers, withoutSignature };
}
