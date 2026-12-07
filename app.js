'use strict';
/* FitTrack: food, exercise, weight and water tracker. Plain JavaScript, no build step.
   Data lives in IndexedDB on this device (see db.js). */

// ---------- Small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const r0 = x => Math.round(x || 0);
const r1 = x => Math.round((x || 0) * 10) / 10;
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; };
const fmt = x => r0(x).toLocaleString();

const NKEYS = ['cal', 'p', 'c', 'f', 'fib', 'na'];
const NLABEL = { cal: 'Calories', p: 'Protein', c: 'Carbs', f: 'Fat', fib: 'Fiber', na: 'Sodium' };
const NUNIT = { cal: '', p: 'g', c: 'g', f: 'g', fib: 'g', na: 'mg' };
const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const EX_TYPES = [
  { k: 'Hike', i: '🥾', met: 6.0 }, { k: 'Walk', i: '🚶', met: 3.5 }, { k: 'Run', i: '🏃', met: 9.8 },
  { k: 'Bike', i: '🚴', met: 7.5 }, { k: 'Strength', i: '🏋️', met: 5.0 }, { k: 'Swim', i: '🏊', met: 7.0 },
  { k: 'Sports', i: '⛹️', met: 7.0 }, { k: 'Other', i: '⏱️', met: 5.0 },
];
const ELEV_TYPES = new Set(['Hike', 'Walk', 'Run', 'Bike']);
const exIcon = k => (EX_TYPES.find(t => t.k === k) || EX_TYPES[7]).i;

const DEFAULT_PROFILES = [
  { id: 'p1', name: 'Me', color: '#0d9488', goals: { calMin: 2000, calMax: 2300, protein: 180, carbsMax: 100, waterOz: 96 } },
  { id: 'p2', name: 'Son', color: '#6366f1', goals: { calMin: 2200, calMax: 2800, protein: 120, carbsMax: 300, waterOz: 80 } },
];
const DEFAULT_SETTINGS = { usdaKey: '', bumpPct: 50 };

// ---------- Dates ----------
const z2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`;
const todayStr = () => ymd(new Date());
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return ymd(d); };
const dayNum = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
function prettyDate(s) {
  const t = todayStr();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  return parseDay(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
const shortDate = s => parseDay(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const timeStr = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function guessMeal() { const h = new Date().getHours(); return h < 10 ? 'Breakfast' : h < 15 ? 'Lunch' : h < 21 ? 'Dinner' : 'Snack'; }

// ---------- Nutrition math ----------
const calc = (per100, g) => Object.fromEntries(NKEYS.map(k => [k, (per100?.[k] || 0) * g / 100]));
const zeroN = () => Object.fromEntries(NKEYS.map(k => [k, 0]));
function sumN(list) { const o = zeroN(); for (const e of list) for (const k of NKEYS) o[k] += e.n?.[k] || 0; return o; }
const gramsOf = (food, unit, qty) => unit === 'serving' && food.servingG ? qty * food.servingG : qty;
function amountText(e) {
  if (e.unit === 'serving') return `${r1(e.qty)} × ${e.servingLabel || 'serving'}`;
  return `${r0(e.grams)} g`;
}

// ---------- App state ----------
const state = {
  profiles: [], pid: null, date: todayStr(), view: 'today', settings: { ...DEFAULT_SETTINGS },
  foodTab: 'tiles', q: '', weightRange: 90,
};
const prof = () => state.profiles.find(p => p.id === state.pid) || state.profiles[0];
const tmpFoods = new Map(); // foods shown on screen, looked up by data-key
let objectUrls = [];
let renderTok = 0;

// ---------- Init ----------
async function init() {
  state.profiles = await DB.all('profiles');
  if (!state.profiles.length) {
    for (const p of DEFAULT_PROFILES) await DB.put('profiles', p);
    state.profiles = await DB.all('profiles');
  }
  state.settings = { ...DEFAULT_SETTINGS, ...((await DB.get('kv', 'settings')) || {}) };
  state.pid = (await DB.get('kv', 'activeProfile')) || state.profiles[0].id;
  if (!state.profiles.some(p => p.id === state.pid)) state.pid = state.profiles[0].id;
  bindGlobal();
  render();
  try { navigator.storage?.persist?.(); } catch {}
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  // When the app comes back from the background on a new day, jump to today.
  let lastDay = todayStr();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && todayStr() !== lastDay) { if (state.date === lastDay) state.date = todayStr(); lastDay = todayStr(); render(); }
  });
}

// ---------- Rendering ----------
const VIEWS = { today: viewToday, food: viewFood, exercise: viewExercise, weight: viewWeight, more: viewMore, recap: viewRecap, family: viewFamily };
const NAV_OF = { recap: 'more', family: 'more' };

async function render() {
  const tok = ++renderTok;
  renderHeader();
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === (NAV_OF[state.view] || state.view)));
  $('#fab').hidden = ['more', 'family'].includes(state.view);
  const old = objectUrls; objectUrls = [];
  const html = await VIEWS[state.view]();
  if (tok !== renderTok) return;
  $('#main').innerHTML = html;
  setTimeout(() => old.forEach(u => URL.revokeObjectURL(u)), 1000);
  afterRender[state.view]?.();
}
const afterRender = {};

function renderHeader() {
  $('#profiles').innerHTML = state.profiles.map(p =>
    `<button data-act="profile" data-id="${p.id}" class="${p.id === state.pid ? 'on' : ''}" style="--pc:${esc(p.color)}">${esc(p.name)}</button>`).join('');
  const showDate = ['today', 'food', 'exercise', 'recap'].includes(state.view);
  const db = $('#datebar');
  db.classList.toggle('hide', !showDate);
  if (!showDate) return;
  const label = state.view === 'recap'
    ? `Week of ${shortDate(addDays(state.date, -6))} – ${shortDate(state.date)}`
    : prettyDate(state.date);
  const isToday = state.date >= todayStr();
  db.innerHTML = `<button data-act="day" data-d="-1" aria-label="Previous">‹</button>
    <button class="label" data-act="today">${label}</button>
    <button data-act="day" data-d="1" aria-label="Next" ${isToday ? 'style="opacity:.25" disabled' : ''}>›</button>`;
}

function bar(val, max, cls = '', markPct) {
  const pct = Math.max(0, Math.min(100, max ? (val / max) * 100 : 0));
  return `<div class="bar ${cls}"><i style="width:${pct}%"></i>${markPct != null ? `<b style="left:${Math.min(100, markPct)}%"></b>` : ''}</div>`;
}

// ---------- Day summaries ----------
async function daySummary(pid, date) {
  const [foods, ex, water] = await Promise.all([DB.byDay('foodLog', pid, date), DB.byDay('exercise', pid, date), DB.byDay('water', pid, date)]);
  const t = sumN(foods);
  const burned = ex.reduce((a, e) => a + (e.calories || 0), 0);
  const minutes = ex.reduce((a, e) => a + (e.minutes || 0), 0);
  const oz = water.reduce((a, w) => a + (w.oz || 0), 0);
  const bump = Math.round((burned * (state.settings.bumpPct ?? 50) / 100) / 10) * 10;
  return { foods, ex, water, t, burned, minutes, oz, bump };
}
function goalsFor(p, bump) {
  const g = p.goals;
  return { ...g, calMin: g.calMin + bump, calMax: g.calMax + bump };
}

// Protein history: date -> grams, for streaks
async function proteinByDay(pid) {
  const all = await DB.byProfile('foodLog', pid);
  const m = new Map();
  for (const e of all) m.set(e.date, (m.get(e.date) || 0) + (e.n?.p || 0));
  return m;
}
function streaks(byDay, goal) {
  const hit = d => (byDay.get(d) || 0) >= goal;
  const t = todayStr();
  let d = hit(t) ? t : addDays(t, -1); // today still in progress: don't break the streak yet
  let current = 0;
  while (hit(d)) { current++; d = addDays(d, -1); }
  const dates = [...byDay.keys()].filter(hit).sort();
  let best = 0, run = 0, prev = null;
  for (const x of dates) { run = prev && dayNum(x) - dayNum(prev) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = x; }
  return { current, best };
}
async function loggingStreak(pid) {
  const all = await DB.byProfile('foodLog', pid);
  const days = new Set(all.map(e => e.date));
  const t = todayStr();
  let d = days.has(t) ? t : addDays(t, -1), n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

// ---------- Coach line ----------
const PROTEIN_IDEAS = [
  { g: 12, t: 'a couple of eggs' }, { g: 18, t: 'a cup of Greek yogurt' }, { g: 25, t: 'a protein shake' },
  { g: 32, t: 'a can of chicken' }, { g: 45, t: 'a 6 oz chicken breast' }, { g: 60, t: 'a big steak' },
];
function coachLine(p, s, g, proteinStreak) {
  const isToday = state.date === todayStr();
  const h = new Date().getHours();
  const { t } = s;
  const protLeft = r0(g.protein - t.p);
  const calRoom = r0(g.calMax - t.cal);
  const hike = s.ex.find(e => e.type === 'Hike');
  const water = isToday && h >= 14 && s.oz < (p.goals.waterOz || 0) / 2 ? ' Grab some water too 💧' : '';
  if (!s.foods.length) {
    if (!isToday) return ['📅', 'Nothing logged this day.'];
    if (s.bump) return ['🔥', `${hike ? 'Hike' : 'Workout'} done, nice! You've earned ${s.bump} extra calories today.`];
    return h < 11 ? ['☀️', `Good morning, ${p.name}! A protein-packed breakfast makes ${g.protein} g easy.`]
                  : ['👋', 'Nothing logged yet today. Tap + to add your first meal.'];
  }
  if (t.cal > g.calMax) return ['🌙', `${fmt(t.cal - g.calMax)} cal over today's range. No stress, tomorrow's a fresh start.${water}`];
  if (t.c > g.carbsMax) return ['🥩', `Carbs are ${r0(t.c - g.carbsMax)} g past your limit. Meat, eggs and veggies for the rest of the day.${water}`];
  if (protLeft <= 0) {
    const streak = proteinStreak >= 2 ? ` That's ${proteinStreak} days in a row!` : '';
    if (t.cal >= g.calMin) return ['🏆', `Protein goal hit and calories in range. Great day!${streak}`];
    return ['💪', `Protein goal crushed!${streak} ${fmt(g.calMax - t.cal)} calories left to play with.`];
  }
  if (s.bump && calRoom > 0) return ['🥾', `${hike ? 'Hike' : 'Workout'} day! You've got ${fmt(calRoom)} calories to play with and ${protLeft} g protein to go.`];
  const idea = PROTEIN_IDEAS.find(i => i.g >= protLeft);
  if (idea) return ['🍗', `${protLeft} g protein left, ${idea.t} gets you there.${water}`];
  if (t.c > g.carbsMax * 0.85) return ['🥗', `${protLeft} g protein to go and carbs are close to the limit. Lean meat is your friend.${water}`];
  return ['🍗', `${protLeft} g protein to go. ${isToday && h >= 16 ? 'A double portion of lean meat at dinner helps.' : 'Spread it over your next meals.'}${water}`];
}

// ---------- TODAY ----------
async function viewToday() {
  const p = prof();
  const s = await daySummary(p.id, state.date);
  const g = goalsFor(p, s.bump);
  const pByDay = await proteinByDay(p.id);
  const ps = streaks(pByDay, p.goals.protein);
  const [ci, ct] = coachLine(p, s, g, ps.current);
  const { t } = s;
  const calCls = t.cal > g.calMax ? 'over' : t.cal >= g.calMin ? 'good' : '';
  const calNote = t.cal > g.calMax ? `${fmt(t.cal - g.calMax)} over` : t.cal >= g.calMin ? 'In range ✓' : `${fmt(g.calMin - t.cal)} to go`;
  const tiles = await topFoods(p.id, 8);

  let meals = '';
  for (const m of MEALS) {
    const list = s.foods.filter(e => e.meal === m).sort((a, b) => a.ts - b.ts);
    if (!list.length) continue;
    const tot = sumN(list);
    const rows = [];
    for (const e of list) {
      let img = '';
      if (e.photoId) { const ph = await DB.get('photos', e.photoId); if (ph?.blob) { const u = URL.createObjectURL(ph.blob); objectUrls.push(u); img = `<img class="thumb" src="${u}" alt="">`; } }
      rows.push(`<div class="row" data-act="editEntry" data-id="${e.id}">${img}
        <div class="row-main"><div class="row-title">${esc(e.name)}</div><div class="row-sub">${esc(amountText(e))} · ${r0(e.n.p)}p ${r0(e.n.c)}c ${r0(e.n.f)}f</div></div>
        <div class="row-val">${fmt(e.n.cal)}</div></div>`);
    }
    meals += `<div class="list"><div class="list-head"><span>${m}</span><span>${fmt(tot.cal)} cal · ${r0(tot.p)} g protein</span></div>${rows.join('')}</div>`;
  }

  const exRows = s.ex.map(e => `<div class="row" data-act="editExercise" data-id="${e.id}"><span style="font-size:24px">${exIcon(e.type)}</span>
    <div class="row-main"><div class="row-title">${esc(e.type)} · ${r0(e.minutes)} min</div><div class="row-sub">${exSub(e)}</div></div>
    <div class="row-val">${fmt(e.calories)} cal</div></div>`).join('');

  const waterGoal = p.goals.waterOz || 0;
  return `
  <div class="coach"><span>${ci}</span><span>${esc(ct)}</span></div>
  <div class="card">
    <div class="row-flex"><div class="grow"><div class="big">${fmt(t.cal)}</div>
      <div class="muted small">of ${fmt(g.calMin)}–${fmt(g.calMax)} cal${s.bump ? `<span class="bump">+${s.bump} workout</span>` : ''}</div></div>
      <div style="text-align:right;font-weight:700">${calNote}${s.burned ? `<div class="muted small">🔥 ${fmt(s.burned)} burned</div>` : ''}</div></div>
    <div class="spacer"></div>${bar(t.cal, g.calMax, calCls, (g.calMin / g.calMax) * 100)}
    <div class="goal-line"><span>Protein</span><span class="muted">${r0(t.p)} / ${g.protein} g</span></div>
    ${bar(t.p, g.protein, t.p >= g.protein ? 'good' : '')}
    <div class="goal-line"><span>Carbs <span class="muted small">(limit)</span></span><span class="muted">${r0(t.c)} / ${g.carbsMax} g</span></div>
    ${bar(t.c, g.carbsMax, t.c > g.carbsMax ? 'over' : t.c > g.carbsMax * .85 ? 'warn' : '')}
    <div class="minis"><div class="mini"><b>${r0(t.f)} g</b><span>Fat</span></div><div class="mini"><b>${r0(t.fib)} g</b><span>Fiber</span></div><div class="mini"><b>${fmt(t.na)}</b><span>Sodium mg</span></div></div>
  </div>

  ${tiles.length ? `<h2>Quick add</h2><div class="hscroll">${tiles.map(tileHtml).join('')}</div>` : ''}

  <div class="card">
    <div class="row-flex"><div class="grow"><b>💧 Water</b></div><div class="muted">${r0(s.oz)} / ${waterGoal} oz</div></div>
    <div class="spacer"></div>${bar(s.oz, waterGoal, s.oz >= waterGoal ? 'good' : '')}
    <div class="water-btns"><button class="btn" data-act="water" data-oz="8">+8 oz</button><button class="btn" data-act="water" data-oz="16">+16 oz</button>
      <button class="btn" data-act="water" data-oz="24">+24 oz</button><button class="btn" data-act="waterUndo" aria-label="Undo">↶</button></div>
  </div>

  ${s.ex.length ? `<h2>Exercise</h2><div class="list">${exRows}</div>` : ''}
  <h2>Meals</h2>
  ${meals || `<div class="card empty">No food logged ${state.date === todayStr() ? 'yet today' : 'this day'}.<div class="spacer"></div><button class="btn primary" data-act="go" data-view="food">Add food</button></div>`}
  <div class="btn-row"><button class="btn" data-act="go" data-view="recap">📊 Weekly recap</button><button class="btn" data-act="go" data-view="family">👨‍👦 Family</button></div>`;
}
function exSub(e) {
  const bits = [];
  if (e.avgHr) bits.push(`♥ ${r0(e.avgHr)} bpm`);
  if (e.elevFt) bits.push(`⛰ ${fmt(e.elevFt)} ft`);
  if (e.notes) bits.push(esc(e.notes));
  return bits.join(' · ') || prettyDate(e.date);
}

// ---------- Foods: lookups, recents, tiles ----------
function foodFromEntry(e) {
  return { id: e.foodId || ('entry:' + e.id), name: e.name, brand: e.brand, per100: e.per100, servingG: e.servingG, servingLabel: e.servingLabel, source: e.source };
}
async function recentFoods(pid, limit = 30) {
  const all = (await DB.byProfile('foodLog', pid)).sort((a, b) => b.ts - a.ts);
  const seen = new Set(), out = [];
  for (const e of all) {
    const k = e.foodId || (e.name + '|' + (e.brand || ''));
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ food: foodFromEntry(e), last: { unit: e.unit, qty: e.qty, cal: e.n.cal } });
    if (out.length >= limit) break;
  }
  return out;
}
async function topFoods(pid, limit = 8) {
  const since = addDays(todayStr(), -90);
  const all = (await DB.byProfile('foodLog', pid)).filter(e => e.date >= since).sort((a, b) => b.ts - a.ts);
  const m = new Map();
  for (const e of all) {
    const k = e.foodId || (e.name + '|' + (e.brand || ''));
    if (!m.has(k)) m.set(k, { food: foodFromEntry(e), last: { unit: e.unit, qty: e.qty, cal: e.n.cal }, count: 0 });
    m.get(k).count++;
  }
  return [...m.values()].filter(x => x.count >= 2).sort((a, b) => b.count - a.count).slice(0, limit);
}
function tileHtml(x) {
  const key = remember(x.food, x.last);
  return `<button class="tile" data-act="quickLog" data-key="${key}"><b>${esc(x.food.name)}</b><span>${x.count ? `×${x.count} · ` : ''}${fmt(x.last.cal)} cal</span></button>`;
}
function remember(food, last) { const key = food.id; tmpFoods.set(key, { food, last }); return key; }

function foodRow(food, last, { quick = true } = {}) {
  const key = remember(food, last);
  let sub;
  if (last) sub = `Last: ${last.unit === 'serving' ? `${r1(last.qty)} × ${food.servingLabel || 'serving'}` : `${r0(last.qty)} g`} · ${fmt(last.cal)} cal`;
  else if (food.servingG) sub = `${fmt(food.per100.cal * food.servingG / 100)} cal per ${food.servingLabel || `${r0(food.servingG)} g`}`;
  else sub = `${fmt(food.per100.cal)} cal per 100 g`;
  const tag = food.source === 'recipe' ? '🍲 ' : food.source === 'custom' ? '✏️ ' : '';
  return `<div class="row" data-act="openFood" data-key="${esc(key)}">
    <div class="row-main"><div class="row-title">${tag}${esc(food.name)}</div><div class="row-sub">${food.brand ? esc(food.brand) + ' · ' : ''}${esc(sub)}</div></div>
    ${quick ? `<button class="quick" data-act="quickLog" data-key="${esc(key)}" aria-label="Log again">+</button>` : ''}</div>`;
}

// ---------- FOOD view ----------
async function viewFood() {
  return `<div class="search"><input id="q" type="search" placeholder="Search foods…" enterkeyhint="search" autocomplete="off" value="${esc(state.q)}">
    <button data-act="scan" aria-label="Scan barcode">▥</button></div><div id="foodBody">${await foodBody()}</div>`;
}
afterRender.food = () => {
  const q = $('#q');
  let t;
  q.addEventListener('input', () => { state.q = q.value; clearTimeout(t); t = setTimeout(refreshFoodBody, 350); });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(t); refreshFoodBody(); q.blur(); } });
};
async function refreshFoodBody() { const el = $('#foodBody'); if (el) el.innerHTML = await foodBody(); }

async function foodBody() {
  const p = prof();
  if (state.q.trim()) return searchResultsHtml(state.q.trim());
  const tab = state.foodTab;
  const seg = `<div class="seg" style="margin-bottom:12px">${[['tiles', 'Top'], ['recent', 'Recent'], ['fav', 'Favorites'], ['mine', 'My foods']].map(([k, l]) =>
    `<button data-act="foodTab" data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (tab === 'tiles') {
    const tiles = await topFoods(p.id, 12);
    body = tiles.length ? `<div class="tiles">${tiles.map(tileHtml).join('')}</div><p class="muted small center">Your most-logged foods. One tap logs your usual amount.</p>`
      : `<div class="card empty">Foods you log 2 or more times show up here as one-tap tiles.</div>`;
  } else if (tab === 'recent') {
    const rec = await recentFoods(p.id);
    body = rec.length ? `<div class="list">${rec.map(r => foodRow(r.food, r.last)).join('')}</div>` : `<div class="card empty">Search for a food or scan a barcode to start.</div>`;
  } else if (tab === 'fav') {
    const foods = (await DB.all('foods')).filter(f => f.fav?.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name));
    body = foods.length ? `<div class="list">${foods.map(f => foodRow(f, lastFor(f))).join('')}</div>` : `<div class="card empty">Tap ☆ on any food to make it a favorite.</div>`;
  } else {
    const foods = (await DB.all('foods')).filter(f => f.source === 'custom' || f.source === 'recipe').sort((a, b) => a.name.localeCompare(b.name));
    body = `<div class="btn-row" style="margin-bottom:12px"><button class="btn" data-act="newFood">✏️ New food</button><button class="btn" data-act="newRecipe">🍲 New recipe</button></div>
      ${foods.length ? `<div class="list">${foods.map(f => foodRow(f, lastFor(f))).join('')}</div>` : `<div class="card empty">Save your own foods and recipes here.</div>`}`;
  }
  return seg + body;
}
function lastFor(f) {
  const l = f.last?.[state.pid];
  if (!l) return null;
  return { ...l, cal: f.per100.cal * gramsOf(f, l.unit, l.qty) / 100 };
}

async function searchResultsHtml(q) {
  const words = q.toLowerCase().split(/\s+/);
  const local = (await DB.all('foods')).filter(f => { const s = (f.name + ' ' + (f.brand || '')).toLowerCase(); return words.every(w => s.includes(w)); })
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0)).slice(0, 8);
  let html = local.length ? `<h2>Saved</h2><div class="list">${local.map(f => foodRow(f, lastFor(f))).join('')}</div>` : '';
  try {
    const { generic, branded } = await usdaSearch(q);
    if (state.q.trim() !== q) return ''; // user kept typing
    if (generic.length) html += `<h2>Common foods</h2><div class="list">${generic.map(f => foodRow(f, null, { quick: false })).join('')}</div>`;
    if (branded.length) html += `<h2>Brands</h2><div class="list">${branded.map(f => foodRow(f, null, { quick: false })).join('')}</div>`;
    if (!generic.length && !branded.length && !local.length) html += `<div class="card empty">No matches. Try fewer words, or <button class="btn" data-act="newFood">create a custom food</button></div>`;
  } catch (err) {
    html += `<div class="card"><b>Food search problem</b><p class="muted small">${esc(err.message)}</p></div>`;
  }
  return html;
}

// ---------- USDA FoodData Central ----------
const usdaCache = new Map();
let usdaAbort = null;
async function usdaSearch(q) {
  if (usdaCache.has(q)) return usdaCache.get(q);
  usdaAbort?.abort();
  usdaAbort = new AbortController();
  const key = state.settings.usdaKey?.trim() || 'DEMO_KEY';
  const base = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(q)}`;
  const get = async (types, size) => {
    const r = await fetch(`${base}&pageSize=${size}&dataType=${encodeURIComponent(types)}`, { signal: usdaAbort.signal });
    if (r.status === 429) throw new Error(key === 'DEMO_KEY'
      ? 'The shared demo key hit its hourly limit. Add your own free key in More → Food search (takes 2 minutes).'
      : 'Too many searches this hour. Try again in a bit.');
    if (r.status === 403) throw new Error('The USDA key was rejected. Check it in More → Food search.');
    if (!r.ok) throw new Error(`USDA search failed (${r.status}).`);
    return (await r.json()).foods || [];
  };
  try {
    const [g, b] = await Promise.all([get('Foundation,SR Legacy,Survey (FNDDS)', 12), get('Branded', 20)]);
    const res = { generic: g.map(usdaToFood).filter(Boolean), branded: b.map(usdaToFood).filter(Boolean) };
    usdaCache.set(q, res);
    return res;
  } catch (e) {
    if (e.name === 'AbortError') return { generic: [], branded: [] };
    if (e instanceof TypeError) throw new Error('Could not reach the USDA food database. Check your connection.');
    throw e;
  }
}
function usdaToFood(f) {
  const byId = {};
  for (const n of f.foodNutrients || []) byId[n.nutrientId] = n.value;
  const cal = byId[1008] ?? byId[2047] ?? byId[2048] ?? (byId[1062] != null ? byId[1062] / 4.184 : null);
  if (cal == null) return null;
  const per100 = { cal, p: byId[1003] || 0, c: byId[1005] || 0, f: byId[1004] || 0, fib: byId[1079] || 0, na: byId[1093] || 0 };
  let servingG = null, servingLabel = '';
  const u = (f.servingSizeUnit || '').toLowerCase();
  if (f.servingSize && ['g', 'grm', 'ml', 'mlt'].includes(u)) {
    servingG = f.servingSize;
    servingLabel = f.householdServingFullText ? `${f.householdServingFullText} (${r0(servingG)} ${u.startsWith('m') ? 'ml' : 'g'})` : `${r0(servingG)} ${u.startsWith('m') ? 'ml' : 'g'}`;
  } else {
    const m = (f.foodMeasures || []).filter(x => x.gramWeight > 0 && x.disseminationText && !/quantity not specified/i.test(x.disseminationText))
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0];
    if (m) { servingG = m.gramWeight; servingLabel = `${m.disseminationText} (${r0(m.gramWeight)} g)`; }
  }
  const title = s => s && s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : s;
  return { id: 'usda:' + f.fdcId, name: title(f.description), brand: title(f.brandName || f.brandOwner || ''), per100, servingG, servingLabel, source: 'usda' };
}

// ---------- Open Food Facts (barcodes) ----------
async function offLookup(code) {
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=code,product_name,brands,nutriments,serving_size,serving_quantity`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Open Food Facts lookup failed (${r.status}).`);
  const d = await r.json();
  if (d.status !== 1 || !d.product) return null;
  const pr = d.product, n = pr.nutriments || {};
  const cal = n['energy-kcal_100g'] ?? (n['energy_100g'] != null ? n['energy_100g'] / 4.184 : null);
  if (cal == null) return null;
  const na = n.sodium_100g != null ? n.sodium_100g * 1000 : n.salt_100g != null ? n.salt_100g * 400 : 0;
  const sq = parseFloat(pr.serving_quantity);
  return {
    id: 'off:' + code, barcode: code, name: pr.product_name || `Barcode ${code}`, brand: (pr.brands || '').split(',')[0].trim(),
    per100: { cal, p: n.proteins_100g || 0, c: n.carbohydrates_100g || 0, f: n.fat_100g || 0, fib: n.fiber_100g || 0, na },
    servingG: sq > 0 ? sq : null, servingLabel: sq > 0 ? (pr.serving_size || `${r0(sq)} g`) : '', source: 'off',
  };
}

// ---------- Logging food ----------
async function getFood(id) { return id ? DB.get('foods', id) : null; }
async function saveFood(food) {
  if (food.id.startsWith('entry:')) return food;
  const existing = await getFood(food.id);
  const merged = { ...food, ...(existing || {}), fav: existing?.fav || food.fav || [], last: existing?.last || food.last || {} };
  await DB.put('foods', merged);
  return merged;
}
async function logFood(food, unit, qty, meal, extra = {}) {
  if (unit === 'serving' && !food.servingG) unit = 'g';
  const grams = gramsOf(food, unit, qty);
  const saved = await saveFood(food);
  const entry = {
    id: uid(), profileId: state.pid, date: state.date, ts: Date.now(), meal,
    foodId: food.id.startsWith('entry:') ? null : food.id, name: food.name, brand: food.brand || '', source: food.source,
    unit, qty, grams, servingG: food.servingG || null, servingLabel: food.servingLabel || '', per100: food.per100, n: calc(food.per100, grams), ...extra,
  };
  await DB.put('foodLog', entry);
  if (!food.id.startsWith('entry:')) {
    saved.last = { ...(saved.last || {}), [state.pid]: { unit, qty } };
    saved.lastUsed = Date.now();
    await DB.put('foods', saved);
  }
  return entry;
}
async function quickLog(key) {
  const x = tmpFoods.get(key); if (!x) return;
  const last = x.last || lastFor(x.food) || (x.food.servingG ? { unit: 'serving', qty: 1 } : { unit: 'g', qty: 100 });
  const e = await logFood(x.food, last.unit, last.qty, guessMeal());
  toast(`Added ${x.food.name} · ${fmt(e.n.cal)} cal`, async () => { await DB.del('foodLog', e.id); render(); });
  render();
}

// ---------- Amount sheet (add / edit a food entry) ----------
async function openAmount(food, { entry = null, last = null } = {}) {
  const stored = food.id && !food.id.startsWith('entry:') ? await getFood(food.id) : null;
  if (stored) food = { ...food, ...stored };
  const pref = entry || last || lastFor(food);
  let unit = pref?.unit || (food.servingG ? 'serving' : 'g');
  if (unit === 'serving' && !food.servingG) unit = 'g';
  let qty = pref?.qty ?? (unit === 'serving' ? 1 : 100);
  let meal = entry?.meal || guessMeal();
  let isFav = !!stored?.fav?.includes(state.pid);
  let photoBlob = null, photoChanged = false;
  if (entry?.photoId) photoBlob = (await DB.get('photos', entry.photoId))?.blob || null;

  const sh = openSheet(`
    <h3>${esc(food.name)}</h3><div class="sub">${esc(food.brand || '')}${food.servingLabel ? `${food.brand ? ' · ' : ''}1 serving = ${esc(food.servingLabel)}` : ''}</div>
    ${food.servingG ? `<div class="seg" style="margin-bottom:10px"><button data-s="unit" data-u="serving">Servings</button><button data-s="unit" data-u="g">Grams</button></div>` : ''}
    <div class="stepper"><button data-s="dec">−</button><input id="qty" inputmode="decimal" type="text"><button data-s="inc">+</button></div>
    <div class="chips" id="qchips" style="margin-top:10px"></div>
    <div class="nut-grid" id="nut"></div>
    <div class="seg" id="meals">${MEALS.map(m => `<button data-s="meal" data-m="${m}">${m}</button>`).join('')}</div>
    <div class="photo-row" id="photoRow"></div>
    <input type="file" id="photoIn" accept="image/*" hidden>
    <div class="sheet-actions">
      <div class="btn-row">
        <button class="btn" data-s="fav" style="flex:0 0 56px" aria-label="Favorite">☆</button>
        ${entry ? `<button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button>` : ''}
        ${food.source === 'recipe' || food.source === 'custom' ? `<button class="btn" data-s="editFood" style="flex:0 0 auto">Edit</button>` : ''}
        <button class="btn primary" data-s="save">${entry ? 'Save' : 'Add'}</button>
      </div>
    </div>`);
  const qIn = $('#qty', sh);
  const sync = () => {
    qIn.value = r1(qty);
    $$('[data-s="unit"]', sh).forEach(b => b.classList.toggle('on', b.dataset.u === unit));
    $$('[data-s="meal"]', sh).forEach(b => b.classList.toggle('on', b.dataset.m === meal));
    $('[data-s="fav"]', sh).textContent = isFav ? '★' : '☆';
    const chips = unit === 'serving' ? [0.5, 1, 1.5, 2, 3] : [50, 100, 150, 200, 300];
    $('#qchips', sh).innerHTML = chips.map(c => `<button class="chip ${c === qty ? 'on' : ''}" data-s="q" data-v="${c}">${unit === 'serving' ? (c === 0.5 ? '½' : c === 1.5 ? '1½' : c) : c + ' g'}</button>`).join('');
    updateNut();
    const pr = $('#photoRow', sh);
    if (photoBlob) { const u = URL.createObjectURL(photoBlob); pr.innerHTML = `<img src="${u}" alt="Meal photo" data-s="viewPhoto"><button class="btn" data-s="photo">Change photo</button><button class="btn danger" data-s="rmPhoto">Remove</button>`; }
    else pr.innerHTML = `<button class="btn block" data-s="photo">📷 Add a photo</button>`;
  };
  const updateNut = () => {
    const n = calc(food.per100, gramsOf(food, unit, qty));
    $('#nut', sh).innerHTML = NKEYS.map(k => `<div><b>${k === 'na' || k === 'cal' ? fmt(n[k]) : r1(n[k])}${NUNIT[k]}</b><span>${NLABEL[k]}</span></div>`).join('');
  };
  qIn.addEventListener('input', () => { qty = num(qIn.value); updateNut(); });
  qIn.addEventListener('focus', () => qIn.select());
  $('#photoIn', sh).addEventListener('change', async ev => {
    const f = ev.target.files?.[0]; if (!f) return;
    try { photoBlob = await shrinkImage(f); photoChanged = true; sync(); } catch { toast('Could not read that photo.'); }
  });
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'unit' && b.dataset.u !== unit) {
      const g = gramsOf(food, unit, qty); unit = b.dataset.u;
      qty = unit === 'g' ? r0(g) : r1(g / food.servingG) || 1; sync();
    } else if (a === 'inc' || a === 'dec') {
      const step = unit === 'serving' ? 0.5 : 10; qty = Math.max(0, r1(qty + (a === 'inc' ? step : -step))); sync();
    } else if (a === 'q') { qty = num(b.dataset.v); sync(); }
    else if (a === 'meal') { meal = b.dataset.m; sync(); }
    else if (a === 'photo') $('#photoIn', sh).click();
    else if (a === 'rmPhoto') { photoBlob = null; photoChanged = true; sync(); }
    else if (a === 'viewPhoto') viewPhoto(photoBlob);
    else if (a === 'fav') {
      if (food.id.startsWith('entry:')) { toast('Save this as a custom food to make it a favorite.'); return; }
      const f = await saveFood(food);
      f.fav = isFav ? f.fav.filter(x => x !== state.pid) : [...new Set([...(f.fav || []), state.pid])];
      await DB.put('foods', f); isFav = !isFav; sync();
      toast(isFav ? 'Added to favorites' : 'Removed from favorites');
    } else if (a === 'editFood') {
      const f = await getFood(food.id); if (!f) return;
      f.source === 'recipe' ? openRecipe(f) : openCustomFood(f);
    } else if (a === 'del') {
      await DB.del('foodLog', entry.id);
      if (entry.photoId) await DB.del('photos', entry.photoId);
      closeSheet(); toast('Entry deleted', async () => { await DB.put('foodLog', entry); render(); }); render();
    } else if (a === 'save') {
      if (!(qty > 0)) { toast('Enter an amount first.'); return; }
      let photoId = entry?.photoId || null;
      if (photoChanged) {
        if (photoId) await DB.del('photos', photoId);
        photoId = null;
        if (photoBlob) { photoId = uid(); await DB.put('photos', { id: photoId, blob: photoBlob, profileId: state.pid, date: entry?.date || state.date, ts: Date.now() }); }
      }
      if (entry) {
        const grams = gramsOf(food, unit, qty);
        await DB.put('foodLog', { ...entry, unit, qty, grams, meal, photoId, n: calc(entry.per100, grams) });
        closeSheet(); toast('Saved');
      } else {
        const e = await logFood(food, unit, qty, meal, { photoId });
        closeSheet(); toast(`Added ${food.name} · ${fmt(e.n.cal)} cal`, async () => { await DB.del('foodLog', e.id); render(); });
      }
      render();
    }
  });
  sync();
}

// Resize photos so they don't fill up the phone (about 100–200 KB each).
async function shrinkImage(file, max = 1280) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.72));
}
function viewPhoto(blob) {
  if (!blob) return;
  const u = URL.createObjectURL(blob);
  const w = document.createElement('div');
  w.className = 'sheet-wrap open'; w.style.zIndex = 70;
  w.innerHTML = `<div class="sheet-bg"></div><div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:16px"><img class="photo-full" src="${u}" alt=""></div>`;
  w.addEventListener('click', () => { w.remove(); URL.revokeObjectURL(u); });
  document.body.appendChild(w);
}

// ---------- Custom foods ----------
function openCustomFood(food = null, { barcode = '' } = {}) {
  const sv = food?.servingG || 100;
  const per = k => food ? r1(food.per100[k] * sv / 100) : '';
  const sh = openSheet(`
    <h3>${food ? 'Edit food' : 'New custom food'}</h3><div class="sub">Copy the numbers from the label, per serving.</div>
    <label class="f"><span>Name</span><input class="inp" id="cf-name" value="${esc(food?.name || '')}" placeholder="e.g. Protein bar"></label>
    <div class="grid2"><label class="f"><span>Brand (optional)</span><input class="inp" id="cf-brand" value="${esc(food?.brand || '')}"></label>
      <label class="f"><span>Barcode (optional)</span><input class="inp" id="cf-bar" inputmode="numeric" value="${esc(food?.barcode || barcode)}"></label></div>
    <div class="grid2"><label class="f"><span>Serving name</span><input class="inp" id="cf-sl" value="${esc(food?.servingLabel || '1 serving')}"></label>
      <label class="f"><span>Serving weight (g)</span><input class="inp" id="cf-sg" inputmode="decimal" value="${food ? r1(sv) : ''}" placeholder="100 if unknown"></label></div>
    <div class="grid3">${NKEYS.map(k => `<label class="f"><span>${NLABEL[k]}${NUNIT[k] ? ` (${NUNIT[k]})` : ''}</span><input class="inp" id="cf-${k}" inputmode="decimal" value="${per(k)}"></label>`).join('')}</div>
    <div class="sheet-actions"><div class="btn-row">
      ${food ? `<button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button>` : ''}
      <button class="btn primary" data-s="save">Save${food ? '' : ' & log'}</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-s]')?.dataset.s;
    if (a === 'del') { await DB.del('foods', food.id); closeSheet(); toast('Food deleted'); render(); return; }
    if (a !== 'save') return;
    const name = $('#cf-name', sh).value.trim();
    if (!name) { toast('Give it a name first.'); return; }
    const sg = num($('#cf-sg', sh).value) || 100;
    const per100 = Object.fromEntries(NKEYS.map(k => [k, num($(`#cf-${k}`, sh).value) * 100 / sg]));
    const f = {
      ...(food || {}), id: food?.id || 'c:' + uid(), name, brand: $('#cf-brand', sh).value.trim(), barcode: $('#cf-bar', sh).value.trim(),
      servingG: sg, servingLabel: $('#cf-sl', sh).value.trim() || '1 serving', per100, source: 'custom', fav: food?.fav || [], last: food?.last || {},
    };
    await DB.put('foods', f);
    if (food) { closeSheet(); toast('Food saved'); render(); }
    else openAmount(f);
  });
}

// ---------- Recipes ----------
function openRecipe(recipe = null) {
  let items = recipe?.ingredients ? recipe.ingredients.map(i => ({ ...i })) : [];
  let servings = recipe?.servings || 4;
  const sh = openSheet(`
    <h3>${recipe ? 'Edit recipe' : 'New recipe'}</h3><div class="sub">Add ingredients with the amount for the whole batch.</div>
    <label class="f"><span>Recipe name</span><input class="inp" id="rc-name" value="${esc(recipe?.name || '')}" placeholder="e.g. Chili"></label>
    <label class="f"><span>Number of servings in the batch</span><input class="inp" id="rc-serv" inputmode="decimal" value="${servings}"></label>
    <div id="rc-items"></div>
    <div class="search" style="position:static;margin-top:8px"><input id="rc-q" type="search" placeholder="Add ingredient…" enterkeyhint="search" autocomplete="off"></div>
    <div id="rc-res"></div>
    <div class="nut-grid" id="rc-nut"></div>
    <div class="sheet-actions"><div class="btn-row">
      ${recipe ? `<button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button>` : ''}
      <button class="btn primary" data-s="save">Save recipe</button></div></div>`);
  const results = new Map();
  const draw = () => {
    $('#rc-items', sh).innerHTML = items.length ? `<div class="list">${items.map((it, i) => `<div class="row" style="cursor:default">
      <div class="row-main"><div class="row-title">${esc(it.name)}</div><div class="row-sub">${fmt(it.per100.cal * it.grams / 100)} cal</div></div>
      <input class="inp" style="width:90px;height:44px;text-align:right" inputmode="decimal" data-i="${i}" value="${r0(it.grams)}"><span class="muted">g</span>
      <button class="quick" style="background:var(--chip);color:var(--bad)" data-s="rm" data-i="${i}">×</button></div>`).join('')}</div>` : `<p class="muted small">No ingredients yet.</p>`;
    tot();
  };
  const tot = () => {
    const n = zeroN();
    for (const it of items) { const x = calc(it.per100, it.grams); for (const k of NKEYS) n[k] += x[k]; }
    const sv = num($('#rc-serv', sh).value) || 1;
    $('#rc-nut', sh).innerHTML = NKEYS.map(k => `<div><b>${k === 'na' || k === 'cal' ? fmt(n[k] / sv) : r1(n[k] / sv)}${NUNIT[k]}</b><span>${NLABEL[k]} / serving</span></div>`).join('');
  };
  let t;
  $('#rc-q', sh).addEventListener('input', ev => {
    clearTimeout(t);
    const q = ev.target.value.trim();
    t = setTimeout(async () => {
      if (!q) { $('#rc-res', sh).innerHTML = ''; return; }
      const words = q.toLowerCase().split(/\s+/);
      const local = (await DB.all('foods')).filter(f => f.source !== 'recipe' && words.every(w => (f.name + ' ' + (f.brand || '')).toLowerCase().includes(w))).slice(0, 5);
      let list = local;
      try { const r = await usdaSearch(q); list = [...local, ...r.generic.slice(0, 8), ...r.branded.slice(0, 6)]; }
      catch (e) { $('#rc-res', sh).innerHTML = `<p class="muted small">${esc(e.message)}</p>`; }
      if ($('#rc-q', sh).value.trim() !== q) return;
      results.clear(); list.forEach(f => results.set(f.id, f));
      $('#rc-res', sh).innerHTML = `<div class="list">${list.map(f => `<div class="row" data-s="add" data-id="${esc(f.id)}"><div class="row-main"><div class="row-title">${esc(f.name)}</div><div class="row-sub">${esc(f.brand || '')} ${fmt(f.per100.cal)} cal/100 g</div></div><span class="quick" style="display:grid;place-items:center">+</span></div>`).join('')}</div>`;
    }, 400);
  });
  sh.addEventListener('input', ev => {
    if (ev.target.dataset.i != null) { items[+ev.target.dataset.i].grams = num(ev.target.value); tot(); }
    if (ev.target.id === 'rc-serv') tot();
  });
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'add') {
      const f = results.get(b.dataset.id);
      items.push({ name: f.name, per100: f.per100, grams: f.servingG ? r0(f.servingG) : 100, foodId: f.id });
      $('#rc-q', sh).value = ''; $('#rc-res', sh).innerHTML = ''; draw();
    } else if (a === 'rm') { items.splice(+b.dataset.i, 1); draw(); }
    else if (a === 'del') { await DB.del('foods', recipe.id); closeSheet(); toast('Recipe deleted'); render(); }
    else if (a === 'save') {
      const name = $('#rc-name', sh).value.trim();
      servings = num($('#rc-serv', sh).value) || 1;
      if (!name || !items.length) { toast('Add a name and at least one ingredient.'); return; }
      const totalG = items.reduce((s, i) => s + i.grams, 0) || 1;
      const n = zeroN();
      for (const it of items) { const x = calc(it.per100, it.grams); for (const k of NKEYS) n[k] += x[k]; }
      const f = {
        ...(recipe || {}), id: recipe?.id || 'r:' + uid(), name, brand: '', source: 'recipe', ingredients: items, servings,
        per100: Object.fromEntries(NKEYS.map(k => [k, n[k] / totalG * 100])), servingG: totalG / servings, servingLabel: `1 of ${r1(servings)} servings`,
        fav: recipe?.fav || [], last: recipe?.last || {},
      };
      await DB.put('foods', f);
      if (recipe) { closeSheet(); toast('Recipe saved'); render(); } else openAmount(f);
    }
  });
  draw();
}

// ---------- Barcode scanner ----------
async function openScanner() {
  let stream = null, stopped = false, reader = null, timer = null;
  const stop = () => {
    stopped = true; clearTimeout(timer);
    try { reader?.reset(); } catch {}
    stream?.getTracks().forEach(t => t.stop());
  };
  const sh = openSheet(`<h3>Scan a barcode</h3><div class="sub">Hold the barcode inside the box.</div>
    <div class="scan-box"><video id="cam" playsinline muted autoplay></video></div>
    <p class="muted small" id="scanMsg">Starting camera…</p>
    <div class="row-flex"><input class="inp grow" id="manualCode" inputmode="numeric" placeholder="Or type the barcode number"><button class="btn primary" data-s="go">Look up</button></div>`, { onClose: stop });
  const video = $('#cam', sh), msg = $('#scanMsg', sh);
  const found = code => { if (stopped) return; stop(); navigator.vibrate?.(60); lookupBarcode(code); };
  sh.addEventListener('click', ev => { if (ev.target.closest('[data-s="go"]')) { const c = $('#manualCode', sh).value.replace(/\D/g, ''); if (c) found(c); } });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
    video.srcObject = stream; await video.play().catch(() => {});
    msg.textContent = 'Looking for a barcode…';
    let native = false;
    if ('BarcodeDetector' in window) {
      try { native = (await BarcodeDetector.getSupportedFormats()).includes('ean_13'); } catch {}
    }
    if (native) {
      const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      const loop = async () => {
        if (stopped) return;
        try { const codes = await det.detect(video); if (codes.length) return found(codes[0].rawValue); } catch {}
        timer = setTimeout(loop, 150);
      };
      loop();
    } else {
      await loadScript('vendor/zxing.min.js');
      if (stopped) return;
      const hints = new Map();
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.UPC_A, ZXing.BarcodeFormat.UPC_E]);
      reader = new ZXing.BrowserMultiFormatReader(hints, 200);
      reader.decodeFromStream(stream, video, res => { if (res) found(res.getText()); });
    }
  } catch (e) {
    msg.textContent = e.name === 'NotAllowedError' ? 'Camera permission was denied. You can type the number below, or allow the camera in your phone settings.'
      : 'Camera not available here. Type the barcode number below.';
  }
}
const loaded = {};
function loadScript(src) {
  return loaded[src] ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
async function lookupBarcode(code) {
  const sh = openSheet(`<h3>Looking up ${esc(code)}…</h3><div class="sub">Checking your foods and Open Food Facts.</div>`);
  const local = (await DB.all('foods')).find(f => f.barcode === code || f.id === 'off:' + code);
  if (local) return openAmount(local);
  try {
    const f = await offLookup(code);
    if (f) return openAmount(f);
    sh.innerHTML = `<div class="grab"></div><h3>Not found</h3><div class="sub">Barcode ${esc(code)} isn't in Open Food Facts yet. Add it once and it'll scan instantly next time.</div>
      <button class="btn primary block" data-s="new">Create custom food</button>`;
  } catch (e) {
    sh.innerHTML = `<div class="grab"></div><h3>Lookup failed</h3><div class="sub">${esc(e.message)}</div><button class="btn primary block" data-s="new">Create custom food</button>`;
  }
  sh.addEventListener('click', ev => { if (ev.target.closest('[data-s="new"]')) openCustomFood(null, { barcode: code }); });
}

// ---------- EXERCISE ----------
async function viewExercise() {
  const p = prof();
  const s = await daySummary(p.id, state.date);
  const all = (await DB.byProfile('exercise', p.id)).sort((a, b) => b.ts - a.ts);
  const seen = new Set(), recent = [];
  for (const e of all) { const k = e.type + '|' + e.minutes; if (seen.has(k)) continue; seen.add(k); recent.push(e); if (recent.length >= 6) break; }
  const rows = s.ex.map(e => `<div class="row" data-act="editExercise" data-id="${e.id}"><span style="font-size:24px">${exIcon(e.type)}</span>
    <div class="row-main"><div class="row-title">${esc(e.type)} · ${r0(e.minutes)} min</div><div class="row-sub">${exSub(e)}</div></div><div class="row-val">${fmt(e.calories)} cal</div></div>`).join('');
  return `
    <div class="card"><div class="row-flex"><div class="grow"><div class="big">${fmt(s.burned)}</div><div class="muted small">calories burned · ${r0(s.minutes)} min</div></div>
      ${s.bump ? `<div style="text-align:right"><span class="bump">+${s.bump} cal to goal</span></div>` : ''}</div></div>
    <button class="btn primary block" data-act="newExercise">+ Log exercise</button>
    ${rows ? `<h2>${prettyDate(state.date)}</h2><div class="list">${rows}</div>` : ''}
    ${recent.length ? `<h2>Log again</h2><div class="list">${recent.map(e => `<div class="row" data-act="againExercise" data-id="${e.id}"><span style="font-size:24px">${exIcon(e.type)}</span>
      <div class="row-main"><div class="row-title">${esc(e.type)} · ${r0(e.minutes)} min</div><div class="row-sub">${fmt(e.calories)} cal${e.elevFt ? ` · ⛰ ${fmt(e.elevFt)} ft` : ''}</div></div><span class="quick" style="display:grid;place-items:center">+</span></div>`).join('')}</div>` : ''}
    <p class="muted small center">Logging exercise adds ${state.settings.bumpPct}% of the calories burned to that day's calorie goal. Change it in More.</p>`;
}
async function latestWeightLb(pid) {
  const w = (await DB.byProfile('weight', pid)).sort((a, b) => b.ts - a.ts)[0];
  return w?.lb || null;
}
async function openExercise(ex = null, { copy = false } = {}) {
  const editing = ex && !copy;
  let type = ex?.type || 'Hike';
  const lb = await latestWeightLb(state.pid);
  const sh = openSheet(`
    <h3>${editing ? 'Edit exercise' : 'Log exercise'}</h3><div class="sub">${prettyDate(editing ? ex.date : state.date)}</div>
    <div class="chips" id="types">${EX_TYPES.map(t => `<button class="chip" data-s="type" data-t="${t.k}">${t.i} ${t.k}</button>`).join('')}</div>
    <div class="spacer"></div>
    <label class="f"><span>Minutes</span><div class="stepper"><button data-s="m-">−</button><input id="ex-min" inputmode="numeric" value="${ex?.minutes ?? 30}"><button data-s="m+">+</button></div></label>
    <div class="grid2">
      <label class="f"><span>Calories burned</span><input class="inp" id="ex-cal" inputmode="numeric" value="${ex?.calories ?? ''}"></label>
      <label class="f"><span>Avg heart rate</span><input class="inp" id="ex-hr" inputmode="numeric" value="${ex?.avgHr ?? ''}" placeholder="bpm"></label>
    </div>
    <label class="f" id="elevWrap"><span>Elevation gain (ft)</span><input class="inp" id="ex-elev" inputmode="numeric" value="${ex?.elevFt ?? ''}"></label>
    <label class="f"><span>Notes (optional)</span><input class="inp" id="ex-notes" value="${esc(ex?.notes || '')}" placeholder="e.g. Ensign Peak"></label>
    <p class="muted small" id="ex-est"></p>
    <div class="sheet-actions"><div class="btn-row">
      ${editing ? `<button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button>` : ''}
      <button class="btn primary" data-s="save">Save</button></div></div>`);
  const estimate = () => {
    if (!lb) return null;
    const met = EX_TYPES.find(t => t.k === type)?.met || 5;
    return Math.round(met * (lb / 2.2046) * (num($('#ex-min', sh).value) / 60) / 5) * 5;
  };
  const sync = () => {
    $$('[data-s="type"]', sh).forEach(b => b.classList.toggle('on', b.dataset.t === type));
    $('#elevWrap', sh).hidden = !ELEV_TYPES.has(type);
    const est = estimate();
    $('#ex-cal', sh).placeholder = est ? `≈ ${est}` : 'from your watch';
    $('#ex-est', sh).textContent = est ? `Leave calories blank to use the estimate (≈ ${est}, based on your ${r1(lb)} lb weight).` : 'Tip: log your weight and I can estimate calories for you.';
  };
  sh.addEventListener('input', ev => { if (ev.target.id === 'ex-min') sync(); });
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'type') { type = b.dataset.t; sync(); }
    else if (a === 'm+' || a === 'm-') { const m = $('#ex-min', sh); m.value = Math.max(0, num(m.value) + (a === 'm+' ? 5 : -5)); sync(); }
    else if (a === 'del') { await DB.del('exercise', ex.id); closeSheet(); toast('Exercise deleted', async () => { await DB.put('exercise', ex); render(); }); render(); }
    else if (a === 'save') {
      const minutes = num($('#ex-min', sh).value);
      if (!minutes) { toast('Enter minutes first.'); return; }
      const rec = {
        id: editing ? ex.id : uid(), profileId: state.pid, date: editing ? ex.date : state.date, ts: editing ? ex.ts : Date.now(), type, minutes,
        calories: num($('#ex-cal', sh).value) || estimate() || 0, avgHr: num($('#ex-hr', sh).value) || null,
        elevFt: ELEV_TYPES.has(type) ? num($('#ex-elev', sh).value) || null : null, notes: $('#ex-notes', sh).value.trim(),
      };
      await DB.put('exercise', rec);
      const bump = Math.round(rec.calories * state.settings.bumpPct / 100 / 10) * 10;
      closeSheet(); toast(`${type} saved${bump ? ` · +${bump} cal to today's goal` : ''}`); render();
    }
  });
  sync();
}

// ---------- WEIGHT ----------
function morningSeries(list) {
  // One point per day: the earliest morning weigh-in. 7-day trend = average of morning points in the last 7 days.
  const byDate = new Map();
  for (const w of list.filter(w => w.morning).sort((a, b) => a.ts - b.ts)) if (!byDate.has(w.date)) byDate.set(w.date, w.lb);
  const pts = [...byDate.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([date, lb]) => ({ date, lb }));
  return pts.map(pt => {
    const from = addDays(pt.date, -6);
    const win = pts.filter(x => x.date >= from && x.date <= pt.date);
    return { ...pt, trend: win.reduce((s, x) => s + x.lb, 0) / win.length };
  });
}
function trendAt(series, date) { let v = null; for (const p of series) { if (p.date <= date) v = p.trend; else break; } return v; }

async function viewWeight() {
  const p = prof();
  const list = (await DB.byProfile('weight', p.id)).sort((a, b) => b.ts - a.ts);
  const series = morningSeries(list);
  const last = series.at(-1);
  const t = todayStr();
  const ch = days => { if (!last) return null; const prev = trendAt(series, addDays(last.date, -days)); return prev == null ? null : last.trend - prev; };
  const fmtCh = v => v == null ? '–' : `${v > 0 ? '+' : ''}${r1(v)} lb`;
  const isMorning = state.date === t ? new Date().getHours() < 10 : true;
  return `
    <div class="card">
      <div class="stepper"><button data-act="wStep" data-d="-0.2">−</button><input id="w-in" inputmode="decimal" value="${list[0] ? r1(list[0].lb) : ''}" placeholder="lb"><button data-act="wStep" data-d="0.2">+</button></div>
      <label class="switch"><span>☀️ Morning weigh-in <span class="muted small">(used for the trend)</span></span><input type="checkbox" id="w-morn" ${isMorning ? 'checked' : ''}></label>
      <button class="btn primary block" data-act="saveWeight">Save weight for ${prettyDate(state.date).toLowerCase()}</button>
    </div>
    <div class="stats">
      <div class="stat"><b>${last ? r1(last.trend) : '–'}</b><span>Trend weight (lb)</span></div>
      <div class="stat"><b>${fmtCh(7)}</b><span>Last 7 days</span></div>
      <div class="stat"><b>${fmtCh(30)}</b><span>Last 30 days</span></div>
      <div class="stat"><b>${series.length}</b><span>Morning weigh-ins</span></div>
    </div>
    <div class="card">
      <div class="seg" style="margin-bottom:10px">${[[30, '30 days'], [90, '90 days'], [365, '1 year']].map(([d, l]) => `<button data-act="wRange" data-d="${d}" class="${state.weightRange === d ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${weightChart(series.filter(x => x.date >= addDays(t, -state.weightRange)))}
      <p class="muted small">Dots are morning weigh-ins. The line is the 7-day average, which smooths out water-weight swings. Weigh-ins later in the day are kept but left out of the trend.</p>
    </div>
    <h2>History</h2>
    ${list.length ? `<div class="list">${list.slice(0, 60).map(w => `<div class="row" data-act="editWeight" data-id="${w.id}"><div class="row-main"><div class="row-title">${r1(w.lb)} lb</div>
      <div class="row-sub">${prettyDate(w.date)} · ${timeStr(w.ts)}</div></div><span>${w.morning ? '☀️' : '<span class="muted small">not in trend</span>'}</span></div>`).join('')}</div>`
      : `<div class="card empty">No weigh-ins yet.</div>`}`;
}
function weightChart(pts) {
  if (pts.length < 2) return `<div class="empty">Log at least 2 morning weigh-ins to see your trend.</div>`;
  const W = 340, H = 180, L = 34, R = 8, T = 10, B = 22;
  const xs = pts.map(p => dayNum(p.date)), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const vals = pts.flatMap(p => [p.lb, p.trend]);
  let y0 = Math.floor(Math.min(...vals) - 1), y1 = Math.ceil(Math.max(...vals) + 1);
  const X = d => L + (x1 === x0 ? (W - L - R) / 2 : (d - x0) / (x1 - x0) * (W - L - R));
  const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const ticks = [y0, (y0 + y1) / 2, y1];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight trend">
    ${ticks.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end">${r1(v)}</text>`).join('')}
    ${pts.map(p => `<circle class="dot" cx="${X(dayNum(p.date))}" cy="${Y(p.lb)}" r="3"/>`).join('')}
    <path class="trend" d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(dayNum(p.date)).toFixed(1)},${Y(p.trend).toFixed(1)}`).join('')}"/>
    <text x="${L}" y="${H - 4}">${shortDate(pts[0].date)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${shortDate(pts.at(-1).date)}</text>
  </svg>`;
}
function openWeight(w) {
  const sh = openSheet(`<h3>Edit weigh-in</h3><div class="sub">${prettyDate(w.date)} · ${timeStr(w.ts)}</div>
    <label class="f"><span>Weight (lb)</span><input class="inp" id="we-lb" inputmode="decimal" value="${r1(w.lb)}"></label>
    <label class="switch"><span>☀️ Morning weigh-in</span><input type="checkbox" id="we-m" ${w.morning ? 'checked' : ''}></label>
    <div class="sheet-actions"><div class="btn-row"><button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button><button class="btn primary" data-s="save">Save</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-s]')?.dataset.s;
    if (a === 'del') { await DB.del('weight', w.id); closeSheet(); toast('Deleted', async () => { await DB.put('weight', w); render(); }); render(); }
    if (a === 'save') { await DB.put('weight', { ...w, lb: num($('#we-lb', sh).value), morning: $('#we-m', sh).checked }); closeSheet(); render(); }
  });
}

// ---------- WEEKLY RECAP ----------
async function viewRecap() {
  const p = prof();
  const end = state.date, start = addDays(end, -6);
  const [foods, ex, weights, photos, pByDay] = await Promise.all([
    DB.byRange('foodLog', p.id, start, end), DB.byRange('exercise', p.id, start, end), DB.byProfile('weight', p.id), DB.all('photos'), proteinByDay(p.id)]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const perDay = days.map(d => { const list = foods.filter(e => e.date === d); return { d, logged: list.length > 0, n: sumN(list) }; });
  const logged = perDay.filter(x => x.logged);
  const avg = k => logged.length ? logged.reduce((s, x) => s + x.n[k], 0) / logged.length : 0;
  const hitDays = perDay.filter(x => x.n.p >= p.goals.protein).length;
  const minutes = ex.reduce((s, e) => s + (e.minutes || 0), 0);
  const burned = ex.reduce((s, e) => s + (e.calories || 0), 0);
  const elev = ex.reduce((s, e) => s + (e.elevFt || 0), 0);
  const series = morningSeries(weights);
  const inWeek = series.filter(x => x.date >= start && x.date <= end);
  const wChange = inWeek.length >= 2 ? inWeek.at(-1).trend - inWeek[0].trend : null;
  const st = streaks(pByDay, p.goals.protein);
  const weekPhotos = photos.filter(ph => ph.profileId === p.id && ph.date >= start && ph.date <= end).sort((a, b) => a.ts - b.ts);
  const thumbs = weekPhotos.map(ph => { const u = URL.createObjectURL(ph.blob); objectUrls.push(u); return `<img class="thumb" style="width:100%;height:auto;aspect-ratio:1" src="${u}" data-act="photo" data-id="${ph.id}" alt="">`; });
  const calOk = x => x.n.cal >= p.goals.calMin && x.n.cal <= p.goals.calMax + 400;
  return `
    <div class="coach"><span>📊</span><span>${hitDays >= 5 ? `Strong week, ${esc(p.name)}! Protein hit ${hitDays} of 7 days.` : hitDays >= 3 ? `Solid week. Protein hit ${hitDays} of 7 days, aim for one more next week.` : logged.length ? `Protein hit ${hitDays} of 7 days. Small wins: try a protein shake on busy days.` : 'Nothing logged this week yet.'}</span></div>
    <div class="stats">
      <div class="stat"><b>${fmt(avg('cal'))}</b><span>Avg calories / day${logged.length ? ` (${logged.length} days logged)` : ''}</span></div>
      <div class="stat"><b>${r0(avg('p'))} g</b><span>Avg protein / day</span></div>
      <div class="stat"><b>${hitDays} / 7</b><span>Days protein goal hit</span></div>
      <div class="stat"><b>${r0(avg('c'))} g</b><span>Avg carbs / day</span></div>
      <div class="stat"><b>${fmt(minutes)} min</b><span>Exercise · ${fmt(burned)} cal${elev ? ` · ⛰ ${fmt(elev)} ft` : ''}</span></div>
      <div class="stat"><b>${wChange == null ? '–' : `${wChange > 0 ? '+' : ''}${r1(wChange)} lb`}</b><span>Weight change (morning trend)</span></div>
    </div>
    <div class="card">
      <b>Protein streak 🔥</b>
      <div class="row-flex" style="margin-top:6px"><div class="grow"><div class="big">${st.current}</div><div class="muted small">days in a row</div></div>
        <div style="text-align:right"><div style="font-size:24px;font-weight:800">${st.best}</div><div class="muted small">best ever</div></div></div>
      <div class="week-dots">${perDay.map(x => `<div><i class="${x.n.p >= p.goals.protein ? 'hit' : x.n.p >= p.goals.protein / 2 ? 'part' : ''}"></i>${parseDay(x.d).toLocaleDateString(undefined, { weekday: 'narrow' })}</div>`).join('')}</div>
      <p class="muted small">Green = protein goal hit. Calories in range ${perDay.filter(calOk).length} of 7 days.</p>
    </div>
    ${thumbs.length ? `<h2>Meal photos</h2><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px">${thumbs.join('')}</div>` : ''}
    <div class="spacer"></div><button class="btn block" data-act="go" data-view="family">👨‍👦 Family streaks</button>`;
}

// ---------- FAMILY ----------
async function viewFamily() {
  const t = todayStr(), wkStart = addDays(t, -6);
  const cards = await Promise.all(state.profiles.map(async p => {
    const [pByDay, logStreak, s, ex] = await Promise.all([proteinByDay(p.id), loggingStreak(p.id), daySummary(p.id, t), DB.byRange('exercise', p.id, wkStart, t)]);
    const st = streaks(pByDay, p.goals.protein);
    const g = goalsFor(p, s.bump);
    const hit7 = Array.from({ length: 7 }, (_, i) => addDays(wkStart, i)).filter(d => (pByDay.get(d) || 0) >= p.goals.protein).length;
    return `<div class="fam" style="--pc:${esc(p.color)}"><h4>${esc(p.name)}</h4>
      <div class="streak">🔥 ${st.current}</div><div class="lbl">protein streak (best ${st.best})</div>
      <div class="streak" style="font-size:26px">📝 ${logStreak}</div><div class="lbl">days logging in a row</div>
      <div class="lbl" style="margin-bottom:4px">Today: ${r0(s.t.p)} / ${p.goals.protein} g protein</div>${bar(s.t.p, p.goals.protein, s.t.p >= p.goals.protein ? 'good' : '')}
      <div class="lbl" style="margin:8px 0 4px">${fmt(s.t.cal)} / ${fmt(g.calMax)} cal</div>${bar(s.t.cal, g.calMax, s.t.cal > g.calMax ? 'over' : '')}
      <div class="lbl" style="margin-top:10px">This week: protein ${hit7}/7 · ${fmt(ex.reduce((a, e) => a + (e.minutes || 0), 0))} min exercise</div>
    </div>`;
  }));
  const ranked = await Promise.all(state.profiles.map(async p => ({ p, s: streaks(await proteinByDay(p.id), p.goals.protein).current })));
  const top = ranked.sort((a, b) => b.s - a.s);
  const line = top.length > 1 && top[0].s > 0 ? (top[0].s === top[1].s ? `Tied at ${top[0].s} days. Who blinks first?` : `${esc(top[0].p.name)} leads with ${top[0].s} days. ${esc(top[1].p.name)}, your move!`) : 'Hit your protein goal today to start a streak.';
  return `<h2>Family streaks</h2><div class="coach"><span>👨‍👦</span><span>${line}</span></div><div class="family">${cards.join('')}</div>
    <p class="muted small center">Each person's streak uses their own protein goal. Today doesn't break a streak until it's over.</p>`;
}

// ---------- MORE / SETTINGS ----------
async function viewMore() {
  const s = state.settings;
  return `
    <div class="btn-row" style="margin-top:8px"><button class="btn" data-act="go" data-view="recap">📊 Weekly recap</button><button class="btn" data-act="go" data-view="family">👨‍👦 Family</button></div>
    <h2>People & goals</h2>
    <div class="list">${state.profiles.map(p => `<div class="row" data-act="editProfile" data-id="${p.id}"><span style="width:14px;height:14px;border-radius:50%;background:${esc(p.color)}"></span>
      <div class="row-main"><div class="row-title">${esc(p.name)}</div><div class="row-sub">${fmt(p.goals.calMin)}–${fmt(p.goals.calMax)} cal · ${p.goals.protein} g protein · ≤${p.goals.carbsMax} g carbs · ${p.goals.waterOz} oz water</div></div><span class="muted">›</span></div>`).join('')}
      <div class="row" data-act="addProfile"><div class="row-main"><div class="row-title" style="color:var(--accent)">+ Add person</div></div></div></div>
    <h2>Workout calorie bump</h2>
    <div class="card"><p class="small muted" style="margin-top:0">When you log exercise, this share of the calories burned is added to that day's calorie goal.</p>
      <div class="chips">${[0, 25, 50, 75, 100].map(v => `<button class="chip ${s.bumpPct === v ? 'on' : ''}" data-act="bumpPct" data-v="${v}">${v}%</button>`).join('')}</div></div>
    <h2>Food search</h2>
    <div class="card">
      <label class="f"><span>USDA FoodData Central API key</span><input class="inp" id="usdaKey" value="${esc(s.usdaKey)}" placeholder="Using shared DEMO_KEY" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <button class="btn primary block" data-act="saveKey">Save key</button>
      <p class="small muted">The built-in demo key only allows about 30 searches an hour. A free personal key allows 1,000. <a href="https://fdc.nal.usda.gov/api-key-signup" target="_blank" rel="noopener">Get a free key</a> (name + email, arrives by email in a minute). The key is stored only on this phone.</p>
    </div>
    <h2>Backup & restore</h2>
    <div class="card">
      <button class="btn block" data-act="exportCsv">⬇️ Download CSV (spreadsheet)</button><div class="spacer"></div>
      <button class="btn block" data-act="exportFull">📦 Full backup incl. photos (.json)</button><div class="spacer"></div>
      <button class="btn block" data-act="import">⬆️ Restore from backup (.csv or .json)</button>
      <input type="file" id="importIn" accept=".csv,.json,text/csv,application/json" hidden>
      <p class="small muted">The CSV opens in Excel or Google Sheets and can restore all your logs, goals and saved foods, but not photos (a spreadsheet can't hold pictures). Use the full backup when switching phones to keep photos too. Restoring merges: nothing already on this phone is deleted.</p>
    </div>
    <h2>Install on your phone</h2>
    <div class="card small">
      ${installPrompt ? `<button class="btn primary block" data-act="install">Install FitTrack</button><div class="spacer"></div>` : ''}
      <b>iPhone:</b> open this page in Safari, tap the Share button, then <b>Add to Home Screen</b>.<br>
      <b>Android:</b> in Chrome, tap ⋮ then <b>Install app</b> (or Add to Home screen).
      <p class="muted">Your data is saved only on this phone. If you and your son use different phones, each phone keeps its own data. Back up now and then.</p>
    </div>
    <p class="muted small center">FitTrack v2 · food data from USDA FoodData Central and Open Food Facts</p>`;
}
function openProfile(p = null) {
  const g = p?.goals || { calMin: 2000, calMax: 2500, protein: 120, carbsMax: 250, waterOz: 80 };
  const colors = ['#0d9488', '#6366f1', '#e11d48', '#f59e0b', '#0284c7', '#7c3aed'];
  let color = p?.color || colors[state.profiles.length % colors.length];
  const sh = openSheet(`<h3>${p ? 'Edit ' + esc(p.name) : 'Add person'}</h3><div class="sub">Daily goals</div>
    <label class="f"><span>Name</span><input class="inp" id="pf-name" value="${esc(p?.name || '')}"></label>
    <div class="grid2"><label class="f"><span>Calories min</span><input class="inp" id="pf-calMin" inputmode="numeric" value="${g.calMin}"></label>
      <label class="f"><span>Calories max</span><input class="inp" id="pf-calMax" inputmode="numeric" value="${g.calMax}"></label>
      <label class="f"><span>Protein goal (g)</span><input class="inp" id="pf-protein" inputmode="numeric" value="${g.protein}"></label>
      <label class="f"><span>Carb limit (g)</span><input class="inp" id="pf-carbsMax" inputmode="numeric" value="${g.carbsMax}"></label>
      <label class="f"><span>Water goal (oz)</span><input class="inp" id="pf-waterOz" inputmode="numeric" value="${g.waterOz}"></label></div>
    <div class="chips" style="margin-bottom:8px">${colors.map(c => `<button class="chip" data-s="color" data-c="${c}" style="background:${c};width:44px;${c === color ? 'outline:3px solid var(--text)' : ''}" aria-label="Color"></button>`).join('')}</div>
    <div class="sheet-actions"><div class="btn-row">${p && state.profiles.length > 1 ? `<button class="btn danger" data-s="del" style="flex:0 0 auto">Remove</button>` : ''}<button class="btn primary" data-s="save">Save</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    if (b.dataset.s === 'color') { color = b.dataset.c; $$('[data-s="color"]', sh).forEach(x => x.style.outline = x === b ? '3px solid var(--text)' : ''); }
    if (b.dataset.s === 'del') {
      if (!confirm(`Remove ${p.name}? Their logs stay in backups but won't show in the app.`)) return;
      await DB.del('profiles', p.id); state.profiles = await DB.all('profiles');
      if (state.pid === p.id) setProfile(state.profiles[0].id);
      closeSheet(); render();
    }
    if (b.dataset.s === 'save') {
      const v = k => num($(`#pf-${k}`, sh).value);
      const rec = { id: p?.id || 'p' + uid().slice(0, 8), name: $('#pf-name', sh).value.trim() || 'Person', color,
        goals: { calMin: v('calMin'), calMax: Math.max(v('calMax'), v('calMin')), protein: v('protein'), carbsMax: v('carbsMax'), waterOz: v('waterOz') } };
      await DB.put('profiles', rec); state.profiles = await DB.all('profiles');
      closeSheet(); toast('Saved'); render();
    }
  });
}

// ---------- Backup: CSV + JSON ----------
const CSV_COLS = ['type', 'id', 'profile', 'date', 'time', 'meal', 'name', 'brand', 'amount', 'unit', 'grams', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sodium_mg',
  'exercise_type', 'minutes', 'calories_burned', 'avg_hr', 'elevation_ft', 'weight_lb', 'morning', 'water_oz', 'notes', 'restore_data'];
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

async function collectAll() {
  const out = { kv: {} };
  for (const s of ['profiles', 'foods', ...DB.LOG_STORES]) out[s] = await DB.all(s);
  for (const k of await DB.keys('kv')) out.kv[k] = await DB.get('kv', k);
  return out;
}
async function buildCsv() {
  const d = await collectAll();
  const pname = id => d.profiles.find(p => p.id === id)?.name || id;
  const rows = [CSV_COLS];
  const add = (o) => rows.push(CSV_COLS.map(c => o[c]));
  const J = x => JSON.stringify(x);
  for (const p of d.profiles) add({ type: 'profile', id: p.id, profile: p.name, calories: `${p.goals.calMin}-${p.goals.calMax}`, protein_g: p.goals.protein, carbs_g: p.goals.carbsMax, water_oz: p.goals.waterOz, restore_data: J(p) });
  for (const [k, v] of Object.entries(d.kv)) add({ type: 'setting', id: k, restore_data: J(v) });
  for (const f of d.foods) add({ type: 'food', id: f.id, name: f.name, brand: f.brand, notes: f.source, amount: 100, unit: 'g', grams: 100, calories: r0(f.per100.cal), protein_g: r1(f.per100.p), carbs_g: r1(f.per100.c), fat_g: r1(f.per100.f), fiber_g: r1(f.per100.fib), sodium_mg: r0(f.per100.na), restore_data: J(f) });
  for (const e of d.foodLog.sort((a, b) => a.ts - b.ts)) add({ type: 'food_log', id: e.id, profile: pname(e.profileId), date: e.date, time: timeStr(e.ts), meal: e.meal, name: e.name, brand: e.brand, amount: r1(e.qty), unit: e.unit === 'serving' ? (e.servingLabel || 'serving') : 'g', grams: r0(e.grams),
    calories: r0(e.n.cal), protein_g: r1(e.n.p), carbs_g: r1(e.n.c), fat_g: r1(e.n.f), fiber_g: r1(e.n.fib), sodium_mg: r0(e.n.na), notes: e.photoId ? 'has photo' : '', restore_data: J({ ...e, photoId: null }) });
  for (const e of d.exercise.sort((a, b) => a.ts - b.ts)) add({ type: 'exercise', id: e.id, profile: pname(e.profileId), date: e.date, time: timeStr(e.ts), exercise_type: e.type, minutes: e.minutes, calories_burned: e.calories, avg_hr: e.avgHr, elevation_ft: e.elevFt, notes: e.notes, restore_data: J(e) });
  for (const w of d.weight.sort((a, b) => a.ts - b.ts)) add({ type: 'weight', id: w.id, profile: pname(w.profileId), date: w.date, time: timeStr(w.ts), weight_lb: w.lb, morning: w.morning ? 'yes' : 'no', restore_data: J(w) });
  for (const w of d.water.sort((a, b) => a.ts - b.ts)) add({ type: 'water', id: w.id, profile: pname(w.profileId), date: w.date, time: timeStr(w.ts), water_oz: w.oz, restore_data: J(w) });
  return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const blobToDataUrl = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
async function buildJson() {
  const d = await collectAll();
  d.photos = await Promise.all((await DB.all('photos')).map(async ph => ({ ...ph, blob: undefined, dataUrl: await blobToDataUrl(ph.blob) })));
  return JSON.stringify({ app: 'fittrack', version: 2, exported: new Date().toISOString(), data: d });
}
async function saveFile(name, text, mime) {
  const file = new File([text], name, { type: mime });
  if (/iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function restore(file) {
  const text = await file.text();
  const STORE = { profile: 'profiles', food: 'foods', food_log: 'foodLog', exercise: 'exercise', weight: 'weight', water: 'water' };
  let n = 0, photos = 0;
  if (text.trim().startsWith('{')) {
    const j = JSON.parse(text);
    if (j.app !== 'fittrack') throw new Error('This is not a FitTrack backup.');
    const d = j.data;
    for (const s of ['profiles', 'foods', ...DB.LOG_STORES]) for (const r of d[s] || []) { await DB.put(s, r); n++; }
    for (const [k, v] of Object.entries(d.kv || {})) await DB.put('kv', v, k);
    for (const ph of d.photos || []) { const blob = await (await fetch(ph.dataUrl)).blob(); const { dataUrl, ...rest } = ph; await DB.put('photos', { ...rest, blob }); photos++; }
  } else {
    const rows = parseCsv(text);
    const head = rows.shift() || [];
    const ti = head.indexOf('type'), ri = head.indexOf('restore_data');
    if (ti < 0 || ri < 0) throw new Error('This CSV is not a FitTrack backup (missing the restore_data column).');
    for (const r of rows) {
      if (!r[ri]) continue;
      const val = JSON.parse(r[ri]);
      if (r[ti] === 'setting') await DB.put('kv', val, r[head.indexOf('id')]);
      else if (STORE[r[ti]]) { await DB.put(STORE[r[ti]], val); n++; }
    }
  }
  return { n, photos };
}

// ---------- Sheet (bottom drawer) ----------
let sheetCleanup = null, ignorePop = false;
function openSheet(html, { onClose } = {}) {
  let wrap = $('.sheet-wrap:not([style])');
  sheetCleanup?.(); sheetCleanup = onClose || null;
  if (wrap) { const sh = $('.sheet', wrap); const fresh = sh.cloneNode(false); fresh.innerHTML = `<div class="grab"></div>${html}`; sh.replaceWith(fresh); return fresh; }
  wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-bg" data-act="closeSheet"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  history.pushState({ sheet: 1 }, '');
  return $('.sheet', wrap);
}
function closeSheet(fromPop = false) {
  const w = $('.sheet-wrap:not([style])'); if (!w) return;
  sheetCleanup?.(); sheetCleanup = null;
  w.remove();
  if (!fromPop && history.state?.sheet) { ignorePop = true; history.back(); }
}
window.addEventListener('popstate', () => { if (ignorePop) { ignorePop = false; return; } closeSheet(true); });

let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>Undo</button>' : ''}`;
  t.hidden = false;
  if (undo) t.querySelector('button').onclick = () => { t.hidden = true; undo(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, undo ? 5000 : 2500);
}

// ---------- Global actions ----------
function setProfile(id) { state.pid = id; DB.put('kv', id, 'activeProfile'); }
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

const ACTIONS = {
  profile: b => { setProfile(b.dataset.id); render(); },
  day: b => { const step = state.view === 'recap' ? 7 : 1; const d = addDays(state.date, step * +b.dataset.d); state.date = d > todayStr() ? todayStr() : d; render(); },
  today: () => { state.date = todayStr(); render(); },
  go: b => { state.view = b.dataset.view; window.scrollTo(0, 0); render(); },
  closeSheet: () => closeSheet(),
  quickMenu: () => {
    const sh = openSheet(`<h3>Add</h3><div class="sub">${esc(prof().name)} · ${prettyDate(state.date)}</div><div class="menu-grid">
      <button data-s="food"><span>🔍</span>Search food</button><button data-s="scan"><span>▥</span>Scan barcode</button>
      <button data-s="ex"><span>🥾</span>Exercise</button><button data-s="weight"><span>⚖️</span>Weight</button>
      <button data-s="water"><span>💧</span>+16 oz water</button><button data-s="custom"><span>✏️</span>Custom food</button></div>`);
    sh.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-s]')?.dataset.s; if (!a) return;
      if (a === 'food') { closeSheet(); state.view = 'food'; state.q = ''; await render(); $('#q')?.focus(); }
      if (a === 'scan') openScanner();
      if (a === 'ex') openExercise();
      if (a === 'weight') { closeSheet(); state.view = 'weight'; await render(); $('#w-in')?.focus(); }
      if (a === 'water') { closeSheet(); ACTIONS.water({ dataset: { oz: 16 } }); }
      if (a === 'custom') openCustomFood();
    });
  },
  foodTab: b => { state.foodTab = b.dataset.tab; refreshFoodBody(); },
  openFood: b => { const x = tmpFoods.get(b.dataset.key); if (x) openAmount(x.food, { last: x.last }); },
  quickLog: b => quickLog(b.dataset.key),
  scan: () => openScanner(),
  newFood: () => openCustomFood(),
  newRecipe: () => openRecipe(),
  editEntry: async b => { const e = await DB.get('foodLog', b.dataset.id); if (e) openAmount({ ...foodFromEntry(e) }, { entry: e }); },
  water: async b => {
    const w = { id: uid(), profileId: state.pid, date: state.date, ts: Date.now(), oz: +b.dataset.oz };
    await DB.put('water', w); toast(`+${w.oz} oz water`, async () => { await DB.del('water', w.id); render(); }); render();
  },
  waterUndo: async () => {
    const list = (await DB.byDay('water', state.pid, state.date)).sort((a, b) => b.ts - a.ts);
    if (list[0]) { await DB.del('water', list[0].id); toast(`Removed ${list[0].oz} oz`); render(); }
  },
  newExercise: () => openExercise(),
  editExercise: async b => { const e = await DB.get('exercise', b.dataset.id); if (e) openExercise(e); },
  againExercise: async b => { const e = await DB.get('exercise', b.dataset.id); if (e) openExercise(e, { copy: true }); },
  wStep: b => { const i = $('#w-in'); i.value = r1(num(i.value) + num(b.dataset.d)); },
  saveWeight: async () => {
    const lb = num($('#w-in').value);
    if (!(lb > 30 && lb < 800)) { toast('Enter your weight in pounds.'); return; }
    await DB.put('weight', { id: uid(), profileId: state.pid, date: state.date, ts: Date.now(), lb, morning: $('#w-morn').checked });
    toast(`Saved ${r1(lb)} lb`); render();
  },
  editWeight: async b => { const w = await DB.get('weight', b.dataset.id); if (w) openWeight(w); },
  wRange: b => { state.weightRange = +b.dataset.d; render(); },
  photo: async b => { const ph = await DB.get('photos', b.dataset.id); viewPhoto(ph?.blob); },
  editProfile: b => openProfile(state.profiles.find(p => p.id === b.dataset.id)),
  addProfile: () => openProfile(),
  bumpPct: async b => { state.settings.bumpPct = +b.dataset.v; await DB.put('kv', state.settings, 'settings'); render(); },
  saveKey: async () => { state.settings.usdaKey = $('#usdaKey').value.trim(); usdaCache.clear(); await DB.put('kv', state.settings, 'settings'); toast(state.settings.usdaKey ? 'Key saved' : 'Using the demo key'); },
  exportCsv: async () => saveFile(`fittrack-${todayStr()}.csv`, await buildCsv(), 'text/csv'),
  exportFull: async () => saveFile(`fittrack-backup-${todayStr()}.json`, await buildJson(), 'application/json'),
  import: () => $('#importIn').click(),
  install: async () => { installPrompt?.prompt(); installPrompt = null; },
};

function bindGlobal() {
  document.addEventListener('click', ev => {
    const nav = ev.target.closest('#nav button');
    if (nav) { state.view = nav.dataset.view; window.scrollTo(0, 0); render(); return; }
    const b = ev.target.closest('[data-act]');
    if (!b || b.closest('.sheet') && b.dataset.act !== 'closeSheet' && !ACTIONS[b.dataset.act]) return;
    ev.preventDefault();
    ACTIONS[b.dataset.act]?.(b, ev);
  });
  document.addEventListener('change', async ev => {
    if (ev.target.id !== 'importIn') return;
    const f = ev.target.files?.[0]; if (!f) return;
    try {
      const { n, photos } = await restore(f);
      state.profiles = await DB.all('profiles');
      state.settings = { ...DEFAULT_SETTINGS, ...((await DB.get('kv', 'settings')) || {}) };
      toast(`Restored ${n} records${photos ? ` and ${photos} photos` : ''}`); render();
    } catch (e) { toast('Restore failed: ' + e.message); }
    ev.target.value = '';
  });
}

init();
