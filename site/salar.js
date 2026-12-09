'use strict';
// Salsidan: vilka salar är lediga en viss tid?

const STORE = 'lediga-salar-v1';
let index = null;
let defaults = new Set(); // salar som är exkluderade för alla (salar-exkludera.txt)
let mine = { add: [], remove: [] }; // egna ändringar: lägg till / ta bort från förvalet

function excluded() {
  const set = new Set([...defaults].filter((r) => !mine.remove.includes(r)));
  mine.add.forEach((r) => set.add(r));
  return set;
}

function saveMine() {
  localStorage.setItem(STORE, JSON.stringify(mine));
}

async function loadDefaults() {
  try {
    const res = await fetch('salar-exkludera.txt', { cache: 'no-cache' });
    if (!res.ok) return;
    defaults = new Set((await res.text()).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
  } catch { /* ingen förvalslista */ }
}

function renderRoomGrid() {
  const ex = excluded();
  $('roomGrid').innerHTML = index.rooms.map((r) => `
    <label class="check${defaults.has(r) ? ' default' : ''}">
      <input type="checkbox" data-room="${esc(r)}" ${ex.has(r) ? 'checked' : ''}> ${esc(r)}
    </label>`).join('');
  const changes = mine.add.length + mine.remove.length;
  $('roomSummary').textContent = `${ex.size} av ${index.rooms.length} salar visas inte`
    + (changes ? ` · ${changes} egna ändringar` : '');
}

function onRoomToggle(e) {
  const room = e.target.dataset.room;
  if (!room) return;
  const exclude = e.target.checked;
  mine.add = mine.add.filter((r) => r !== room);
  mine.remove = mine.remove.filter((r) => r !== room);
  if (exclude && !defaults.has(room)) mine.add.push(room);
  if (!exclude && defaults.has(room)) mine.remove.push(room);
  saveMine();
  renderRoomGrid();
  render();
}

// ---------- Rendering ----------

const GROUPS = [
  { key: 'free', title: 'Lediga', open: true, tone: 'good' },
  { key: 'busy', title: 'Bokade', open: false, tone: 'busy' },
];

const bookingText = (b) => [b.c, b.t.join(', '), b.g].filter(Boolean).join(' · ');

function detailText(e, kind) {
  const fmt = (b) => `${b.s}–${b.e} ${esc(bookingText(b))}`;
  if (kind === 'busy') return [...new Set(e.now.map(fmt))].join(' · ');
  if (!e.bookings.length) return '<strong>Ledig hela dagen</strong>';
  const freeText = e.before && e.after ? `Ledig <strong>${e.before.e}–${e.after.s}</strong>`
    : e.before ? `Ledig <strong>från ${e.before.e}</strong>`
    : `Ledig <strong>till ${e.after.s}</strong>`;
  return [
    freeText,
    e.before ? `före: ${fmt(e.before)}` : 'ingen bokning innan',
    e.after ? `efter: ${fmt(e.after)}` : 'ingen bokning efter',
  ].join(' · ');
}

async function render() {
  const q = readQuery(index);
  if (!q) return;
  let week;
  try {
    week = await loadJson(`data/salar-${q.wk.id}.json`);
  } catch (e) {
    return showNotice(e.message);
  }
  if (!q.same()) return; // användaren hann ändra något medan veckan laddades

  const ex = excluded();
  const filter = $('filter').value.trim().toLowerCase();
  const groups = { free: [], busy: [] };
  const times = [];
  for (const room of index.rooms) {
    const bookings = (week.rooms[room] || []).filter((b) => b.d === q.wk.dow)
      .map((b) => ({ ...b, sm: toMin(b.s), em: toMin(b.e) }));
    bookings.forEach((b) => times.push([b.sm, b.em]));
    if (ex.has(room) || (filter && !room.toLowerCase().includes(filter))) continue;
    const e = { room, bookings };
    e.now = bookings.filter((b) => b.sm < q.qTo && b.em > q.qFrom);
    if (e.now.length) {
      groups.busy.push(e);
    } else {
      e.before = bookings.filter((b) => b.em <= q.qFrom).reduce((a, b) => (!a || b.em > a.em ? b : a), null);
      e.after = bookings.filter((b) => b.sm >= q.qTo).reduce((a, b) => (!a || b.sm < a.sm ? b : a), null);
      groups.free.push(e);
    }
  }
  if (!times.length) {
    showNotice(`Inga bokningar alls i salarna ${DAYS[q.wk.dow]} ${q.date} – lov eller studiedag?`);
  }
  const range = dayRange(times, [[q.qFrom, q.qTo]]);
  const scale = scaleHtml(range);

  let html = `<h2 class="summary">${capitalize(DAYS[q.wk.dow])} ${q.date}, ${q.from}–${q.to} · vecka ${q.wk.week}</h2>`;
  for (const g of GROUPS) {
    const list = groups[g.key];
    html += groupHtml(g, list, scale, (e) => `
      <li>
        <div class="who"><span class="sig">${esc(e.room)}</span></div>
        ${timelineHtml(e.bookings.map((b) => ({ sm: b.sm, em: b.em, cls: 'tl-l', tip: `${b.s}–${b.e} ${bookingText(b)}` })), q.qFrom, q.qTo, range)}
        <div class="detail small">${detailText(e, g.key)}</div>
      </li>`);
  }
  $('results').innerHTML = html;
}

// ---------- Start ----------

(async () => {
  const saved = loadStore(STORE);
  mine = { add: saved.add || [], remove: saved.remove || [] };
  const [idx] = await Promise.all([startPage(render), loadDefaults()]);
  index = idx;
  if (!index) return;
  renderRoomGrid();
  $('roomGrid').addEventListener('change', onRoomToggle);
  $('resetRooms').addEventListener('click', () => {
    mine = { add: [], remove: [] };
    saveMine();
    renderRoomGrid();
    render();
  });
  render();
})();
