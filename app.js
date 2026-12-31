'use strict';
/* FitTrack: quick calorie + protein log, workouts, weight and water. Plain JavaScript, no build step.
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
  { k: 'Zone 2', i: '❤️', met: 6.0 }, { k: 'Ski', i: '⛷️', met: 7.0 },
];
const ELEV_TYPES = new Set(['Hike', 'Walk', 'Run', 'Bike', 'Ski']);
const exIcon = k => (EX_TYPES.find(t => t.k === k) || EX_TYPES[7]).i;

const DEFAULT_PROFILES = [
  { id: 'p1', name: 'Me', color: '#0d9488', goals: { calMin: 2000, calMax: 2300, protein: 180, carbsMax: 100, waterOz: 96 } },
  { id: 'p2', name: 'Son', color: '#6366f1', goals: { calMin: 2200, calMax: 2800, protein: 120, carbsMax: 300, waterOz: 80 } },
];
const DEFAULT_SETTINGS = { usdaKey: '', bumpPct: 50, restSec: 90 };

// Workout builder
const COMMON_LIFTS = ['Bench Press', 'Squat', 'Deadlift', 'Overhead Press', 'Barbell Row', 'Pull-ups', 'Lat Pulldown', 'Incline DB Press',
  'Romanian Deadlift', 'Leg Press', 'Lunges', 'Dumbbell Curl', 'Tricep Pushdown', 'Lateral Raise', 'Dips', 'Calf Raise', 'Plank'];
const STARTER_WORKOUTS = [
  { name: 'Push', exercises: [['Bench Press', 4, 8], ['Overhead Press', 3, 8], ['Incline DB Press', 3, 10], ['Lateral Raise', 3, 12], ['Tricep Pushdown', 3, 12]] },
  { name: 'Pull', exercises: [['Deadlift', 3, 5], ['Pull-ups', 3, 8], ['Barbell Row', 3, 8], ['Lat Pulldown', 3, 10], ['Dumbbell Curl', 3, 12]] },
  { name: 'Legs', exercises: [['Squat', 4, 6], ['Romanian Deadlift', 3, 8], ['Leg Press', 3, 10], ['Lunges', 3, 10], ['Calf Raise', 3, 15]] },
];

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
const weekStart = s => addDays(s, -((parseDay(s).getDay() + 6) % 7)); // weeks run Monday to Sunday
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
  foodTab: 'tiles', q: '', weightRange: 90, sessionId: null, planKey: null, planEx: null,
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
const VIEWS = { today: viewToday, week: viewWeek, train: viewTrain, weight: viewWeight, more: viewMore, family: viewFamily, session: viewSession,
  training: viewTraining, planWorkout: viewPlanWorkout,
  food: viewFood, // optional food search, reached from More
  recap: viewWeek, exercise: viewTrain }; // old names
const NAV_OF = { recap: 'week', family: 'week', food: 'more', session: 'train', exercise: 'train', planWorkout: 'training' };

async function render() {
  const tok = ++renderTok;
  renderHeader();
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === (NAV_OF[state.view] || state.view)));
  $('#fab').hidden = ['more', 'family', 'session', 'planWorkout'].includes(state.view);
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
  const showDate = ['today', 'food', 'train', 'training', 'exercise', 'week', 'recap'].includes(state.view);
  const db = $('#datebar');
  db.classList.toggle('hide', !showDate);
  if (!showDate) return;
  const isWeek = state.view === 'week' || state.view === 'recap';
  const ws = weekStart(state.date);
  const label = isWeek
    ? (ws === weekStart(todayStr()) ? 'This week' : `${shortDate(ws)} – ${shortDate(addDays(ws, 6))}`)
    : prettyDate(state.date);
  const isToday = isWeek ? ws >= weekStart(todayStr()) : state.date >= todayStr();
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
  const [foods, ex, water, lifts] = await Promise.all([DB.byDay('foodLog', pid, date), DB.byDay('exercise', pid, date), DB.byDay('water', pid, date), DB.byDay('lifts', pid, date)]);
  const t = sumN(foods);
  const burned = ex.reduce((a, e) => a + (e.calories || 0), 0);
  const minutes = ex.reduce((a, e) => a + (e.minutes || 0), 0);
  const oz = water.reduce((a, w) => a + (w.oz || 0), 0);
  const bump = Math.round((burned * (state.settings.bumpPct ?? 50) / 100) / 10) * 10;
  return { foods, ex, water, lifts, t, burned, minutes, oz, bump };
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
                  : ['👋', 'Nothing logged yet today. Type your first calories above.'];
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
// Food is just calories + protein typed in by hand. Old entries from food search still show and count.
async function viewToday() {
  const p = prof();
  const s = await daySummary(p.id, state.date);
  const g = goalsFor(p, s.bump);
  const pByDay = await proteinByDay(p.id);
  const ps = streaks(pByDay, p.goals.protein);
  const [ci, ct] = coachLine(p, s, g, ps.current);
  const { t } = s;
  const left = g.calMax - t.cal;
  const calCls = t.cal > g.calMax ? 'over' : t.cal >= g.calMin ? 'good' : '';
  const protLeft = Math.max(0, g.protein - t.p);
  const chips = await quickChips(p.id);
  const plan = await getPlan(p.id);
  const planCard = plan ? await dayWorkoutCard(plan, state.date) : '';

  const entries = [...s.foods].sort((a, b) => a.ts - b.ts);
  const rows = [];
  for (const e of entries) {
    let img = '';
    if (e.photoId) { const ph = await DB.get('photos', e.photoId); if (ph?.blob) { const u = URL.createObjectURL(ph.blob); objectUrls.push(u); img = `<img class="thumb" src="${u}" alt="">`; } }
    rows.push(`<div class="row" data-act="editEntry" data-id="${e.id}">${img}
      <div class="row-main"><div class="row-title">${esc(entryName(e))}</div><div class="row-sub">${timeStr(e.ts)}${e.source === 'quick' ? '' : ' · ' + esc(amountText(e))}</div></div>
      <div class="row-val">${fmt(e.n.cal)}<span class="muted small"> cal</span><div class="pval">${r0(e.n.p)} g</div></div></div>`);
  }

  const training = [
    ...s.lifts.map(l => `<div class="row" data-act="openSession" data-id="${l.id}"><span style="font-size:24px">🏋️</span>
      <div class="row-main"><div class="row-title">${esc(l.name)}${l.finishedAt ? '' : ' <span class="bump">in progress</span>'}</div><div class="row-sub">${liftSummary(l)}</div></div><span class="muted">›</span></div>`),
    ...s.ex.map(e => `<div class="row" data-act="editExercise" data-id="${e.id}"><span style="font-size:24px">${exIcon(e.type)}</span>
      <div class="row-main"><div class="row-title">${esc(e.type)} · ${r0(e.minutes)} min</div><div class="row-sub">${exSub(e)}</div></div>
      <div class="row-val">${fmt(e.calories)} cal</div></div>`),
  ].join('');

  const waterGoal = p.goals.waterOz || 0;
  return `
  <div class="card hero">
    <div class="row-flex"><div class="grow">
      <div class="big ${left < 0 ? 'bad' : ''}">${fmt(Math.abs(left))}</div>
      <div class="muted small">${left < 0 ? 'calories over' : 'calories left'} · goal ${fmt(g.calMin)}–${fmt(g.calMax)}${s.bump ? `<span class="bump">+${s.bump} workout</span>` : ''}</div></div>
      <div class="hero-side"><div class="big2 ${protLeft ? '' : 'good'}">${protLeft ? r0(protLeft) + ' g' : '✓'}</div><div class="muted small">${protLeft ? 'protein to go' : 'protein hit'}</div></div></div>
    <div class="goal-line"><span>Eaten ${fmt(t.cal)} cal</span><span class="muted">${t.cal >= g.calMin && t.cal <= g.calMax ? 'In range ✓' : t.cal < g.calMin ? `${fmt(g.calMin - t.cal)} to reach ${fmt(g.calMin)}` : ''}</span></div>
    ${bar(t.cal, g.calMax, calCls, (g.calMin / g.calMax) * 100)}
    <div class="goal-line"><span>Protein ${r0(t.p)} g</span><span class="muted">goal ${g.protein} g</span></div>
    ${bar(t.p, g.protein, t.p >= g.protein ? 'good' : '')}
  </div>

  <form class="card qa" id="qa" autocomplete="off">
    <div class="qa-row">
      <label><span>Calories</span><input id="qa-cal" inputmode="numeric" enterkeyhint="next" placeholder="0"></label>
      <label><span>Protein g</span><input id="qa-p" inputmode="numeric" enterkeyhint="done" placeholder="0"></label>
      <button class="btn primary qa-add" type="submit" aria-label="Add">Add</button>
    </div>
    <input class="inp qa-name" id="qa-name" placeholder="What was it? (optional)" enterkeyhint="done" maxlength="40">
    ${chips.length ? `<div class="hscroll qa-chips">${chips.map(c => `<button type="button" class="tile" data-act="chipLog" data-name="${esc(c.name)}" data-cal="${c.cal}" data-p="${c.p}"><b>${esc(c.name)}</b><span>${fmt(c.cal)} cal · ${r0(c.p)} g</span></button>`).join('')}</div>` : ''}
  </form>
  ${planCard}
  <div class="coach"><span>${ci}</span><span>${esc(ct)}</span></div>
  ${iosNotInstalled() ? `<div class="card warn-card small"><b>📲 Add FitTrack to your Home Screen</b><br>On iPhone, Safari can erase this app's saved data (food, workouts, weights) if the page isn't opened for a week. The Home Screen app keeps it. Tap the Share button, then <b>Add to Home Screen</b>. Before you switch, use More → Full backup, then restore it in the Home Screen app, because the two keep separate data.</div>` : ''}

  <h2>${state.date === todayStr() ? 'Today' : prettyDate(state.date)} · ${fmt(t.cal)} cal · ${r0(t.p)} g protein</h2>
  ${rows.length ? `<div class="list">${rows.join('')}</div>` : `<div class="card empty">Nothing logged ${state.date === todayStr() ? 'yet today' : 'this day'}. Type calories and protein above and tap Add.</div>`}

  <div class="card">
    <div class="row-flex"><div class="grow"><b>💧 Water</b></div><div class="muted">${r0(s.oz)} / ${waterGoal} oz</div></div>
    <div class="spacer"></div>${bar(s.oz, waterGoal, s.oz >= waterGoal ? 'good' : '')}
    <div class="water-btns"><button class="btn" data-act="water" data-oz="8">+8 oz</button><button class="btn" data-act="water" data-oz="16">+16 oz</button>
      <button class="btn" data-act="water" data-oz="24">+24 oz</button><button class="btn" data-act="waterUndo" aria-label="Undo">↶</button></div>
  </div>

  ${training ? `<h2>Training</h2><div class="list">${training}</div>` : ''}
  <div class="btn-row"><button class="btn" data-act="go" data-view="week">📅 This week</button><button class="btn" data-act="go" data-view="train">🏋️ Workouts</button></div>`;
}
afterRender.today = () => {
  const f = $('#qa'); if (!f) return;
  const cal = $('#qa-cal'), pr = $('#qa-p');
  cal.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); pr.focus(); } });
  f.addEventListener('submit', e => { e.preventDefault(); quickAdd(); });
};
const iosNotInstalled = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
const entryName = e => e.name || 'Quick add';
// "250+180" in a box adds up, handy when copying numbers off two labels.
const sumExpr = v => String(v || '').split('+').reduce((a, x) => a + num(x), 0);
async function addQuickEntry(name, cal, p) {
  const e = {
    id: uid(), profileId: state.pid, date: state.date, ts: Date.now(), meal: guessMeal(),
    name: name || '', brand: '', source: 'quick', unit: 'quick', qty: 1, grams: 0,
    n: { ...zeroN(), cal, p },
  };
  await DB.put('foodLog', e);
  navigator.vibrate?.(20);
  toast(`Added ${fmt(cal)} cal · ${r0(p)} g protein`, async () => { await DB.del('foodLog', e.id); render(); });
  render();
}
async function quickAdd() {
  const cal = sumExpr($('#qa-cal').value), p = sumExpr($('#qa-p').value);
  if (!(cal > 0) && !(p > 0)) { toast('Type calories (and protein) first.'); $('#qa-cal').focus(); return; }
  await addQuickEntry($('#qa-name').value.trim(), r0(cal), r0(p));
}
// Named quick entries you've typed before become one-tap chips, most used first.
async function quickChips(pid, limit = 10) {
  const since = addDays(todayStr(), -120);
  const all = (await DB.byProfile('foodLog', pid)).filter(e => e.source === 'quick' && e.name && e.date >= since).sort((a, b) => b.ts - a.ts);
  const m = new Map();
  for (const e of all) {
    const k = e.name.toLowerCase();
    if (!m.has(k)) m.set(k, { name: e.name, cal: r0(e.n.cal), p: r0(e.n.p), count: 0, ts: e.ts });
    m.get(k).count++;
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.ts - a.ts).slice(0, limit);
}
function openQuickEntry(e) {
  const sh = openSheet(`<h3>Edit entry</h3><div class="sub">${prettyDate(e.date)} · ${timeStr(e.ts)}</div>
    <div class="grid2"><label class="f"><span>Calories</span><input class="inp big-inp" id="qe-cal" inputmode="numeric" value="${r0(e.n.cal)}"></label>
      <label class="f"><span>Protein (g)</span><input class="inp big-inp" id="qe-p" inputmode="numeric" value="${r0(e.n.p)}"></label></div>
    <label class="f"><span>Name (optional)</span><input class="inp" id="qe-name" value="${esc(e.name || '')}" maxlength="40"></label>
    <div class="sheet-actions"><div class="btn-row"><button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button><button class="btn primary" data-s="save">Save</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-s]')?.dataset.s;
    if (a === 'del') { await DB.del('foodLog', e.id); closeSheet(); toast('Entry deleted', async () => { await DB.put('foodLog', e); render(); }); render(); }
    if (a === 'save') {
      await DB.put('foodLog', { ...e, name: $('#qe-name', sh).value.trim(), n: { ...zeroN(), ...e.n, cal: r0(sumExpr($('#qe-cal', sh).value)), p: r0(sumExpr($('#qe-p', sh).value)) } });
      closeSheet(); toast('Saved'); render();
    }
  });
}

function exSub(e) {
  const bits = [];
  if (e.avgHr) bits.push(`♥ ${r0(e.avgHr)} bpm`);
  if (e.miles) bits.push(`${r1(e.miles)} mi`);
  if (e.elevFt) bits.push(`⛰ ${fmt(e.elevFt)} ft`);
  if (e.packLb) bits.push(`🎒 ${r1(e.packLb)} lb`);
  if (e.notes) bits.push(esc(e.notes));
  return bits.join(' · ') || prettyDate(e.date);
}

// ---------- Foods: lookups, recents, tiles ----------
function foodFromEntry(e) {
  return { id: e.foodId || ('entry:' + e.id), name: e.name, brand: e.brand, per100: e.per100, servingG: e.servingG, servingLabel: e.servingLabel, source: e.source };
}
async function recentFoods(pid, limit = 30) {
  const all = (await DB.byProfile('foodLog', pid)).filter(e => e.per100).sort((a, b) => b.ts - a.ts);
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
  const all = (await DB.byProfile('foodLog', pid)).filter(e => e.per100 && e.date >= since).sort((a, b) => b.ts - a.ts);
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
  return `<p class="muted small" style="margin:4px 4px 10px">Optional extra. Most days, just type calories and protein on the Today screen. <a href="#" data-act="go" data-view="today">Back to Today</a></p>
    <div class="search"><input id="q" type="search" placeholder="Search foods…" enterkeyhint="search" autocomplete="off" value="${esc(state.q)}">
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

// ---------- TRAIN: workout builder, lift tracking, cardio ----------
// workouts store: { id, profileId, name, exercises: [{ name, sets, reps, lb }] }   (a saved plan)
// lifts store:    { id, profileId, date, ts, startedAt, finishedAt, workoutId, name, exercises: [{ name, sets: [{ lb, reps, done }] }] }
const liftKey = n => String(n || '').trim().toLowerCase();
const e1rm = s => s.u ? (s.lb > 0 ? s.lb : s.reps || 0) : s.reps > 0 ? (s.lb > 0 ? s.lb * (1 + (s.reps - 1) / 30) : s.reps) : 0; // estimated 1-rep max (reps for bodyweight moves, weight or time for holds and carries)
const setText = s => s.u ? `${s.lb > 0 ? r1(s.lb) + ' lb × ' : ''}${r0(s.reps)} ${s.u}` : s.lb > 0 ? `${r1(s.lb)}×${r0(s.reps)}` : `${r0(s.reps)} reps`;
const doneSets = x => x.sets.filter(s => s.done && s.reps > 0);
function liftSummary(l) {
  const sets = l.exercises.reduce((a, x) => a + doneSets(x).length, 0);
  const vol = l.exercises.reduce((a, x) => a + doneSets(x).reduce((b, s) => b + (s.u ? 0 : (s.lb || 0) * s.reps), 0), 0);
  const mins = l.finishedAt ? Math.max(1, Math.round((l.finishedAt - l.startedAt) / 60000)) : null;
  const n = l.exercises.length;
  return [`${n} exercise${n === 1 ? '' : 's'}`, `${sets} set${sets === 1 ? '' : 's'}`, vol ? `${fmt(vol)} lb lifted` : '', mins ? `${mins} min` : ''].filter(Boolean).join(' · ');
}
async function myWorkouts(pid) { return (await DB.all('workouts')).filter(w => w.profileId === pid).sort((a, b) => (b.lastDone || 0) - (a.lastDone || 0) || a.name.localeCompare(b.name)); }
async function myLifts(pid) { return (await DB.byProfile('lifts', pid)).sort((a, b) => b.ts - a.ts); }
// Every past session of one exercise, newest first: [{ date, sets }]
function exerciseHistory(lifts, name, skipId) {
  const k = liftKey(name), out = [];
  for (const l of lifts) {
    if (l.id === skipId) continue;
    for (const x of l.exercises) if (liftKey(x.name) === k) { const sets = doneSets(x); if (sets.length) out.push({ date: l.date, sets, lid: l.id, easy: l.easy, deload: l.deload }); }
  }
  return out;
}
const bestSet = sets => sets.reduce((b, s) => (e1rm(s) > e1rm(b || {}) ? s : b), null);

async function viewTrain() {
  const p = prof();
  const [plans, lifts, s, allPlans, allLifts] = await Promise.all([myWorkouts(p.id), myLifts(p.id), daySummary(p.id, state.date), DB.all('workouts'), DB.all('lifts')]);
  // Workouts are saved per person. If this person has none but someone else on this phone does, point it out.
  const others = state.profiles.filter(o => o.id !== p.id).map(o => ({ o, n: allPlans.filter(w => w.profileId === o.id).length, l: allLifts.filter(l => l.profileId === o.id).length })).filter(x => x.n || x.l);
  const elsewhere = !plans.length && !lifts.length && others.length ? `<div class="card warn-card">
      <b>Looking for your workouts?</b>
      <p class="small" style="margin:6px 0 10px">${others.map(x => `${x.n} workout${x.n === 1 ? '' : 's'}${x.l ? ` and ${x.l} logged session${x.l === 1 ? '' : 's'}` : ''} ${x.n === 1 && !x.l ? 'is' : 'are'} saved under <b>${esc(x.o.name)}</b>`).join('; ')}. Each person's workouts are kept separate (tap the name at the top to switch).</p>
      <div class="btn-row">${others.map(x => `<button class="btn" data-act="profile" data-id="${x.o.id}">Switch to ${esc(x.o.name)}</button><button class="btn primary" data-act="moveWorkouts" data-from="${x.o.id}">Move to ${esc(p.name)}</button>`).join('')}</div>
    </div>` : '';
  const active = lifts.find(l => !l.finishedAt);
  const done = lifts.filter(l => l.finishedAt);
  const wk = weekStart(todayStr());
  const thisWeek = done.filter(l => l.date >= wk).length;

  // Personal bests per exercise
  const prs = new Map();
  for (const l of done) for (const x of l.exercises) {
    const b = bestSet(doneSets(x)); if (!b) continue;
    const k = liftKey(x.name), cur = prs.get(k);
    if (!cur) prs.set(k, { name: x.name, best: b, last: l.date, count: 1 });
    else { cur.count++; if (e1rm(b) > e1rm(cur.best)) cur.best = b; if (l.date > cur.last) cur.last = l.date; }
  }
  const prList = [...prs.values()].sort((a, b) => b.last.localeCompare(a.last) || b.count - a.count);

  const all = (await DB.byProfile('exercise', p.id)).sort((a, b) => b.ts - a.ts);
  const seen = new Set(), recent = [];
  for (const e of all) { const k = e.type + '|' + e.minutes; if (seen.has(k)) continue; seen.add(k); recent.push(e); if (recent.length >= 4) break; }
  const cardioRows = s.ex.map(e => `<div class="row" data-act="editExercise" data-id="${e.id}"><span style="font-size:24px">${exIcon(e.type)}</span>
    <div class="row-main"><div class="row-title">${esc(e.type)} · ${r0(e.minutes)} min</div><div class="row-sub">${exSub(e)}</div></div><div class="row-val">${fmt(e.calories)} cal</div></div>`).join('');

  return `
    ${active ? `<div class="card resume" data-act="openSession" data-id="${active.id}"><div class="row-flex"><span style="font-size:28px">⏱️</span>
      <div class="grow"><b>${esc(active.name)} in progress</b><div class="muted small">Started ${timeStr(active.startedAt)} · ${liftSummary(active)}</div></div><span class="btn primary" style="height:44px">Resume</span></div></div>` : ''}
    <div class="coach"><span>🏋️</span><span>${thisWeek ? `${thisWeek} workout${thisWeek > 1 ? 's' : ''} done this week. Keep it rolling!` : plans.length ? 'Pick a workout and hit Start.' : 'Build a workout once, then just tap Start each time.'}</span></div>
    ${elsewhere}
    <h2>My workouts</h2>
    ${plans.length ? `<div class="list">${plans.map(w => `<div class="row" data-act="editPlan" data-id="${w.id}">
      <div class="row-main"><div class="row-title">${esc(w.name)}</div><div class="row-sub">${w.exercises.map(x => esc(x.name)).join(', ') || 'No exercises yet'}</div>
      <div class="row-sub">${w.lastDone ? 'Last done ' + prettyDate(ymd(new Date(w.lastDone))).toLowerCase() : 'Not done yet'}</div></div>
      <button class="btn primary start" data-act="startPlan" data-id="${w.id}">Start</button></div>`).join('')}</div>`
      : `<div class="card empty">No workouts yet.<div class="spacer"></div><button class="btn" data-act="starterPlans">Add Push / Pull / Legs to start</button></div>`}
    <div class="btn-row"><button class="btn" data-act="newPlan">＋ Build workout</button><button class="btn" data-act="startEmpty">⚡ Quick start</button></div>

    ${prList.length ? `<h2>My lifts</h2><div class="list">${prList.slice(0, 20).map(x => `<div class="row" data-act="liftHistory" data-name="${esc(x.name)}">
      <div class="row-main"><div class="row-title">${esc(x.name)}</div><div class="row-sub">Best ${setText(x.best)} · ${x.count} session${x.count > 1 ? 's' : ''} · last ${prettyDate(x.last).toLowerCase()}</div></div><span class="muted">›</span></div>`).join('')}</div>` : ''}

    ${done.length ? `<h2>Recent workouts</h2><div class="list">${done.slice(0, 10).map(l => `<div class="row" data-act="openSession" data-id="${l.id}">
      <div class="row-main"><div class="row-title">${esc(l.name)}</div><div class="row-sub">${prettyDate(l.date)} · ${liftSummary(l)}</div></div><span class="muted">›</span></div>`).join('')}</div>` : ''}

    <h2>Cardio · ${prettyDate(state.date)}</h2>
    ${cardioRows ? `<div class="list">${cardioRows}</div>` : ''}
    <button class="btn block" data-act="newExercise">🥾 Log cardio (hike, walk, run…)</button>
    ${recent.length ? `<div class="spacer"></div><div class="chips">${recent.map(e => `<button class="chip" data-act="againExercise" data-id="${e.id}">${exIcon(e.type)} ${esc(e.type)} ${r0(e.minutes)} min</button>`).join('')}</div>` : ''}
    <p class="muted small center">Cardio adds ${state.settings.bumpPct}% of calories burned to that day's calorie goal. Change it in More.</p>`;
}

// ----- Workout plan builder -----
async function openPlan(plan = null) {
  const lifts = await myLifts(state.pid);
  const known = [...new Set([...lifts.flatMap(l => l.exercises.map(x => x.name)), ...COMMON_LIFTS])];
  let items = plan ? plan.exercises.map(x => ({ ...x })) : [];
  const sh = openSheet(`
    <h3>${plan ? 'Edit workout' : 'Build a workout'}</h3><div class="sub">Name it, add exercises, set your usual sets × reps.</div>
    <label class="f"><span>Workout name</span><input class="inp" id="pl-name" value="${esc(plan?.name || '')}" placeholder="e.g. Upper body A" maxlength="40"></label>
    <div id="pl-items"></div>
    <div class="row-flex" style="margin:8px 0"><input class="inp grow" id="pl-new" list="pl-known" placeholder="Add exercise…" enterkeyhint="done" maxlength="40"><button class="btn primary" data-s="add" style="flex:none">Add</button></div>
    <datalist id="pl-known">${known.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="chips small-chips">${COMMON_LIFTS.map(n => `<button class="chip" data-s="pick" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>
    <div class="sheet-actions"><div class="btn-row">
      ${plan ? `<button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button>` : ''}
      <button class="btn primary" data-s="save">Save workout</button></div></div>`);
  const draw = () => {
    $('#pl-items', sh).innerHTML = items.length ? `<div class="list">${items.map((x, i) => `<div class="row plan-row">
      <div class="row-main"><div class="row-title">${esc(x.name)}</div></div>
      <input class="inp mini-inp" inputmode="numeric" data-i="${i}" data-k="sets" value="${x.sets}" aria-label="Sets"><span class="muted">×</span>
      <input class="inp mini-inp" inputmode="numeric" data-i="${i}" data-k="reps" value="${x.reps}" aria-label="Reps">
      <button class="icon-btn" data-s="up" data-i="${i}" aria-label="Move up">↑</button>
      <button class="icon-btn bad" data-s="rm" data-i="${i}" aria-label="Remove">×</button></div>`).join('')}</div>
      <p class="muted small" style="margin-top:-6px">Sets × reps. Weights are filled in from last time when you start.</p>` : `<p class="muted small">No exercises yet. Tap one below or type your own.</p>`;
  };
  const add = n => { n = String(n || '').trim(); if (!n) return; items.push({ name: n, sets: 3, reps: 10 }); draw(); };
  sh.addEventListener('input', ev => { const i = ev.target.dataset.i; if (i != null) items[+i][ev.target.dataset.k] = r0(num(ev.target.value)); });
  $('#pl-new', sh).addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); add(ev.target.value); ev.target.value = ''; } });
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'add') { add($('#pl-new', sh).value); $('#pl-new', sh).value = ''; }
    else if (a === 'pick') add(b.dataset.n);
    else if (a === 'rm') { items.splice(+b.dataset.i, 1); draw(); }
    else if (a === 'up') { const i = +b.dataset.i; if (i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); } }
    else if (a === 'del') { await DB.del('workouts', plan.id); closeSheet(); toast('Workout deleted', async () => { await DB.put('workouts', plan); render(); }); render(); }
    else if (a === 'save') {
      const name = $('#pl-name', sh).value.trim();
      if (!name) { toast('Give the workout a name.'); $('#pl-name', sh).focus(); return; }
      if (!items.length) { toast('Add at least one exercise.'); return; }
      await DB.put('workouts', { ...(plan || {}), id: plan?.id || 'w:' + uid(), profileId: plan?.profileId || state.pid, name, exercises: items.map(x => ({ name: x.name, sets: Math.max(1, x.sets || 1), reps: x.reps || 0 })) });
      closeSheet(); toast('Workout saved'); render();
    }
  });
  draw();
}
async function addStarterPlans() {
  for (const w of STARTER_WORKOUTS) await DB.put('workouts', { id: 'w:' + uid(), profileId: state.pid, name: w.name, exercises: w.exercises.map(([name, sets, reps]) => ({ name, sets, reps })) });
  toast('Added Push, Pull and Legs. Tap one to change it.'); render();
}

// ----- Doing a workout -----
async function startWorkout(plan = null) {
  const lifts = await myLifts(state.pid);
  const active = lifts.find(l => !l.finishedAt);
  if (active) { toast('Finish or discard the workout in progress first.'); return openSession(active.id); }
  const now = Date.now();
  const l = {
    id: uid(), profileId: state.pid, date: state.date, ts: now, startedAt: now, finishedAt: null, workoutId: plan?.id || null,
    name: plan?.name || 'Workout',
    exercises: (plan?.exercises || []).map(x => ({ name: x.name, target: { sets: x.sets, reps: x.reps }, sets: Array.from({ length: x.sets || 3 }, () => ({ lb: null, reps: null, done: false })) })),
  };
  await DB.put('lifts', l);
  openSession(l.id);
}
function openSession(id) { state.sessionId = id; state.view = 'session'; window.scrollTo(0, 0); render(); }
let curSession = null, saveTimer = null;
const saveSession = (now = false) => { clearTimeout(saveTimer); const l = curSession; if (!l) return; if (now) return DB.put('lifts', l); saveTimer = setTimeout(() => DB.put('lifts', l), 400); };

const sessionHome = l => (l?.planKey ? 'training' : 'train'); // the tab a session belongs to
async function viewSession() {
  const l = await DB.get('lifts', state.sessionId);
  if (!l) { state.view = 'train'; return viewTrain(); }
  curSession = l;
  const history = await myLifts(l.profileId);
  const ex = l.exercises.map((x, xi) => {
    const hist = exerciseHistory(history, x.name, l.id).filter(h => (h.sets[0].u || '') === (x.sets[0]?.u || ''));
    const prev = hist.find(h => !h.deload) || hist[0]; // after a deload week, go back to the normal weights
    const best = bestSet(hist.flatMap(h => h.sets));
    const step = l.planKey && !l.deload && !l.finishedAt ? nextStep(prev, x) : null;
    const add = step && x.bump ? { [x.bump]: step[x.bump] || 0 } : {};
    const rows = x.sets.map((s, si) => {
      const ph = prev?.sets[si] || prev?.sets.at(-1);
      const above = x.sets[si - 1];
      const phLb = ph?.lb ? (l.deload && !prev.deload ? deloadLb(ph.lb) : ph.lb + (add.lb || 0)) : above?.lb || '';
      const phReps = (ph?.reps && ph.reps + (add.reps || 0)) || x.target?.reps || above?.reps || '';
      return `<div class="set-row ${s.done ? 'done' : ''}" data-x="${xi}" data-si="${si}">
        <span class="set-n">${si + 1}</span>
        <input class="set-in" inputmode="decimal" data-f="lb" value="${s.lb ?? ''}" placeholder="${phLb}" aria-label="Weight in pounds"><span class="muted small">lb</span>
        <input class="set-in" inputmode="numeric" data-f="reps" value="${s.reps ?? ''}" placeholder="${phReps}" aria-label="${s.u === 'sec' ? 'Seconds' : s.u === 'yd' ? 'Yards' : 'Reps'}"><span class="muted small">${unitName(s.u)}</span>
        <button class="check" data-act="setDone" data-x="${xi}" data-si="${si}" aria-label="Done">✓</button></div>`;
    }).join('');
    return `<div class="card ex-card">
      <div class="row-flex"><div class="grow"><b class="ex-name">${esc(x.name)}</b>
        ${x.target?.text ? `<div class="small">${x.target.sets} × ${esc(x.target.text)}${x.note ? ` · ${esc(x.note)}` : ''}</div>` : ''}
        <div class="muted small">${prev ? `Last time: ${prev.sets.map(setText).join(', ')}` : x.target && !x.target.text ? `Plan: ${x.target.sets} × ${x.target.reps}` : 'First time, nice!'}${best ? ` · Best ${setText(best)}` : ''}</div></div>
        ${x.planId ? demoLink(x) : ''}
        <button class="icon-btn" data-act="exMenu" data-x="${xi}" aria-label="Exercise options">⋯</button></div>
      ${step ? `<div class="step-up"><span class="small"><b>Felt easy last time.</b> Step up:</span>${step.reps ? `<button class="chip ${x.bump === 'reps' ? 'on' : ''}" data-act="planBump" data-x="${xi}" data-k="reps">+${step.reps} ${x.sets[0]?.u || 'rep'}</button>` : ''}${step.lb ? `<button class="chip ${x.bump === 'lb' ? 'on' : ''}" data-act="planBump" data-x="${xi}" data-k="lb">+${step.lb} lb</button>` : ''}</div>` : ''}
      <div class="sets">${rows}</div>
      <div class="btn-row" style="margin-top:8px"><button class="btn small-btn" data-act="addSet" data-x="${xi}">＋ Set</button>${x.sets.length > 1 ? `<button class="btn small-btn" data-act="rmSet" data-x="${xi}">− Set</button>` : ''}</div>
    </div>`;
  }).join('');
  const mins = Math.max(0, Math.round(((l.finishedAt || Date.now()) - l.startedAt) / 60000));
  return `
    <div class="card session-head">
      <div class="row-flex"><button class="icon-btn" data-act="go" data-view="${sessionHome(l)}" aria-label="Back">‹</button>
        <input class="inp grow sess-name" id="sess-name" value="${esc(l.name)}" maxlength="40" aria-label="Workout name">
        <div class="muted small" style="text-align:right;min-width:64px">${prettyDate(l.date)}<br>${l.finishedAt ? `${mins} min` : `<span id="sess-clock">${mins} min</span>`}</div></div>
    </div>
    ${l.deload ? `<div class="card deload">${DELOAD_TEXT}</div>` : ''}
    ${ex || `<div class="card empty">Add your first exercise below.</div>`}
    <button class="btn block" data-act="addExercise">＋ Add exercise${l.planKey ? ' (just today)' : ''}</button>
    <div class="spacer"></div>
    ${l.planKey ? `<button class="easy ${l.easy ? 'on' : ''}" id="easy" data-act="planEasy" aria-pressed="${!!l.easy}"><span class="grow">Every set felt easy<br><span class="small">2+ reps left in the tank</span></span><i></i></button>` : ''}
    ${l.finishedAt
      ? `<div class="btn-row"><button class="btn danger" data-act="deleteSession" style="flex:0 0 auto">Delete</button><button class="btn primary" data-act="go" data-view="${sessionHome(l)}">Done</button></div>`
      : `<button class="btn primary block big-btn" data-act="finishSession">Finish workout 🎉</button><div class="spacer"></div><button class="btn danger block" data-act="deleteSession">Discard workout</button>`}
    <p class="muted small center">Tap ✓ when a set is done. Empty boxes use last time's numbers (shown in grey).</p>`;
}
afterRender.session = () => {
  const l = curSession; if (!l) return;
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === sessionHome(l)));
  $('#sess-name')?.addEventListener('input', ev => { l.name = ev.target.value; saveSession(); });
  $('#main').oninput = ev => {
    const inp = ev.target.closest('.set-in'); if (!inp || !curSession) return;
    const row = inp.closest('.set-row'); const s = l.exercises[+row.dataset.x].sets[+row.dataset.si];
    s[inp.dataset.f] = inp.value === '' ? null : num(inp.value);
    saveSession();
  };
  $$('.set-in').forEach(i => i.addEventListener('focus', () => i.select()));
  const clock = $('#sess-clock');
  if (clock) { const tick = () => { if (!document.body.contains(clock)) return; clock.textContent = `${Math.round((Date.now() - l.startedAt) / 60000)} min`; setTimeout(tick, 15000); }; setTimeout(tick, 15000); }
};
function toggleSetDone(xi, si) {
  const l = curSession; const s = l.exercises[xi].sets[si];
  const row = $(`.set-row[data-x="${xi}"][data-si="${si}"]`);
  if (!s.done) {
    // Empty boxes take last time's numbers, or the set above if this is a new exercise.
    const [lbIn, repsIn] = $$('.set-in', row);
    const above = l.exercises[xi].sets[si - 1];
    const lbFill = lbIn.placeholder || above?.lb, repsFill = repsIn.placeholder || above?.reps;
    if (s.lb == null && lbFill) { s.lb = num(lbFill); lbIn.value = s.lb; }
    if (s.reps == null && repsFill) { s.reps = num(repsFill); repsIn.value = s.reps; }
    if (!(s.reps > 0)) { toast(`Type the ${s.u === 'sec' ? 'seconds' : s.u === 'yd' ? 'yards' : 'reps'} first.`); repsIn.focus(); return; }
    s.done = true; navigator.vibrate?.(30);
    if (!l.finishedAt) startRest();
  } else s.done = false;
  row.classList.toggle('done', s.done);
  saveSession();
}
let restTimer = null;
function startRest() {
  const sec = state.settings.restSec ?? 90; if (!sec) return;
  const end = Date.now() + sec * 1000;
  let el = $('#rest');
  if (!el) { el = document.createElement('button'); el.id = 'rest'; el.className = 'rest'; el.onclick = stopRest; document.body.appendChild(el); }
  clearInterval(restTimer);
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    if (left <= 0) { el.textContent = 'Rest done. Next set! 💪'; el.classList.add('go'); navigator.vibrate?.([120, 80, 120]); clearInterval(restTimer); setTimeout(stopRest, 4000); return; }
    el.classList.remove('go');
    el.textContent = `Rest ${Math.floor(left / 60)}:${z2(left % 60)} · tap to skip`;
  };
  tick(); restTimer = setInterval(tick, 500);
}
function stopRest() { clearInterval(restTimer); $('#rest')?.remove(); }

async function pickExercise() {
  const lifts = await myLifts(state.pid);
  const known = [...new Set([...lifts.flatMap(l => l.exercises.map(x => x.name)), ...COMMON_LIFTS])];
  const sh = openSheet(`<h3>Add exercise</h3><div class="sub">Pick one or type your own.</div>
    <div class="row-flex" style="margin-bottom:10px"><input class="inp grow" id="px-new" placeholder="Exercise name" enterkeyhint="done" maxlength="40"><button class="btn primary" data-s="add" style="flex:none">Add</button></div>
    <div class="chips small-chips">${known.map(n => `<button class="chip" data-s="pick" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>`);
  const add = async n => {
    n = String(n || '').trim(); if (!n) return;
    curSession.exercises.push({ name: n, sets: Array.from({ length: 3 }, () => ({ lb: null, reps: null, done: false })) });
    await saveSession(true); closeSheet(); render();
  };
  $('#px-new', sh).addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); add(ev.target.value); } });
  sh.addEventListener('click', ev => { const b = ev.target.closest('[data-s]'); if (!b) return; add(b.dataset.s === 'add' ? $('#px-new', sh).value : b.dataset.n); });
}
function exerciseMenu(xi) {
  const l = curSession, x = l.exercises[xi];
  const sh = openSheet(`<h3>${esc(x.name)}</h3><div class="sub">Exercise options</div>
    <label class="f"><span>Rename</span><input class="inp" id="em-name" value="${esc(x.name)}" maxlength="40"></label>
    <div class="btn-row">${xi > 0 ? '<button class="btn" data-s="up">↑ Move up</button>' : ''}<button class="btn" data-s="hist">📈 History</button>${l.planKey && x.planId && !l.finishedAt ? '<button class="btn" data-s="plan">✎ Edit plan / swap</button>' : ''}</div>
    <div class="sheet-actions"><div class="btn-row"><button class="btn danger" data-s="rm" style="flex:0 0 auto">Remove</button><button class="btn primary" data-s="save">Save</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-s]')?.dataset.s; if (!a) return;
    if (a === 'hist') return liftHistory(x.name);
    if (a === 'plan') return openPlanExercise(l.planKey, x.planId, x);
    if (a === 'up') [l.exercises[xi - 1], l.exercises[xi]] = [l.exercises[xi], l.exercises[xi - 1]];
    if (a === 'rm') l.exercises.splice(xi, 1);
    if (a === 'save') x.name = $('#em-name', sh).value.trim() || x.name;
    await saveSession(true); closeSheet(); render();
  });
}
async function finishSession() {
  const l = curSession;
  // Sets with reps typed in count as done even if ✓ wasn't tapped. Empty sets are dropped.
  for (const x of l.exercises) {
    for (const s of x.sets) if (!s.done && s.reps > 0) s.done = true;
    x.sets = x.sets.filter(s => s.done);
  }
  l.exercises = l.exercises.filter(x => x.sets.length);
  if (!l.exercises.length) { toast('Log at least one set first (or discard the workout).'); return render(); }
  l.finishedAt = Date.now();
  await saveSession(true);
  stopRest();
  // Personal records
  const history = await myLifts(l.profileId);
  const prs = [];
  for (const x of l.exercises) {
    const prev = bestSet(exerciseHistory(history, x.name, l.id).flatMap(h => h.sets));
    const now = bestSet(x.sets);
    if (prev && now && e1rm(now) > e1rm(prev)) prs.push(`${x.name} ${setText(now)}`);
  }
  if (l.workoutId) { const w = await DB.get('workouts', l.workoutId); if (w) await DB.put('workouts', { ...w, lastDone: l.finishedAt }); }
  const sh = openSheet(`<div class="center"><div style="font-size:56px">${prs.length ? '🏆' : '💪'}</div><h3>Workout done!</h3>
    <div class="sub">${esc(l.name)} · ${liftSummary(l)}</div></div>
    ${prs.length ? `<div class="coach"><span>🎉</span><span>New personal best${prs.length > 1 ? 's' : ''}: ${esc(prs.join(', '))}</span></div>` : ''}
    <div class="sheet-actions"><div class="btn-row">
      ${l.workoutId || l.planKey ? '' : '<button class="btn" data-s="savePlan">Save as workout</button>'}
      <button class="btn primary" data-s="ok">Done</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-s]')?.dataset.s; if (!a) return;
    if (a === 'savePlan') {
      const w = { id: 'w:' + uid(), profileId: l.profileId, name: l.name, lastDone: l.finishedAt, exercises: l.exercises.map(x => ({ name: x.name, sets: x.sets.length, reps: r0(x.sets[0]?.reps || 10) })) };
      await DB.put('workouts', w); await DB.put('lifts', { ...l, workoutId: w.id }); toast(`Saved "${l.name}" to My workouts`);
    }
    closeSheet(); state.view = sessionHome(l); render();
  });
  navigator.vibrate?.([60, 40, 60]);
}
async function liftHistory(name) {
  const hist = exerciseHistory(await myLifts(state.pid), name);
  const pts = hist.map(h => ({ date: h.date, v: e1rm(bestSet(h.sets)) })).reverse();
  const best = bestSet(hist.flatMap(h => h.sets));
  openSheet(`<h3>${esc(name)}</h3><div class="sub">${hist.length} session${hist.length === 1 ? '' : 's'}${best ? ` · Best set ${setText(best)}` : ''}</div>
    ${pts.length >= 2 ? `${liftChart(pts)}<p class="muted small">${best?.u ? 'Line = your best set each session.' : 'Line = estimated one-rep max from your best set each session.'}</p>` : ''}
    ${hist.length ? `<div class="list">${hist.slice(0, 30).map(h => `<div class="row" style="cursor:default"><div class="row-main"><div class="row-title">${prettyDate(h.date)}</div>
      <div class="row-sub" style="white-space:normal">${h.sets.map(setText).join(' · ')}</div></div></div>`).join('')}</div>` : '<p class="muted">No finished sets yet.</p>'}`);
}
function liftChart(pts) {
  const W = 340, H = 150, L = 34, R = 8, T = 10, B = 22;
  const xs = pts.map(p => dayNum(p.date)), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const vs = pts.map(p => p.v); const y0 = Math.floor(Math.min(...vs) * 0.95), y1 = Math.ceil(Math.max(...vs) * 1.05) || 1;
  const X = d => L + (x1 === x0 ? (W - L - R) / 2 : (d - x0) / (x1 - x0) * (W - L - R));
  const Y = v => T + (1 - (v - y0) / ((y1 - y0) || 1)) * (H - T - B);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Lift progress">
    ${[y0, y1].map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end">${r0(v)}</text>`).join('')}
    <path class="trend" d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(dayNum(p.date)).toFixed(1)},${Y(p.v).toFixed(1)}`).join('')}"/>
    ${pts.map(p => `<circle class="dot" cx="${X(dayNum(p.date))}" cy="${Y(p.v)}" r="3"/>`).join('')}
    <text x="${L}" y="${H - 4}">${shortDate(pts[0].date)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${shortDate(pts.at(-1).date)}</text></svg>`;
}

// ----- Cardio -----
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

// ---------- TRAINING: weekly plan, deload weeks, suggestions, progress and hike goal ----------
// The plan is saved per person in the kv store under "training:<profileId>", so both backup types already include it:
//   { off, startWeek: Monday date of week 1, streakDays, hr: [low, high], workouts: { legs: [{ id, name, sets, reps, unit, per, note, link }], upper, hike } }
// Strength sessions go in 'lifts' (extra fields: planKey, easy, deload). Zone 2 and hikes go in 'exercise' (extra fields: planKey, miles, packLb).
// Sets that aren't counted in reps carry u: 'sec' or 'yd'.
const PLAN_DAYS = ['legs', 'z2', 'upper', 'z2', 'hike', 'long', 'rest']; // Monday to Sunday
const PLAN_INFO = {
  legs: { n: 'Legs', i: '🦵' }, upper: { n: 'Upper + Core', i: '💪' }, hike: { n: 'Hike Strength', i: '🏔️' },
  z2: { n: 'Zone 2', i: '❤️', cardio: true }, long: { n: 'Long Hike/Ski', i: '🥾', cardio: true }, rest: { n: 'Rest', i: '😴' },
};
// [name, sets, reps, unit ('' = reps), per, note]
const PLAN_EXERCISES = {
  legs: [['Goblet/back squat', 3, '8'], ['Bulgarian split squat', 3, '8', '', 'leg'], ['Eccentric step-downs', 3, '10', '', 'leg', '3 sec down'], ['Romanian deadlift', 3, '10'],
    ['Calf raises', 3, '15'], ['Dead bug', 3, '8', '', 'side'], ['Plank', 3, '30', 'sec']],
  upper: [['Pull-ups or pulley pulldown', 3, '6-10'], ['Chest-supported DB row', 3, '10'], ['Neutral-grip DB floor press', 3, '10', '', '', 'pain-free'], ['Face pulls', 3, '15'],
    ['Pallof press', 3, '10', '', 'side'], ['Suitcase carry', 3, '40', 'yd', 'side'], ['Hanging knee raise', 3, '8']],
  hike: [['Deadlift', 3, '5', '', '', 'moderate'], ['DB step-ups', 3, '10', '', 'leg', 'knee height'], ['Tempo goblet squat', 2, '10', '', '', '4 sec down'], ['Single-leg RDL', 3, '8', '', 'leg'],
    ['Farmer carry', 3, '40', 'yd'], ['Side plank', 3, '20-30', 'sec'], ['Bird dog', 3, '8', '', 'side']],
};
const HIKE_GOAL = { name: 'Table Mountain', ft: 4000 };
const DELOAD_TEXT = 'Deload week: ~60% weight, same moves.';

const newPlan = () => ({
  startWeek: weekStart(todayStr()), streakDays: 3, hr: [121, 133],
  workouts: Object.fromEntries(Object.entries(PLAN_EXERCISES).map(([k, list]) => [k, list.map(([name, sets, reps, unit = '', per = '', note = '']) => ({ id: uid(), name, sets, reps, unit, per, note, link: '' }))])),
});
const savePlan = (pid, plan) => DB.put('kv', plan, 'training:' + pid);
// The first person on the phone gets the plan automatically. Everyone else turns it on from the Training tab.
async function getPlan(pid) {
  let plan = await DB.get('kv', 'training:' + pid);
  if (!plan && pid === DEFAULT_PROFILES[0].id) { plan = newPlan(); await savePlan(pid, plan); }
  return plan && !plan.off ? plan : null;
}
const planKeyFor = date => PLAN_DAYS[(parseDay(date).getDay() + 6) % 7];
const planWeek = (plan, date) => Math.floor((dayNum(weekStart(date)) - dayNum(plan.startWeek)) / 7) + 1;
const isDeload = (plan, date) => { const w = planWeek(plan, date); return w > 0 && w % 4 === 0; };
const repsLabel = x => `${x.reps}${x.unit ? ' ' + x.unit : ''}${x.per ? '/' + x.per : ''}`;
const unitName = u => u || 'reps';
const safeLink = s => { try { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
const demoUrl = x => safeLink(x.link) || 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${x.name} exercise form`);
const demoLink = x => `<a class="demo" href="${esc(demoUrl(x))}" target="_blank" rel="noopener" aria-label="Watch a demo of ${esc(x.name)}">▶ Demo</a>`;
const lbStep = lb => (lb < 30 ? 2.5 : 5);
const deloadLb = lb => { const step = lbStep(lb); return Math.max(step, Math.round(lb * 0.6 / step) * step); };

// After an easy session with every planned set finished: how much to add next time.
function nextStep(prev, x) {
  if (!prev?.easy || prev.deload || prev.sets.length < (x.target?.sets || 1)) return null;
  const u = x.sets[0]?.u || '', lb = Math.max(0, ...prev.sets.map(s => s.lb || 0));
  const out = {};
  if (!u) out.reps = 1; else if (u === 'sec') out.reps = 5; else if (!lb) out.reps = 10;
  if (lb) out.lb = lbStep(lb);
  return out;
}
// Which day of the week each logged workout belongs to. A workout done on another day still ticks off its slot.
const cardioKey = e => e.planKey || { 'Zone 2': 'z2', Hike: 'long', Ski: 'long' }[e.type];
function weekSlots(start, lifts, ex) {
  const left = [...lifts.filter(l => l.planKey && l.finishedAt).map(l => ({ key: l.planKey, date: l.date })), ...ex.filter(cardioKey).map(e => ({ key: cardioKey(e), date: e.date }))]
    .sort((a, b) => a.date.localeCompare(b.date));
  const slots = PLAN_DAYS.map((key, i) => ({ key, date: addDays(start, i), done: null }));
  const take = (slot, test) => { const i = left.findIndex(x => x.key === slot.key && test(x)); if (i >= 0) slot.done = left.splice(i, 1)[0].date; };
  for (const s of slots) take(s, x => x.date === s.date);
  // Extra sessions on a day that is already ticked don't count twice.
  for (const s of slots) if (s.done) for (let i = left.length - 1; i >= 0; i--) if (left[i].key === s.key && left[i].date === s.done) left.splice(i, 1);
  for (const s of slots) if (!s.done) take(s, () => true);
  return slots;
}
function trainingStreak(lifts, ex, goal) {
  const days = new Map(); // week start -> set of days trained
  for (const x of [...lifts.filter(l => l.finishedAt), ...ex]) { const w = weekStart(x.date); if (!days.has(w)) days.set(w, new Set()); days.get(w).add(x.date); }
  const n = w => days.get(w)?.size || 0;
  const now = weekStart(todayStr());
  let w = n(now) >= goal ? now : addDays(now, -7), streak = 0; // this week isn't over yet, so it can't break the streak
  while (n(w) >= goal) { streak++; w = addDays(w, -7); }
  return { streak, thisWeek: n(now) };
}

// Card for one day's workout, used on Today and at the top of Training.
async function dayWorkoutCard(plan, date) {
  const pid = state.pid, key = planKeyFor(date), info = PLAN_INFO[key], start = weekStart(date);
  const [lifts, ex] = await Promise.all([DB.byRange('lifts', pid, start, addDays(start, 6)), DB.byRange('exercise', pid, start, addDays(start, 6))]);
  const slot = weekSlots(start, lifts, ex).find(s => s.date === date);
  const open = lifts.find(l => l.planKey === key && l.date === date && !l.finishedAt);
  const list = plan.workouts[key];
  const sub = list ? `${list.length} exercises · ${list.reduce((a, x) => a + x.sets, 0)} sets` : key === 'z2' ? `Easy pace, ${plan.hr[0]}–${plan.hr[1]} bpm` : key === 'long' ? 'Time, distance, climb and pack weight' : 'Recover. An easy walk is fine.';
  const btn = key === 'rest' ? '' : slot.done ? '<span class="big2 good">✓</span>'
    : open ? `<button class="btn primary start" data-act="openSession" data-id="${open.id}">Resume</button>`
    : `<button class="btn primary start" data-act="planStart" data-key="${key}">${info.cardio ? 'Log it' : 'Start'}</button>`;
  return `<div class="card plan-card">
    <div class="row-flex"><span class="plan-ico">${info.i}</span>
      <div class="grow" ${key === 'rest' ? '' : `data-act="planOpen" data-key="${key}"`}><div class="muted small">${date === todayStr() ? "Today's workout" : 'Workout for ' + prettyDate(date)}</div><b class="ex-name">${info.n}</b>
        <div class="muted small">${slot.done ? (slot.done === date ? 'Done. Nice work!' : 'Done ' + prettyDate(slot.done).toLowerCase()) : sub}</div></div>${btn}</div>
    ${isDeload(plan, date) ? `<div class="deload">${DELOAD_TEXT}</div>` : ''}</div>`;
}

async function viewTraining() {
  const p = prof(), plan = await getPlan(p.id);
  if (!plan) return `<div class="card empty"><div style="font-size:40px">🏔️</div><b>Training plan for ${esc(p.name)}</b>
    <p>Legs, Upper + Core and Hike Strength days, two Zone 2 days, a long hike or ski, and a rest day.</p>
    <button class="btn primary block" data-act="planOn">Use this plan</button></div>`;
  const [lifts, ex, card] = await Promise.all([myLifts(p.id), DB.byProfile('exercise', p.id), dayWorkoutCard(plan, state.date)]);
  const start = weekStart(state.date), end = addDays(start, 6), t = todayStr();
  const inWeek = x => x.date >= start && x.date <= end;
  const slots = weekSlots(start, lifts.filter(inWeek), ex.filter(inWeek));
  const wk = planWeek(plan, state.date);
  const st = trainingStreak(lifts, ex, plan.streakDays);
  const active = lifts.find(l => !l.finishedAt && l.planKey && !(l.date === state.date && l.planKey === planKeyFor(state.date)));

  return `
    ${active ? `<div class="card resume" data-act="openSession" data-id="${active.id}"><div class="row-flex"><span style="font-size:28px">⏱️</span>
      <div class="grow"><b>${esc(active.name)} in progress</b><div class="muted small">${prettyDate(active.date)} · ${liftSummary(active)}</div></div><span class="btn primary" style="height:44px">Resume</span></div></div>` : ''}
    ${card}
    <h2>${start === weekStart(t) ? 'This week' : 'Week of ' + shortDate(start)}${wk > 0 ? ` · week ${(wk - 1) % 4 + 1} of 4` : ''}</h2>
    <div class="list">${slots.map(s => `<div class="row ${s.date === t ? 'plan-now' : ''}" ${s.key === 'rest' ? 'style="cursor:default"' : `data-act="planOpen" data-key="${s.key}"`}>
      <span class="plan-day">${parseDay(s.date).toLocaleDateString(undefined, { weekday: 'short' })}</span>
      <div class="row-main"><div class="row-title">${PLAN_INFO[s.key].i} ${PLAN_INFO[s.key].n}</div></div>
      ${s.done ? `<span class="good"><b>✓</b>${s.done === s.date ? '' : ` <span class="small">${parseDay(s.done).toLocaleDateString(undefined, { weekday: 'short' })}</span>`}</span>` : s.key === 'rest' ? '' : '<span class="muted">›</span>'}</div>`).join('')}</div>
    <div class="stats">
      <div class="stat"><b>🔥 ${st.streak}</b><span>Week streak (${plan.streakDays}+ days a week)</span></div>
      <div class="stat"><b>${st.thisWeek} / ${plan.streakDays}</b><span>Days trained this week</span></div>
    </div>
    ${hikeGoalCard(ex)}
    <h2>Progress</h2>
    ${progressCard(plan, lifts)}
    <button class="btn block" data-act="planSettings">⚙️ Plan settings</button>`;
}
function hikeGoalCard(ex) {
  const climb = (a, b) => b.elevFt - a.elevFt;
  const hikes = ex.filter(e => e.type === 'Hike' && e.elevFt > 0).sort(climb);
  const best = hikes[0], hit = hikes.find(e => e.elevFt >= HIKE_GOAL.ft && e.packLb > 0);
  const show = hit || best;
  const msg = hit ? '🏆 Goal reached!' : !best ? 'Log a hike with elevation gain to start.' : best.elevFt >= HIKE_GOAL.ft ? 'You have the climb. Now do it with a pack.' : `${fmt(HIKE_GOAL.ft - best.elevFt)} ft to go`;
  return `<div class="card"><b>🏔️ ${HIKE_GOAL.name}: ${fmt(HIKE_GOAL.ft)} ft hike with pack</b>
    <div class="goal-line"><span>Biggest climb ${show ? fmt(show.elevFt) + ' ft' : '–'}</span><span class="muted">${msg}</span></div>
    ${bar(show?.elevFt || 0, HIKE_GOAL.ft, hit ? 'good' : '')}
    ${show ? `<div class="muted small" style="margin-top:8px">${prettyDate(show.date)}${show.packLb ? ` · ${r1(show.packLb)} lb pack` : ' · no pack logged'}${show.miles ? ` · ${r1(show.miles)} mi` : ''}</div>` : ''}</div>`;
}
function progressCard(plan, lifts) {
  const done = lifts.filter(l => l.finishedAt);
  const logged = new Set(done.flatMap(l => l.exercises.map(x => liftKey(x.name))));
  // Plan exercises first, then earlier ones that were swapped out but still have history.
  const names = new Map();
  for (const x of [...Object.values(plan.workouts).flat(), ...done.filter(l => l.planKey).flatMap(l => l.exercises)]) if (!names.has(liftKey(x.name))) names.set(liftKey(x.name), x.name);
  let k = state.planEx;
  if (!names.has(k)) k = [...names.keys()].find(n => logged.has(n)) || [...names.keys()][0];
  if (!k) return '<div class="card empty">Add an exercise to your plan to track it here.</div>';
  const hist = exerciseHistory(done, k).filter(h => !h.deload);
  const top = h => Math.max(0, ...h.sets.map(s => s.lb || 0));
  const weighted = hist.some(h => top(h) > 0);
  const u = unitName(hist[0]?.sets[0]?.u);
  const pts = hist.map(h => ({ date: h.date, v: weighted ? top(h) : Math.max(...h.sets.map(s => s.reps)) })).filter(x => x.v > 0).reverse();
  const what = weighted ? 'Top weight (lb)' : `Most ${u} in a set`;
  return `<div class="card">
    <select class="inp" id="plan-ex" aria-label="Exercise">${[...names].map(([key, n]) => `<option value="${esc(key)}" ${key === k ? 'selected' : ''}>${esc(n)}${logged.has(key) ? '' : ' (not logged yet)'}</option>`).join('')}</select>
    <div class="spacer"></div>
    ${pts.length >= 2 ? liftChart(pts) : `<div class="empty">${pts.length ? `First session: ${r1(pts[0].v)} ${weighted ? 'lb' : u}. One more and the chart starts.` : 'No sessions yet.'}</div>`}
    ${pts.length ? `<p class="muted small" style="margin-bottom:0">${what} each session. Deload weeks are left out.</p>` : ''}</div>`;
}

// One workout: its exercises, with demo links and editing.
async function viewPlanWorkout() {
  const plan = await getPlan(state.pid), key = state.planKey, info = PLAN_INFO[key];
  if (!plan || !info) { state.view = 'training'; return viewTraining(); }
  const head = `<div class="card"><div class="row-flex"><button class="icon-btn" data-act="go" data-view="training" aria-label="Back">‹</button>
      <div class="grow"><b class="ex-name">${info.i} ${info.n}</b><div class="muted small">${prettyDate(state.date)}</div></div>
      <button class="btn primary start" data-act="planStart" data-key="${key}">${info.cardio ? 'Log it' : 'Start'}</button></div>
      ${isDeload(plan, state.date) ? `<div class="deload">${DELOAD_TEXT}</div>` : ''}</div>`;
  if (info.cardio) {
    const past = (await DB.byProfile('exercise', state.pid)).filter(e => cardioKey(e) === key).sort((a, b) => b.ts - a.ts).slice(0, 20);
    return `${head}<div class="coach"><span>${info.i}</span><span>${key === 'z2' ? `Keep your average heart rate at ${plan.hr[0]}–${plan.hr[1]} bpm.` : 'Log time, distance, elevation gain and pack weight.'}</span></div>
      <h2>Recent</h2>${past.length ? `<div class="list">${past.map(e => `<div class="row" data-act="editExercise" data-id="${e.id}"><span style="font-size:24px">${exIcon(e.type)}</span>
        <div class="row-main"><div class="row-title">${prettyDate(e.date)} · ${r0(e.minutes)} min</div><div class="row-sub">${exSub(e)}</div></div><span class="muted">›</span></div>`).join('')}</div>` : '<div class="card empty">Nothing logged yet.</div>'}`;
  }
  return `${head}
    <div class="list">${plan.workouts[key].map(x => `<div class="row" style="cursor:default"><div class="row-main" data-act="planEdit" data-id="${x.id}" style="cursor:pointer">
      <div class="row-title wrap">${esc(x.name)}</div><div class="row-sub">${x.sets} × ${esc(repsLabel(x))}${x.note ? ` · ${esc(x.note)}` : ''}</div></div>
      ${demoLink(x)}<button class="icon-btn" data-act="planEdit" data-id="${x.id}" aria-label="Edit ${esc(x.name)}">✎</button></div>`).join('') || '<div class="empty">No exercises yet.</div>'}</div>
    <button class="btn block" data-act="planEdit">＋ Add exercise</button>`;
}

// Add, edit or swap one exercise. When opened during a workout, "live" is that session's copy and changes too.
async function openPlanExercise(key, id = null, live = null) {
  const pid = state.pid, plan = await getPlan(pid); if (!plan) return;
  const list = plan.workouts[key], i = list.findIndex(x => x.id === id), old = list[i];
  if (id && !old) { toast('That exercise is no longer in your plan.'); return; }
  let unit = old?.unit || '', per = old?.per || '';
  const inPlan = new Set(list.map(x => liftKey(x.name)));
  const ideas = [...new Set([...Object.values(PLAN_EXERCISES).flat().map(x => x[0]), ...COMMON_LIFTS])].filter(n => !inPlan.has(liftKey(n)));
  const seg = (name, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button data-s="${name}" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const sh = openSheet(`<h3>${old ? 'Edit or swap' : 'Add exercise'}</h3><div class="sub">${PLAN_INFO[key].n}${old ? ' · type a new name to swap it' : ''}</div>
    <label class="f"><span>Exercise</span><input class="inp" id="pe-name" value="${esc(old?.name || '')}" placeholder="Exercise name" maxlength="50"></label>
    <div class="hscroll small-chips">${ideas.map(n => `<button class="chip" style="white-space:nowrap" data-s="pick" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>
    <div class="grid2"><label class="f"><span>Sets</span><input class="inp" id="pe-sets" inputmode="numeric" value="${old?.sets ?? 3}"></label>
      <label class="f"><span>Target (like 8 or 6-10)</span><input class="inp" id="pe-reps" value="${esc(old?.reps ?? '10')}" maxlength="9"></label></div>
    ${seg('unit', [['', 'Reps'], ['sec', 'Seconds'], ['yd', 'Yards']], unit)}<div class="spacer"></div>
    ${seg('per', [['', 'Total'], ['leg', 'Per leg'], ['side', 'Per side']], per)}<div class="spacer"></div>
    <label class="f"><span>Note (optional)</span><input class="inp" id="pe-note" value="${esc(old?.note || '')}" placeholder="e.g. 3 sec down" maxlength="60"></label>
    <label class="f"><span>My demo link (optional)</span><input class="inp" id="pe-link" type="url" inputmode="url" autocapitalize="off" value="${esc(old?.link || '')}" placeholder="Blank = YouTube search"></label>
    <div class="sheet-actions"><div class="btn-row">${old ? '<button class="btn danger" data-s="rm" style="flex:0 0 auto">Remove</button>' : ''}${i > 0 && !live ? '<button class="btn" data-s="up" style="flex:0 0 auto" aria-label="Move up">↑</button>' : ''}
      <button class="btn primary" data-s="save">Save</button></div></div>`);
  const nameIn = $('#pe-name', sh), linkIn = $('#pe-link', sh);
  // A saved demo link belongs to the old move, so swapping clears it (unless a new one was typed).
  const swapped = () => { if (old?.link && linkIn.value === old.link && liftKey(nameIn.value) !== liftKey(old.name)) linkIn.value = ''; };
  nameIn.addEventListener('change', swapped);
  const finish = async () => { if (live) await saveSession(true); closeSheet(); render(); };
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'unit' || a === 'per') { if (a === 'unit') unit = b.dataset.v; else per = b.dataset.v; $$(`[data-s="${a}"]`, sh).forEach(x => x.classList.toggle('on', x === b)); }
    else if (a === 'pick') { nameIn.value = b.dataset.n; swapped(); }
    else if (a === 'up') { [list[i - 1], list[i]] = [list[i], list[i - 1]]; await savePlan(pid, plan); await finish(); }
    else if (a === 'rm') {
      list.splice(i, 1); await savePlan(pid, plan);
      if (live) curSession.exercises.splice(curSession.exercises.indexOf(live), 1);
      await finish();
      if (!live) toast(`${old.name} removed`, async () => { const now = await getPlan(pid); if (!now) return; now.workouts[key].splice(i, 0, old); await savePlan(pid, now); render(); });
    } else if (a === 'save') {
      const name = nameIn.value.trim(); if (!name) { toast('Type the exercise name.'); nameIn.focus(); return; }
      swapped();
      const reps = $('#pe-reps', sh).value.replace(/[–—]/g, '-').replace(/\s/g, '');
      if (!/^\d+(-\d+)?$/.test(reps) || !num(reps)) { toast('Target should look like 8 or 6-10.'); return; }
      let link = linkIn.value.trim();
      if (link && !/^[a-z][a-z\d+.-]*:/i.test(link)) link = 'https://' + link;
      if (link && !safeLink(link)) { toast("That demo link doesn't look right."); linkIn.focus(); return; }
      const x = { ...old, id: old?.id || uid(), name, sets: Math.min(10, Math.max(1, r0(num($('#pe-sets', sh).value)))), reps, unit, per, note: $('#pe-note', sh).value.trim(), link };
      if (old) list[i] = x; else list.push(x);
      await savePlan(pid, plan);
      if (live) {
        const sets = live.sets.filter(s => s.done); // keep what's already logged
        Object.assign(live, planSessionExercise(x), { bump: undefined });
        live.sets = [...sets, ...live.sets.slice(sets.length)];
      }
      await finish(); toast('Saved to your plan');
    }
  });
}

// ----- Doing a planned workout -----
const planSessionExercise = x => ({ planId: x.id, name: x.name, note: x.note, link: x.link, target: { sets: x.sets, reps: num(x.reps), text: repsLabel(x) },
  sets: Array.from({ length: x.sets }, () => ({ lb: null, reps: null, done: false, ...(x.unit ? { u: x.unit } : {}) })) });
async function startPlanned(key) {
  const plan = await getPlan(state.pid); if (!plan) return;
  if (PLAN_INFO[key].cardio) return openPlanCardio(key);
  const active = (await myLifts(state.pid)).find(l => !l.finishedAt);
  if (active) { toast('Finish or discard the workout in progress first.'); return openSession(active.id); }
  if (!plan.workouts[key].length) { toast('Add an exercise first.'); return; }
  const now = Date.now();
  const l = { id: uid(), profileId: state.pid, date: state.date, ts: now, startedAt: now, finishedAt: null, workoutId: null, planKey: key, easy: false, deload: isDeload(plan, state.date),
    name: PLAN_INFO[key].n, exercises: plan.workouts[key].map(planSessionExercise) };
  await DB.put('lifts', l);
  openSession(l.id);
}
async function openPlanCardio(key, rec = null, { copy = false } = {}) {
  const pid = state.pid, plan = (await getPlan(pid)) || newPlan(), editing = rec && !copy, z2 = key === 'z2';
  const last = rec || (await DB.byProfile('exercise', pid)).filter(e => cardioKey(e) === key).sort((a, b) => b.ts - a.ts)[0];
  const date = editing ? rec.date : state.date, lb = await latestWeightLb(pid);
  let type = z2 ? 'Zone 2' : last?.type === 'Ski' ? 'Ski' : 'Hike';
  const whole = v => num(String(v).replace(/,(?=\d{3}(\D|$))/g, '')); // "4,000" is four thousand
  const field = (id, label, val, ph = '') => `<label class="f"><span>${label}</span><input class="inp" id="${id}" inputmode="decimal" value="${val ?? ''}" placeholder="${ph}"></label>`;
  const sh = openSheet(`<h3>${PLAN_INFO[key].i} ${PLAN_INFO[key].n}</h3><div class="sub">${prettyDate(date)}</div>
    ${z2 ? '' : '<div class="seg"><button data-s="type" data-v="Hike">🥾 Hike</button><button data-s="type" data-v="Ski">⛷️ Ski</button></div><div class="spacer"></div>'}
    <label class="f"><span>Minutes</span><div class="stepper"><button data-s="m" data-d="${z2 ? -5 : -15}">−</button><input id="pc-min" inputmode="numeric" value="${r0(last?.minutes) || (z2 ? 45 : 180)}"><button data-s="m" data-d="${z2 ? 5 : 15}">+</button></div></label>
    ${z2 ? `${field('pc-hr', `Average heart rate (target ${plan.hr[0]}–${plan.hr[1]} bpm)`, rec?.avgHr, 'bpm')}<p class="small" id="pc-zone" style="margin:-6px 0 12px"></p>`
      : `<div class="grid2">${field('pc-mi', 'Distance (miles)', rec?.miles)}${field('pc-elev', 'Elevation gain (ft)', rec?.elevFt)}${field('pc-pack', 'Pack weight (lb)', last?.packLb)}${field('pc-hr', 'Avg heart rate (optional)', rec?.avgHr, 'bpm')}</div>`}
    <div class="grid2">${field('pc-cal', 'Calories (optional)', editing ? rec.calories : '')}<label class="f"><span>Notes (optional)</span><input class="inp" id="pc-notes" value="${esc(editing ? rec.notes : '')}" maxlength="80"></label></div>
    <div class="sheet-actions"><div class="btn-row">${editing ? '<button class="btn danger" data-s="del" style="flex:0 0 auto">Delete</button>' : ''}<button class="btn primary" data-s="save">Save</button></div></div>`);
  const val = id => whole($('#' + id, sh)?.value || '');
  const estimate = () => lb ? Math.round(EX_TYPES.find(t => t.k === type).met * (lb / 2.2046) * (val('pc-min') / 60) / 5) * 5 : 0;
  const sync = () => {
    $$('[data-s="type"]', sh).forEach(b => b.classList.toggle('on', b.dataset.v === type));
    $('#pc-cal', sh).placeholder = estimate() ? `≈ ${estimate()}` : 'from your watch';
    const z = $('#pc-zone', sh); if (!z) return;
    const hr = val('pc-hr'), [lo, hi] = plan.hr;
    z.className = 'small ' + (hr >= lo && hr <= hi ? 'good' : 'muted');
    z.textContent = !hr ? '' : hr < lo ? 'Below the zone. Pick up the pace a little.' : hr > hi ? 'Above the zone. Ease off a little.' : 'Right in the zone ✓';
  };
  sh.addEventListener('input', sync); sync();
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'type') { type = b.dataset.v; sync(); }
    else if (a === 'm') { $('#pc-min', sh).value = Math.max(0, val('pc-min') + +b.dataset.d); sync(); }
    else if (a === 'del') { await DB.del('exercise', rec.id); closeSheet(); render(); toast('Deleted', async () => { await DB.put('exercise', rec); render(); }); }
    else if (a === 'save') {
      if (!val('pc-min')) { toast('Enter minutes first.'); return; }
      const e = { ...(editing ? rec : { id: uid(), profileId: pid, date, ts: Date.now() }), planKey: key, type, minutes: val('pc-min'), calories: val('pc-cal') || estimate(), avgHr: val('pc-hr') || null,
        elevFt: val('pc-elev') || null, miles: val('pc-mi') || null, packLb: val('pc-pack') || null, notes: $('#pc-notes', sh).value.trim() };
      await DB.put('exercise', e);
      const bump = Math.round(e.calories * (state.settings.bumpPct ?? 50) / 100 / 10) * 10;
      closeSheet(); toast(`${type} saved${bump ? ` · +${bump} cal to that day's goal` : ''}`); render();
    }
  });
}
async function openPlanSettings() {
  const pid = state.pid, plan = await getPlan(pid); if (!plan) return;
  let week = (Math.max(1, planWeek(plan, todayStr())) - 1) % 4 + 1, days = plan.streakDays;
  const start = week;
  const chips = (name, opts, cur) => `<div class="chips" style="margin-bottom:14px">${opts.map(([v, l]) => `<button class="chip ${v === cur ? 'on' : ''}" data-s="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const sh = openSheet(`<h3>Plan settings</h3><div class="sub">${esc(prof().name)}</div>
    <label class="f"><span>This week is</span></label>${chips('week', [[1, 'Week 1'], [2, 'Week 2'], [3, 'Week 3'], [4, 'Week 4 (deload)']], week)}
    <label class="f"><span>Days a week to keep the streak</span></label>${chips('days', [2, 3, 4, 5, 6].map(n => [n, n]), days)}
    <div class="grid2"><label class="f"><span>Zone 2 low (bpm)</span><input class="inp" id="ps-lo" inputmode="numeric" value="${plan.hr[0]}"></label><label class="f"><span>Zone 2 high (bpm)</span><input class="inp" id="ps-hi" inputmode="numeric" value="${plan.hr[1]}"></label></div>
    <div class="sheet-actions"><div class="btn-row"><button class="btn danger" data-s="off" style="flex:0 0 auto">Turn off</button><button class="btn primary" data-s="save">Save</button></div></div>`);
  sh.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'week' || a === 'days') { if (a === 'week') week = +b.dataset.v; else days = +b.dataset.v; $$(`[data-s="${a}"]`, sh).forEach(x => x.classList.toggle('on', x === b)); return; }
    if (a === 'off') { await savePlan(pid, { ...plan, off: true }); closeSheet(); render(); toast('Training plan turned off', async () => { await savePlan(pid, plan); render(); }); return; }
    const lo = r0(num($('#ps-lo', sh).value)), hi = r0(num($('#ps-hi', sh).value));
    if (!(lo > 40 && hi > lo && hi < 230)) { toast('Check the heart rate numbers.'); return; }
    await savePlan(pid, { ...plan, streakDays: days, hr: [lo, hi], startWeek: week === start ? plan.startWeek : addDays(weekStart(todayStr()), -7 * (week - 1)) });
    closeSheet(); toast('Saved'); render();
  });
}
const PLAN_ACTIONS = {
  planOn: async () => { const old = await DB.get('kv', 'training:' + state.pid); await savePlan(state.pid, old ? { ...old, off: false } : newPlan()); render(); },
  planOpen: b => { state.planKey = b.dataset.key; state.view = 'planWorkout'; window.scrollTo(0, 0); render(); },
  planStart: b => startPlanned(b.dataset.key),
  planEdit: b => openPlanExercise(state.planKey, b.dataset.id || null),
  planSettings: () => openPlanSettings(),
  planBump: async b => { const x = curSession.exercises[+b.dataset.x]; x.bump = x.bump === b.dataset.k ? undefined : b.dataset.k; await saveSession(true); render(); },
  planEasy: async () => { curSession.easy = !curSession.easy; await saveSession(true); const el = $('#easy'); el.classList.toggle('on', curSession.easy); el.setAttribute('aria-pressed', curSession.easy); },
};

// ---------- WEEK (Monday to Sunday, like a spreadsheet) ----------
async function viewWeek() {
  const p = prof();
  const start = weekStart(state.date), end = addDays(start, 6), t = todayStr();
  const [foods, ex, lifts, weights, photos, pByDay] = await Promise.all([
    DB.byRange('foodLog', p.id, start, end), DB.byRange('exercise', p.id, start, end), DB.byRange('lifts', p.id, start, end),
    DB.byProfile('weight', p.id), DB.all('photos'), proteinByDay(p.id)]);
  const bumpPct = state.settings.bumpPct ?? 50;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).map(d => {
    const list = foods.filter(e => e.date === d);
    const burned = ex.filter(e => e.date === d).reduce((a, e) => a + (e.calories || 0), 0);
    const bump = Math.round((burned * bumpPct / 100) / 10) * 10;
    return { d, logged: list.length > 0, n: sumN(list), budget: p.goals.calMax + bump, min: p.goals.calMin + bump, future: d > t };
  });
  // Past days with nothing logged don't count toward the week's budget (they weren't tracked).
  const counted = days.filter(x => x.logged || x.d >= t);
  const logged = days.filter(x => x.logged);
  const totCal = days.reduce((a, x) => a + x.n.cal, 0), totP = days.reduce((a, x) => a + x.n.p, 0);
  const budget = counted.reduce((a, x) => a + x.budget, 0);
  const weekLeft = budget - totCal;
  // Days still to eat this week (today counts until it's over)
  const daysLeft = days.filter(x => x.d >= t).length;
  const perDay = daysLeft ? weekLeft / daysLeft : 0;
  const hitDays = days.filter(x => x.n.p >= p.goals.protein).length;
  const avg = k => logged.length ? logged.reduce((s, x) => s + x.n[k], 0) / logged.length : 0;

  const tableRows = days.map(x => {
    const left = x.budget - x.n.cal;
    const cls = !x.logged ? '' : x.n.cal > x.budget ? 'bad' : x.n.cal >= x.min ? 'good' : '';
    return `<div class="wk-row ${x.d === t ? 'now' : ''}" data-act="openDay" data-d="${x.d}">
      <span class="wk-day">${parseDay(x.d).toLocaleDateString(undefined, { weekday: 'short' })} <span class="muted small">${parseDay(x.d).getDate()}</span></span>
      <span>${x.logged ? fmt(x.n.cal) : x.future ? '' : '–'}</span>
      <span class="${x.logged && x.n.p >= p.goals.protein ? 'good' : ''}">${x.logged ? r0(x.n.p) : ''}</span>
      <span class="${cls}">${x.logged ? (left >= 0 ? fmt(left) : '+' + fmt(-left)) : ''}</span></div>`;
  }).join('');

  const minutes = ex.reduce((s, e) => s + (e.minutes || 0), 0);
  const burned = ex.reduce((s, e) => s + (e.calories || 0), 0);
  const series = morningSeries(weights);
  const inWeek = series.filter(x => x.date >= start && x.date <= end);
  const wChange = inWeek.length >= 2 ? inWeek.at(-1).trend - inWeek[0].trend : null;
  const st = streaks(pByDay, p.goals.protein);
  const doneLifts = lifts.filter(l => l.finishedAt);
  const sets = doneLifts.reduce((a, l) => a + l.exercises.reduce((b, x) => b + x.sets.filter(s => s.done).length, 0), 0);
  const weekPhotos = photos.filter(ph => ph.profileId === p.id && ph.date >= start && ph.date <= end).sort((a, b) => a.ts - b.ts);
  const thumbs = weekPhotos.map(ph => { const u = URL.createObjectURL(ph.blob); objectUrls.push(u); return `<img class="thumb" style="width:100%;height:auto;aspect-ratio:1" src="${u}" data-act="photo" data-id="${ph.id}" alt="">`; });
  const isThisWeek = start === weekStart(t);
  const coach = !logged.length ? 'Nothing logged this week yet.'
    : hitDays >= 5 ? `Strong week, ${p.name}! Protein hit ${hitDays} of 7 days.`
    : isThisWeek && daysLeft && weekLeft > 0 ? `${fmt(weekLeft)} calories left this week. That's about ${fmt(perDay)} a day.`
    : `Protein hit ${hitDays} of 7 days. ${hitDays >= 3 ? 'Aim for one more next week.' : 'A protein shake on busy days helps.'}`;

  return `
    <div class="coach"><span>📅</span><span>${esc(coach)}</span></div>
    <div class="card hero">
      <div class="row-flex"><div class="grow"><div class="big ${weekLeft < 0 ? 'bad' : ''}">${fmt(Math.abs(weekLeft))}</div>
        <div class="muted small">${weekLeft < 0 ? 'calories over for the week' : 'calories left this week'} · budget ${fmt(budget)}</div></div>
        ${isThisWeek && daysLeft && weekLeft > 0 ? `<div class="hero-side"><div class="big2">${fmt(perDay)}</div><div class="muted small">per day left</div></div>` : ''}</div>
      <div class="spacer"></div>${bar(totCal, budget, totCal > budget ? 'over' : '')}
    </div>
    <div class="list wk">
      <div class="wk-row wk-head"><span>Day</span><span>Cal</span><span>Protein</span><span>Left</span></div>
      ${tableRows}
      <div class="wk-row wk-foot"><span>Total</span><span>${fmt(totCal)}</span><span>${fmt(totP)}</span><span class="${weekLeft < 0 ? 'bad' : ''}">${weekLeft >= 0 ? fmt(weekLeft) : '+' + fmt(-weekLeft)}</span></div>
      <div class="wk-row wk-foot muted"><span>Avg/day</span><span>${fmt(avg('cal'))}</span><span>${r0(avg('p'))}</span><span class="small">${logged.length} day${logged.length === 1 ? '' : 's'} logged</span></div>
    </div>
    <p class="muted small center" style="margin-top:-4px">Left = ${fmt(p.goals.calMax)} cal daily max${bumpPct ? ' plus workout bonus' : ''}, minus what you ate. Past days with nothing logged are skipped. Tap a day to see or edit it.</p>
    <div class="stats">
      <div class="stat"><b>${hitDays} / 7</b><span>Days protein goal hit (${p.goals.protein} g)</span></div>
      <div class="stat"><b>${doneLifts.length}</b><span>Workouts · ${sets} sets</span></div>
      <div class="stat"><b>${fmt(minutes)} min</b><span>Cardio · ${fmt(burned)} cal</span></div>
      <div class="stat"><b>${wChange == null ? '–' : `${wChange > 0 ? '+' : ''}${r1(wChange)} lb`}</b><span>Weight change (morning trend)</span></div>
    </div>
    <div class="card">
      <b>Protein streak 🔥</b>
      <div class="row-flex" style="margin-top:6px"><div class="grow"><div class="big">${st.current}</div><div class="muted small">days in a row</div></div>
        <div style="text-align:right"><div style="font-size:24px;font-weight:800">${st.best}</div><div class="muted small">best ever</div></div></div>
      <div class="week-dots">${days.map(x => `<div><i class="${x.n.p >= p.goals.protein ? 'hit' : x.n.p >= p.goals.protein / 2 ? 'part' : ''}"></i>${parseDay(x.d).toLocaleDateString(undefined, { weekday: 'narrow' })}</div>`).join('')}</div>
    </div>
    ${thumbs.length ? `<h2>Meal photos</h2><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px">${thumbs.join('')}</div>` : ''}
    <div class="spacer"></div><button class="btn block" data-act="go" data-view="family">👨‍👦 Family streaks</button>`;
}

// ---------- FAMILY ----------
async function viewFamily() {
  const t = todayStr(), wkStart = addDays(t, -6);
  const cards = await Promise.all(state.profiles.map(async p => {
    const [pByDay, logStreak, s, ex, lifts] = await Promise.all([proteinByDay(p.id), loggingStreak(p.id), daySummary(p.id, t), DB.byRange('exercise', p.id, wkStart, t), DB.byRange('lifts', p.id, wkStart, t)]);
    const st = streaks(pByDay, p.goals.protein);
    const g = goalsFor(p, s.bump);
    const hit7 = Array.from({ length: 7 }, (_, i) => addDays(wkStart, i)).filter(d => (pByDay.get(d) || 0) >= p.goals.protein).length;
    return `<div class="fam" style="--pc:${esc(p.color)}"><h4>${esc(p.name)}</h4>
      <div class="streak">🔥 ${st.current}</div><div class="lbl">protein streak (best ${st.best})</div>
      <div class="streak" style="font-size:26px">📝 ${logStreak}</div><div class="lbl">days logging in a row</div>
      <div class="lbl" style="margin-bottom:4px">Today: ${r0(s.t.p)} / ${p.goals.protein} g protein</div>${bar(s.t.p, p.goals.protein, s.t.p >= p.goals.protein ? 'good' : '')}
      <div class="lbl" style="margin:8px 0 4px">${fmt(s.t.cal)} / ${fmt(g.calMax)} cal</div>${bar(s.t.cal, g.calMax, s.t.cal > g.calMax ? 'over' : '')}
      <div class="lbl" style="margin-top:10px">Last 7 days: protein ${hit7}/7 · ${lifts.filter(l => l.finishedAt).length} workouts · ${fmt(ex.reduce((a, e) => a + (e.minutes || 0), 0))} min cardio</div>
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
    <div class="btn-row" style="margin-top:8px"><button class="btn" data-act="go" data-view="week">📅 Week</button><button class="btn" data-act="go" data-view="family">👨‍👦 Family</button></div>
    <h2>People & goals</h2>
    <div class="list">${state.profiles.map(p => `<div class="row" data-act="editProfile" data-id="${p.id}"><span style="width:14px;height:14px;border-radius:50%;background:${esc(p.color)}"></span>
      <div class="row-main"><div class="row-title">${esc(p.name)}</div><div class="row-sub">${fmt(p.goals.calMin)}–${fmt(p.goals.calMax)} cal · ${p.goals.protein} g protein · ${p.goals.waterOz} oz water</div></div><span class="muted">›</span></div>`).join('')}
      <div class="row" data-act="addProfile"><div class="row-main"><div class="row-title" style="color:var(--accent)">+ Add person</div></div></div></div>
    <h2>Workout calorie bump</h2>
    <div class="card"><p class="small muted" style="margin-top:0">When you log exercise, this share of the calories burned is added to that day's calorie goal.</p>
      <div class="chips">${[0, 25, 50, 75, 100].map(v => `<button class="chip ${s.bumpPct === v ? 'on' : ''}" data-act="bumpPct" data-v="${v}">${v}%</button>`).join('')}</div></div>
    <h2>Rest timer between sets</h2>
    <div class="card"><div class="chips">${[[0, 'Off'], [60, '1:00'], [90, '1:30'], [120, '2:00'], [180, '3:00']].map(([v, l]) => `<button class="chip ${(s.restSec ?? 90) === v ? 'on' : ''}" data-act="restSec" data-v="${v}">${l}</button>`).join('')}</div></div>
    <h2>Food search (optional)</h2>
    <div class="card">
      <p class="small muted" style="margin-top:0">Look up foods in the USDA database or scan a barcode, for the times you don't know the numbers. Not needed for everyday logging.</p>
      <button class="btn block" data-act="go" data-view="food">🔍 Open food search & barcode scanner</button>
      <details class="small" style="margin-top:12px"><summary class="muted">Search key settings</summary>
      <label class="f" style="margin-top:8px"><span>USDA FoodData Central API key</span><input class="inp" id="usdaKey" value="${esc(s.usdaKey)}" placeholder="Using shared DEMO_KEY" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <button class="btn primary block" data-act="saveKey">Save key</button>
      <p class="small muted">The built-in demo key only allows about 30 searches an hour. A free personal key allows 1,000. <a href="https://fdc.nal.usda.gov/api-key-signup" target="_blank" rel="noopener">Get a free key</a> (name + email, arrives by email in a minute). The key is stored only on this phone.</p>
      </details>
    </div>
    <h2>Backup & restore</h2>
    <div class="card">
      <button class="btn block" data-act="exportCsv">⬇️ Download CSV (spreadsheet)</button><div class="spacer"></div>
      <button class="btn block" data-act="exportFull">📦 Full backup incl. photos (.json)</button><div class="spacer"></div>
      <button class="btn block" data-act="import">⬆️ Restore from backup (.csv or .json)</button>
      <input type="file" id="importIn" accept=".csv,.json,text/csv,application/json" hidden>
      <p class="small muted">The CSV opens in Excel or Google Sheets and can restore all your logs, workouts, goals and saved foods, but not photos (a spreadsheet can't hold pictures). Use the full backup when switching phones to keep photos too. Restoring merges: nothing already on this phone is deleted.</p>
    </div>
    <h2>Install on your phone</h2>
    <div class="card small">
      ${installPrompt ? `<button class="btn primary block" data-act="install">Install FitTrack</button><div class="spacer"></div>` : ''}
      <b>iPhone:</b> open this page in Safari, tap the Share button, then <b>Add to Home Screen</b>.<br>
      <b>Android:</b> in Chrome, tap ⋮ then <b>Install app</b> (or Add to Home screen).
      <p class="muted">Your data is saved only on this phone. If you and your son use different phones, each phone keeps its own data. Back up now and then.</p>
    </div>
    <p class="muted small center">FitTrack v3.1 · optional food search uses USDA FoodData Central and Open Food Facts</p>`;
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
      <label class="f"><span>Carb limit (g, food search only)</span><input class="inp" id="pf-carbsMax" inputmode="numeric" value="${g.carbsMax}"></label>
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
  'exercise_type', 'minutes', 'calories_burned', 'avg_hr', 'elevation_ft', 'distance_mi', 'pack_lb', 'weight_lb', 'morning', 'water_oz', 'lift', 'set', 'reps', 'notes', 'restore_data'];
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

async function collectAll() {
  const out = { kv: {} };
  for (const s of DB.DATA_STORES) out[s] = await DB.all(s);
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
  for (const e of d.foodLog.sort((a, b) => a.ts - b.ts)) add({ type: 'food_log', id: e.id, profile: pname(e.profileId), date: e.date, time: timeStr(e.ts), meal: e.meal, name: e.name, brand: e.brand, amount: e.per100 ? r1(e.qty) : '', unit: !e.per100 ? 'quick' : e.unit === 'serving' ? (e.servingLabel || 'serving') : 'g', grams: e.per100 ? r0(e.grams) : '',
    calories: r0(e.n.cal), protein_g: r1(e.n.p), carbs_g: r1(e.n.c), fat_g: r1(e.n.f), fiber_g: r1(e.n.fib), sodium_mg: r0(e.n.na), notes: e.photoId ? 'has photo' : '', restore_data: J({ ...e, photoId: null }) });
  for (const e of d.exercise.sort((a, b) => a.ts - b.ts)) add({ type: 'exercise', id: e.id, profile: pname(e.profileId), date: e.date, time: timeStr(e.ts), exercise_type: e.type, minutes: e.minutes, calories_burned: e.calories, avg_hr: e.avgHr, elevation_ft: e.elevFt, distance_mi: e.miles, pack_lb: e.packLb, notes: e.notes, restore_data: J(e) });
  for (const w of d.weight.sort((a, b) => a.ts - b.ts)) add({ type: 'weight', id: w.id, profile: pname(w.profileId), date: w.date, time: timeStr(w.ts), weight_lb: w.lb, morning: w.morning ? 'yes' : 'no', restore_data: J(w) });
  for (const w of d.workouts) add({ type: 'workout_plan', id: w.id, profile: pname(w.profileId), name: w.name, notes: w.exercises.map(x => `${x.name} ${x.sets}x${x.reps}`).join('; '), restore_data: J(w) });
  for (const l of d.lifts.sort((a, b) => a.ts - b.ts)) {
    add({ type: 'workout', id: l.id, profile: pname(l.profileId), date: l.date, time: timeStr(l.startedAt || l.ts), name: l.name,
      minutes: l.finishedAt ? Math.round((l.finishedAt - l.startedAt) / 60000) : '', notes: l.finishedAt ? '' : 'in progress', restore_data: J(l) });
    // One readable row per set (spreadsheet only; restore uses the workout row above)
    for (const x of l.exercises) x.sets.forEach((st, i) => { if (st.done) add({ type: 'lift_set', profile: pname(l.profileId), date: l.date, name: l.name, lift: x.name, set: i + 1, weight_lb: st.lb, reps: st.reps, unit: st.u || '' }); });
  }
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
  return JSON.stringify({ app: 'fittrack', version: 3, exported: new Date().toISOString(), data: d });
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
  const STORE = { profile: 'profiles', food: 'foods', food_log: 'foodLog', exercise: 'exercise', weight: 'weight', water: 'water', workout_plan: 'workouts', workout: 'lifts' };
  let n = 0, photos = 0;
  if (text.trim().startsWith('{')) {
    const j = JSON.parse(text);
    if (j.app !== 'fittrack') throw new Error('This is not a FitTrack backup.');
    const d = j.data;
    for (const s of DB.DATA_STORES) for (const r of d[s] || []) { await DB.put(s, r); n++; }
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
  day: b => { const step = ['week', 'recap'].includes(state.view) ? 7 : 1; const d = addDays(state.date, step * +b.dataset.d); state.date = d > todayStr() ? todayStr() : d; render(); },
  today: () => { state.date = todayStr(); render(); },
  openDay: b => { if (b.dataset.d > todayStr()) return; state.date = b.dataset.d; state.view = 'today'; window.scrollTo(0, 0); render(); },
  go: b => { state.view = b.dataset.view; window.scrollTo(0, 0); render(); },
  closeSheet: () => closeSheet(),
  quickMenu: () => {
    const sh = openSheet(`<h3>Add</h3><div class="sub">${esc(prof().name)} · ${prettyDate(state.date)}</div><div class="menu-grid">
      <button data-s="food"><span>🍽️</span>Calories & protein</button><button data-s="lift"><span>🏋️</span>Start workout</button>
      <button data-s="ex"><span>🥾</span>Cardio</button><button data-s="weight"><span>⚖️</span>Weight</button>
      <button data-s="water"><span>💧</span>+16 oz water</button><button data-s="week"><span>📅</span>This week</button></div>`);
    sh.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-s]')?.dataset.s; if (!a) return;
      if (a === 'food') { closeSheet(); state.view = 'today'; await render(); window.scrollTo(0, 0); $('#qa-cal')?.focus(); }
      if (a === 'lift') { closeSheet(); state.view = 'train'; window.scrollTo(0, 0); render(); }
      if (a === 'ex') openExercise();
      if (a === 'weight') { closeSheet(); state.view = 'weight'; await render(); $('#w-in')?.focus(); }
      if (a === 'water') { closeSheet(); ACTIONS.water({ dataset: { oz: 16 } }); }
      if (a === 'week') { closeSheet(); state.view = 'week'; window.scrollTo(0, 0); render(); }
    });
  },
  foodTab: b => { state.foodTab = b.dataset.tab; refreshFoodBody(); },
  openFood: b => { const x = tmpFoods.get(b.dataset.key); if (x) openAmount(x.food, { last: x.last }); },
  quickLog: b => quickLog(b.dataset.key),
  scan: () => openScanner(),
  newFood: () => openCustomFood(),
  newRecipe: () => openRecipe(),
  editEntry: async b => { const e = await DB.get('foodLog', b.dataset.id); if (!e) return; if (!e.per100) openQuickEntry(e); else openAmount({ ...foodFromEntry(e) }, { entry: e }); },
  chipLog: b => addQuickEntry(b.dataset.name, num(b.dataset.cal), num(b.dataset.p)),
  water: async b => {
    const w = { id: uid(), profileId: state.pid, date: state.date, ts: Date.now(), oz: +b.dataset.oz };
    await DB.put('water', w); toast(`+${w.oz} oz water`, async () => { await DB.del('water', w.id); render(); }); render();
  },
  waterUndo: async () => {
    const list = (await DB.byDay('water', state.pid, state.date)).sort((a, b) => b.ts - a.ts);
    if (list[0]) { await DB.del('water', list[0].id); toast(`Removed ${list[0].oz} oz`); render(); }
  },
  newExercise: () => openExercise(),
  newPlan: () => openPlan(),
  editPlan: async b => { const w = await DB.get('workouts', b.dataset.id); if (w) openPlan(w); },
  startPlan: async b => { const w = await DB.get('workouts', b.dataset.id); if (w) startWorkout(w); },
  startEmpty: () => startWorkout(),
  starterPlans: () => addStarterPlans(),
  moveWorkouts: async b => {
    const from = b.dataset.from, to = state.pid;
    const [plans, lifts] = await Promise.all([DB.all('workouts'), DB.byProfile('lifts', from)]);
    let n = 0;
    for (const w of plans.filter(w => w.profileId === from)) { await DB.put('workouts', { ...w, profileId: to }); n++; }
    for (const l of lifts) await DB.put('lifts', { ...l, profileId: to });
    toast(`Moved ${n} workout${n === 1 ? '' : 's'} to ${prof().name}`); render();
  },
  openSession: b => openSession(b.dataset.id),
  setDone: b => toggleSetDone(+b.dataset.x, +b.dataset.si),
  addSet: async b => { const x = curSession.exercises[+b.dataset.x]; x.sets.push({ lb: null, reps: null, done: false, ...(x.sets[0]?.u ? { u: x.sets[0].u } : {}) }); await saveSession(true); render(); },
  rmSet: async b => { const x = curSession.exercises[+b.dataset.x]; if (x.sets.length > 1) x.sets.pop(); await saveSession(true); render(); },
  addExercise: () => pickExercise(),
  exMenu: b => exerciseMenu(+b.dataset.x),
  finishSession: () => finishSession(),
  deleteSession: async () => {
    const l = curSession; if (!l) return;
    if (!confirm(l.finishedAt ? 'Delete this workout from your history?' : 'Discard this workout?')) return;
    clearTimeout(saveTimer); await DB.del('lifts', l.id); stopRest(); curSession = null; state.view = sessionHome(l); render();
    toast(l.finishedAt ? 'Workout deleted' : 'Workout discarded', async () => { await DB.put('lifts', l); render(); });
  },
  ...PLAN_ACTIONS,
  liftHistory: b => liftHistory(b.dataset.name),
  editExercise: async b => { const e = await DB.get('exercise', b.dataset.id); if (e) e.planKey ? openPlanCardio(e.planKey, e) : openExercise(e); },
  againExercise: async b => { const e = await DB.get('exercise', b.dataset.id); if (e) e.planKey ? openPlanCardio(e.planKey, e, { copy: true }) : openExercise(e, { copy: true }); },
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
  restSec: async b => { state.settings.restSec = +b.dataset.v; await DB.put('kv', state.settings, 'settings'); render(); },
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
    if (ev.target.id === 'plan-ex') { state.planEx = ev.target.value; render(); return; }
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
