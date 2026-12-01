// Lineup Nine - browser controller.
import { PlayerIndex, careerLabel, normalize } from './search.js';
import { positionsFor, ROWS } from './scoring.js';
import * as G from './game.js';
import { easternDateKey, dailyNumber, dailyPuzzleId, msUntilNextEastern } from './daily.js';
import * as store from './storage.js';
import { parseLineup } from './paste.js';

const $ = (sel, el = document) => el.querySelector(sel);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null) n.append(kid.nodeType ? kid : document.createTextNode(kid));
  return n;
};
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

const app = {
  puzzles: [], byId: new Map(), index: null,
  mode: 'daily', today: null, puzzle: null, game: null,
  swapFrom: null, active: -1, hits: [], hit: 0, invalid: new Set(),
};

// ------------------------------------------------------------------ boot

async function boot() {
  try {
    const [puzzles, players] = await Promise.all(['data/puzzles.json', 'data/players.json'].map(async (u) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
      return r.json();
    }));
    app.puzzles = puzzles;
    app.byId = new Map(puzzles.map((p) => [p.id, p]));
    app.index = new PlayerIndex(players);
  } catch (e) {
    $('#p-team').textContent = 'Could not load data';
    $('#msg').textContent = `${e.message}. Serve the app folder over HTTP (see README).`;
    return;
  }
  buildBoard();
  buildPicker();
  bindUI();
  route();
  window.addEventListener('hashchange', route);
  setInterval(checkRollover, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkRollover(); });
}

function route() {
  const h = location.hash.replace(/^#/, '');
  if (h.startsWith('practice')) {
    const id = h.replace(/^practice[-/]?/, '');      // #practice-2007-SDN (also accepts #practice/2007-SDN)
    openPractice(app.byId.has(id) ? id : store.load('practice:last') || randomId());
  } else openDaily();
}

function checkRollover() {
  if (app.mode === 'daily' && easternDateKey() !== app.today) openDaily();
  if (app.mode === 'daily' && G.isDone(app.game)) renderResult();
}

const randomId = (avoid) => {
  let id;
  do { id = app.puzzles[Math.floor(Math.random() * app.puzzles.length)].id; } while (id === avoid && app.puzzles.length > 1);
  return id;
};

// ------------------------------------------------------------------ modes

function openDaily() {
  app.mode = 'daily';
  app.today = easternDateKey();
  const id = dailyPuzzleId(app.today, app.puzzles.map((p) => p.id));
  loadGame(app.byId.get(id), 'daily', app.today);
  if (location.hash && location.hash !== '#daily') setHash('#daily');
}

function openPractice(id) {
  app.mode = 'practice';
  store.save('practice:last', id);
  loadGame(app.byId.get(id), 'practice');
  const want = `#practice-${id}`;
  if (location.hash !== want) setHash(want);
}

// Plain #name hashes only, so links work in hosts that pass nothing else through.
function setHash(h) {
  try { history.replaceState(null, '', h); } catch { /* sandboxed host: keep the current address */ }
}

function loadGame(puzzle, mode, day = null) {
  app.puzzle = puzzle;
  const key = store.gameKey(mode, mode === 'daily' ? day : puzzle.id);
  const saved = store.load(key);
  app.game = G.isValidState(saved, puzzle)
    ? saved
    : G.newGame(puzzle, { mode, day, number: day ? dailyNumber(day) : null });
  app.gameKey = key;
  app.swapFrom = null;
  app.invalid.clear();
  hideSuggest();
  setMsg('');
  renderAll();
  persist();
}

function persist() { store.save(app.gameKey, app.game); }

function update(next) {
  if (next === app.game) return false;
  app.game = next;
  persist();
  return true;
}

// ------------------------------------------------------------------ board

function buildBoard() {
  const board = $('#board');
  for (let i = 0; i < ROWS; i++) {
    const li = el('li', { class: 'row', 'data-i': i },
      el('button', { type: 'button', class: 'slot', 'data-act': 'swap', 'aria-label': `Batting ${ordinal(i + 1)}. Tap to swap.` },
        el('span', { class: 'slot-n', text: String(i + 1) })),
      el('div', { class: 'pcell' },
        el('input', {
          class: 'pname', type: 'text', inputmode: 'search', enterkeyhint: 'next', autocomplete: 'off',
          autocorrect: 'off', autocapitalize: 'words', spellcheck: 'false', placeholder: 'Player',
          'aria-label': `Batting ${ordinal(i + 1)}: player`, 'aria-autocomplete': 'list', 'aria-controls': 'suggest',
        }),
        el('span', { class: 'mk mark-player', 'aria-hidden': 'true' }),
        el('span', { class: 'pmeta' })),
      el('div', { class: 'poscell' },
        el('select', { class: 'pos', 'aria-label': `Batting ${ordinal(i + 1)}: position` }),
        el('span', { class: 'mk mark-pos', 'aria-hidden': 'true' })),
      el('div', { class: 'move' },
        el('button', { type: 'button', class: 'mv', 'data-act': 'up', 'aria-label': `Move row ${i + 1} up`, text: '▲' }),
        el('button', { type: 'button', class: 'mv', 'data-act': 'down', 'aria-label': `Move row ${i + 1} down`, text: '▼' })),
      el('span', { class: 'fbtext sr-only' }));
    board.append(li);
  }
}

const rowEl = (i) => $(`#board .row[data-i="${i}"]`);

function setPositionOptions() {
  const opts = positionsFor(app.puzzle.league);
  for (let i = 0; i < ROWS; i++) {
    const sel = $('.pos', rowEl(i));
    sel.replaceChildren(el('option', { value: '', text: 'Pos' }), ...opts.map((p) => el('option', { value: p, text: p })));
  }
}

const PLAYER_GLYPH = (f) => (f.player === 'green' ? '✓' : f.player === 'yellow' ? (f.arrow === 'up' ? '↑' : '↓') : '✗');
const yy = (y) => `’${String(y).slice(2)}`;

/** "’04–’05", "’03, ’05–’06" */
function yearsText(years) {
  const parts = [];
  for (let k = 0; k < years.length;) {
    let j = k;
    while (j + 1 < years.length && years[j + 1] === years[j] + 1) j++;
    parts.push(j > k ? `${yy(years[k])}–${yy(years[j])}` : yy(years[k]));
    k = j + 1;
  }
  return parts.join(', ');
}

/** The one-line roster hint under a player who isn't in the lineup. */
function hintText(hint, pid) {
  const z = app.puzzle;
  if (hint === 'roster') return `On the ${z.year} roster`;
  if (hint === 'pitcher') return 'Starter, but one pitcher only';
  if (hint === 'nearby') return `With ${z.abbr} ${yearsText(z.nearby[pid] || [])}, not ${z.year}`;
  return `Not with ${z.abbr} ${yy(z.year - 3)}–${yy(z.year + 3)}`;
}

function speakRow(i, f, posSame, locked) {
  if (!f) return '';
  const who = f.player === 'green' ? 'right player, right slot'
    : f.player === 'yellow' ? `in the lineup, bats ${f.arrow === 'up' ? 'earlier' : 'later'}`
      : `not in the lineup; ${hintText(f.hint, app.game.rows[i].pid)}`;
  const pos = f.pos === 'none' ? '' : posSame ? `; position ${f.pos === 'green' ? 'right' : 'wrong'}` : '';
  return `Row ${i + 1}: ${who}${pos}.${locked ? ' Locked.' : ''}`;
}

function renderBoard() {
  const g = app.game;
  const last = g.attempts[g.attempts.length - 1];
  const done = G.isDone(g);
  for (let i = 0; i < ROWS; i++) {
    const li = rowEl(i);
    const r = g.rows[i];
    const locked = g.locked[i];
    const input = $('.pname', li);
    const sel = $('.pos', li);
    const p = r.pid ? app.index.get(r.pid) : null;
    const shown = p ? p.name : r.text;
    if (document.activeElement !== input || (input.value !== shown && p)) input.value = shown;
    sel.value = r.pos;
    input.disabled = sel.disabled = locked || done;
    li.classList.toggle('locked', locked);
    li.classList.toggle('done', done);
    li.classList.toggle('swap-from', app.swapFrom === i);
    li.classList.toggle('invalid', app.invalid.has(i));
    $('.slot', li).disabled = locked || done;
    li.querySelectorAll('.mv').forEach((b) => { b.disabled = locked || done; });

    // Feedback from the latest try, shown while the row still holds the player it judged.
    const f = last && last.rows[i].pid && last.rows[i].pid === r.pid ? last.result.rows[i] : null;
    const posSame = f && last.rows[i].pos === r.pos;
    li.dataset.player = f ? f.player : '';
    setMark($('.mark-player', li), f && f.player, f ? PLAYER_GLYPH(f) : '');
    setMark($('.mark-pos', li), posSame && f.pos !== 'none' && f.pos, posSame && f.pos !== 'none' ? (f.pos === 'green' ? '✓' : '✗') : '');
    const meta = $('.pmeta', li);
    meta.textContent = f && f.player === 'gray' ? hintText(f.hint, r.pid) : p ? careerLabel(p) : '';
    meta.classList.toggle('hint', !!(f && f.player === 'gray'));
    $('.fbtext', li).textContent = speakRow(i, f, posSame, locked);
    $('.slot', li).setAttribute('aria-label', `Batting ${ordinal(i + 1)}${locked ? ', locked' : '. Tap to swap.'}`);
  }
  renderMeter();
}

function setMark(node, color, text) {
  node.className = node.className.replace(/\sfb-\w+/g, '');
  node.textContent = text || '';
  if (color) node.classList.add(`fb-${color}`);
  node.hidden = !text;
}

function renderMeter() {
  const n = G.lockedCount(app.game);
  const m = $('#lock-meter');
  m.replaceChildren(
    el('span', { class: 'pips', 'aria-hidden': 'true' },
      Array.from({ length: ROWS }, (_, k) => el('span', { class: `pip ${app.game.locked[k] ? 'on' : ''}` }))),
    el('span', { class: 'meter-n', text: `${n}/9 locked` }));
}

function renderHead() {
  const z = app.puzzle, g = app.game;
  $('#p-year').textContent = z.year;
  $('#p-team').textContent = z.name;
  $('#p-league').textContent = z.league;
  $('#p-league').title = z.league === 'AL' ? 'American League: DH lineup' : 'National League: the pitcher bats';
  $('#p-label').textContent = app.mode === 'daily' ? `Daily #${g.number} · ${fmtDate(g.day)}` : `Practice · ${z.w}–${z.l} season`;
  const n = g.attempts.length;
  const done = G.isDone(g);
  $('#p-tries').replaceChildren(
    ...Array.from({ length: G.MAX_ATTEMPTS }, (_, k) => el('span', { class: `try-dot ${k < n ? 'used' : ''} ${k === n && !done ? 'now' : ''}` })),
    el('span', { class: 'tries-label', text: done ? 'Final' : `Try ${n + 1} of ${G.MAX_ATTEMPTS}` }));
  $('#tab-daily').setAttribute('aria-selected', String(app.mode === 'daily'));
  $('#tab-practice').setAttribute('aria-selected', String(app.mode === 'practice'));
  $('#practice-picker').hidden = app.mode !== 'practice';
  if (app.mode === 'practice') {
    $('#pick-team').value = z.franch;
    $('#pick-year').value = String(z.year);
    refreshTeamNames(z.year);
  }
  $('#p-intro').hidden = n > 0;
  $('#actions').hidden = done;
  $('#legend').hidden = !n || done;
}

const fmtDate = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function renderAll() {
  setPositionOptions();
  renderHead();
  renderBoard();
  renderResult();
  const ls = $('#linescore');
  const show = app.game.attempts.length > 0 && !G.isDone(app.game);
  ls.hidden = !show;
  ls.replaceChildren(...(show ? [lineScore()] : []));
}

// ------------------------------------------------------------------ line score

const LS_GLYPH = { green: '✓', yellow: '•', gray: '' };

/** Scorecard-style grid: one line per try, one column per batting slot, locked total at the end. */
function lineScore() {
  const g = app.game;
  const head = el('tr', {}, el('th', { scope: 'col', class: 'ls-try', text: '' }),
    ...Array.from({ length: ROWS }, (_, k) => el('th', { scope: 'col', text: String(k + 1) })),
    el('th', { scope: 'col', class: 'ls-total', text: 'Locked' }));
  const body = g.attempts.map((a, k) => el('tr', {},
    el('th', { scope: 'row', class: 'ls-try', text: `Try ${k + 1}` }),
    ...a.result.rows.map((f, i) => {
      const color = f.locked ? 'green' : f.player === 'gray' ? 'gray' : 'yellow';
      const label = f.locked ? 'locked' : f.player === 'gray' ? 'not in lineup' : 'in lineup, not locked';
      return el('td', {}, el('span', { class: `ls-cell fb-${color}`, title: `${i + 1}: ${label}`, 'aria-label': `${i + 1}: ${label}`, text: LS_GLYPH[color] }));
    }),
    el('td', { class: 'ls-total', text: String(a.result.locked) })));
  for (let k = g.attempts.length; k < G.MAX_ATTEMPTS && !G.isDone(g); k++) {
    body.push(el('tr', { class: 'ls-future' }, el('th', { scope: 'row', class: 'ls-try', text: `Try ${k + 1}` }),
      ...Array.from({ length: ROWS }, () => el('td', {}, el('span', { class: 'ls-cell' }))), el('td', { class: 'ls-total', text: '' })));
  }
  return el('div', { class: 'linescore' },
    el('table', {}, el('caption', { class: 'sr-only', text: 'Line score: rows locked on each try' }), el('thead', {}, head), el('tbody', {}, body)));
}

// ------------------------------------------------------------------ result / reveal

let countdownTimer = null;

function renderResult() {
  const g = app.game, z = app.puzzle;
  const box = $('#result');
  clearInterval(countdownTimer);
  if (!G.isDone(g)) { box.hidden = true; box.replaceChildren(); return; }
  recordIfNeeded();
  const locked = G.lockedCount(g);
  const tries = g.attempts.length;
  const last = g.attempts[tries - 1];
  const perfect = locked === ROWS;

  const kicker = perfect ? (tries === 1 ? 'Perfect card, first try' : `Perfect card in ${tries} tries`) : 'Final card';
  const sub = perfect
    ? 'All nine locked.'
    : `${last.result.found} of 9 players found · ${ROWS - locked} ${ROWS - locked === 1 ? 'row' : 'rows'} left open`;

  const ans = el('ol', { class: 'answer' });
  z.lineup.forEach(([pid, pos], i) => {
    const p = app.index.get(pid);
    const isP = i === z.pitcherSlot;
    const got = g.locked[i];
    const mine = !got && g.rows[i].pid ? app.index.get(g.rows[i].pid) : null;
    ans.append(el('li', { class: got ? 'got' : 'missed' },
      el('span', { class: 'a-n', text: String(i + 1) }),
      el('span', { class: 'a-name' }, p ? p.name : pid,
        isP ? el('span', { class: 'a-sub', text: `or any of ${z.pitchers.length} pitchers with 5+ starts` }) : null,
        mine ? el('span', { class: 'a-sub', text: `You had ${mine.name}, ${g.rows[i].pos}` }) : null),
      el('span', { class: 'a-pos', text: pos }),
      el('span', { class: `mk ${got ? 'fb-green' : 'fb-none'}`, 'aria-label': got ? 'locked' : 'missed', text: got ? '✓' : '–' })));
  });
  const ex = z.example;
  const exDate = new Date(`${ex.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const games = z.league === 'AL' ? 'DH games' : 'non-DH games';

  box.replaceChildren(...[
    el('div', { class: 'result-head' },
      el('p', { class: 'result-kicker', text: kicker }),
      el('h2', { class: 'result-score', id: 'result-title' },
        el('span', { class: 'big', text: String(locked) }), el('span', { class: 'of', text: '/9 locked' })),
      el('p', { class: 'result-sub', text: sub })),
    lineScore(),
    el('div', { class: 'share-row' },
      el('button', { type: 'button', class: 'btn-primary', id: 'btn-share', onclick: share, text: 'Share result' }),
      app.mode === 'practice'
        ? el('button', { type: 'button', class: 'btn-secondary', onclick: () => openPractice(randomId(z.id)), text: 'Next team' })
        : el('button', { type: 'button', class: 'btn-secondary', onclick: () => { location.hash = '#practice'; }, text: 'Play practice' })),
    el('pre', { class: 'share-preview', id: 'share-preview', hidden: true, text: shareText() }),
    app.mode === 'daily' ? el('p', { class: 'countdown', id: 'countdown' }) : null,
    el('h3', { class: 'answer-title', text: `${z.year} ${z.name}` }),
    ans,
    el('p', { class: 'freq' },
      `This exact lineup started ${z.freq} of ${z.eligible} ${games}; the team used ${z.distinct} different lineups. `,
      `First used ${exDate}, ${ex.home ? 'vs' : 'at'} ${ex.oppAbbr}.`),
    z.pitcherSlot != null
      ? el('details', { class: 'pitchers' }, el('summary', { text: 'Pitchers who count in the pitcher’s slot' }),
        el('p', { class: 'small', text: z.pitchers.map(([pid, n]) => `${app.index.get(pid)?.name || pid} (${n} starts)`).join(' · ') }))
      : null,
    app.mode === 'practice' ? el('button', { type: 'button', class: 'btn-link', onclick: replay, text: 'Replay this team' }) : null,
  ].filter(Boolean));
  box.hidden = false;
  if (app.mode === 'daily') {
    const tick = () => {
      const ms = msUntilNextEastern();
      const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
      const c = $('#countdown');
      if (c) c.textContent = `Next Daily in ${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }
}

function replay() {
  update(G.newGame(app.puzzle, { mode: 'practice' }));
  app.invalid.clear();
  renderAll();
  setMsg('');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function recordIfNeeded() {
  const g = app.game;
  if (g.recorded) return;
  const locked = G.lockedCount(g);
  store.saveStats(store.recordResult(store.loadStats(), { mode: g.mode, day: g.day, locked, perfect: locked === ROWS }));
  update({ ...g, recorded: true });
}

const EMOJI = { green: '🟩', yellow: '🟨', gray: '⬛' };

/** Spoiler-free: one line of nine squares per try, plus the locked count. */
function shareText() {
  const g = app.game, z = app.puzzle;
  const locked = G.lockedCount(g);
  const head = app.mode === 'daily' ? `Lineup Nine #${g.number} · ${z.year} ${z.abbr}` : `Lineup Nine · ${z.year} ${z.abbr}`;
  const score = locked === ROWS ? `⚾ 9/9 in ${g.attempts.length}` : `⚾ ${locked}/9`;
  const lines = g.attempts.map((a) => a.result.rows.map((f) => EMOJI[f.locked ? 'green' : f.player === 'gray' ? 'gray' : 'yellow']).join(''));
  return [head, score, ...lines].join('\n');
}

async function share() {
  const text = shareText();
  // Copy first, inside the tap, so it works where the share sheet is unavailable.
  try {
    await navigator.clipboard.writeText(text);
    flash($('#btn-share'), 'Copied to clipboard');
    return;
  } catch { /* try the share sheet */ }
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch { /* fall through */ }
  const pre = $('#share-preview');
  if (pre) { pre.hidden = false; getSelection()?.selectAllChildren(pre); }
  flash($('#btn-share'), 'Copy the text below');
}

function flash(btn, text) {
  if (!btn) return;
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => { btn.textContent = old; }, 1800);
}

// ------------------------------------------------------------------ autocomplete

function showSuggest(i) {
  const input = $('.pname', rowEl(i));
  const q = input.value;
  app.active = i;
  app.hits = q.trim().length >= 2 ? app.index.search(q, { limit: 8, year: app.puzzle.year }) : [];
  app.hit = 0;
  const box = $('#suggest');
  if (!app.hits.length) {
    box.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    if (q.trim().length >= 2) { box.replaceChildren(el('li', { class: 'none', text: 'No MLB player found' })); box.hidden = false; placeSuggest(i); }
    return;
  }
  const known = G.knowledge(app.game, app.puzzle);
  const rowOf = new Map(app.game.rows.map((r, j) => [r.pid, j]).filter(([pid, j]) => pid && j !== i));
  box.replaceChildren(...app.hits.map((p, k) => {
    const tag = rowOf.has(p.id) ? ['row', `Row ${rowOf.get(p.id) + 1}`]
      : known.get(p.id) === 'out' ? ['out', 'Not in lineup'] : known.get(p.id) === 'in' ? ['in', 'In lineup'] : null;
    return el('li', {
      role: 'option', id: `sg-${k}`, class: `${k === 0 ? 'on' : ''} ${tag ? `tag-${tag[0]}` : ''}`, 'data-k': k, 'aria-selected': String(k === 0),
    }, el('span', { class: 'sg-name' }, p.name, tag ? el('span', { class: `sg-tag sg-${tag[0]}`, text: tag[1] }) : null),
    el('span', { class: 'sg-meta', text: careerLabel(p) }));
  }));
  box.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-activedescendant', 'sg-0');
  placeSuggest(i);
}

function placeSuggest(i) {
  const box = $('#suggest');
  const cell = $('.pcell', rowEl(i));
  const card = box.offsetParent || box.parentElement;
  const c = cell.getBoundingClientRect(), k = card.getBoundingClientRect();
  box.style.top = `${c.bottom - k.top + 2}px`;
  box.style.left = `${Math.max(8, c.left - k.left)}px`;
  box.style.right = '8px';
}

function hideSuggest() {
  const box = $('#suggest');
  box.hidden = true;
  app.hits = [];
  if (app.active >= 0) $('.pname', rowEl(app.active))?.setAttribute('aria-expanded', 'false');
}

function highlight(k) {
  const items = [...$('#suggest').children];
  if (!items.length || !app.hits.length) return;
  app.hit = (k + app.hits.length) % app.hits.length;
  items.forEach((li, j) => { li.classList.toggle('on', j === app.hit); li.setAttribute('aria-selected', String(j === app.hit)); });
  $('.pname', rowEl(app.active)).setAttribute('aria-activedescendant', `sg-${app.hit}`);
  items[app.hit].scrollIntoView({ block: 'nearest' });
}

function choose(i, p) {
  update(G.setRow(app.game, i, { pid: p.id, text: p.name }));
  app.invalid.delete(i);
  hideSuggest();
  renderBoard();
  const li = rowEl(i);
  const sel = $('.pos', li);
  if (!app.game.rows[i].pos) sel.focus();
  else focusNextEmpty(i);
}

function focusNextEmpty(i) {
  for (let j = i + 1; j < ROWS; j++) {
    if (!app.game.locked[j] && !app.game.rows[j].pid) { $('.pname', rowEl(j)).focus(); return; }
  }
}

// ------------------------------------------------------------------ events

function bindUI() {
  const board = $('#board');

  board.addEventListener('input', (e) => {
    if (!e.target.classList.contains('pname')) return;
    const i = +e.target.closest('.row').dataset.i;
    update(G.setRow(app.game, i, { pid: null, text: e.target.value }));
    app.invalid.delete(i);
    renderBoard();
    showSuggest(i);
  });

  board.addEventListener('focusin', (e) => {
    if (e.target.classList.contains('pname')) {
      const i = +e.target.closest('.row').dataset.i;
      if (!app.game.rows[i].pid && e.target.value) showSuggest(i);
      else if (app.game.rows[i].pid) e.target.select();
    }
  });

  board.addEventListener('focusout', (e) => {
    if (!e.target.classList.contains('pname')) return;
    const i = +e.target.closest('.row').dataset.i;
    setTimeout(() => {
      if (document.activeElement === e.target) return;
      if (app.active === i) hideSuggest();
      // Auto-resolve an exactly typed, unambiguous name.
      const r = app.game.rows[i];
      if (!r.pid && r.text) {
        const res = app.index.resolve(r.text, { year: app.puzzle.year });
        if (res.player && !res.ambiguous && res.player.norm === normalize(r.text)) {
          update(G.setRow(app.game, i, { pid: res.player.id, text: res.player.name }));
          renderBoard();
        }
      }
    }, 150);
  });

  board.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('pname')) return;
    const i = +e.target.closest('.row').dataset.i;
    const open = !$('#suggest').hidden && app.hits.length && app.active === i;
    if (e.key === 'ArrowDown' && open) { e.preventDefault(); highlight(app.hit + 1); }
    else if (e.key === 'ArrowUp' && open) { e.preventDefault(); highlight(app.hit - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (open) choose(i, app.hits[app.hit]);
      else if (app.game.rows[i].pid) $('.pos', rowEl(i)).focus();
    } else if (e.key === 'Escape') hideSuggest();
  });

  board.addEventListener('change', (e) => {
    if (!e.target.classList.contains('pos')) return;
    const i = +e.target.closest('.row').dataset.i;
    update(G.setRow(app.game, i, { pos: e.target.value }));
    app.invalid.delete(i);
    renderBoard();
    if (e.target.value && !app.game.rows[i + 1]?.pid) focusNextEmpty(i);
  });

  board.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const i = +btn.closest('.row').dataset.i;
    const act = btn.dataset.act;
    if (act === 'up' || act === 'down') {
      const dir = act === 'up' ? -1 : 1;
      const j = G.moveTarget(app.game, i, dir);
      update(G.moveRow(app.game, i, dir));
      app.swapFrom = null;
      showSwapHint();
      renderBoard();
      if (j >= 0) rowEl(j).querySelector(`.mv[data-act="${act}"]`)?.focus();
    } else if (act === 'swap') {
      if (app.swapFrom === null) app.swapFrom = i;
      else if (app.swapFrom === i) app.swapFrom = null;
      else {
        update(G.swapRows(app.game, app.swapFrom, i));
        app.swapFrom = null;
      }
      showSwapHint();
      renderBoard();
    }
  });

  $('#suggest').addEventListener('pointerdown', (e) => e.preventDefault()); // keep input focus
  $('#suggest').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-k]');
    if (li && app.active >= 0) choose(app.active, app.hits[+li.dataset.k]);
  });
  window.addEventListener('resize', () => { if (!$('#suggest').hidden && app.active >= 0) placeSuggest(app.active); });

  $('#btn-submit').addEventListener('click', onSubmit);

  $('#tab-daily').addEventListener('click', () => { location.hash = '#daily'; });
  $('#tab-practice').addEventListener('click', () => { location.hash = '#practice'; });
  $('#btn-help').addEventListener('click', () => $('#dlg-help').showModal());
  $('#btn-stats').addEventListener('click', openStats);
  $('#btn-random').addEventListener('click', () => openPractice(randomId(app.puzzle?.id)));
  $('#pick-team').addEventListener('change', pickChanged);
  $('#pick-year').addEventListener('change', pickChanged);
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  // paste
  $('#btn-paste').addEventListener('click', () => { $('#paste-preview').replaceChildren(); $('#paste-apply').disabled = true; $('#dlg-paste').showModal(); $('#paste-text').focus(); });
  $('#paste-text').addEventListener('input', previewPaste);
  $('#paste-cancel').addEventListener('click', () => $('#dlg-paste').close());
  $('#paste-apply').addEventListener('click', applyPaste);

}

function showSwapHint() {
  const h = $('#swap-hint');
  if (app.swapFrom === null) { h.hidden = true; return; }
  h.hidden = false;
  h.textContent = `Swapping row ${app.swapFrom + 1}: tap another batting number (or the same one to cancel).`;
}

function setMsg(text, kind = '') {
  const m = $('#msg');
  m.className = `msg ${kind}`;
  if (Array.isArray(text)) m.replaceChildren(el('ul', {}, text.map((t) => el('li', { text: t }))));
  else m.textContent = text;
}

function onSubmit() {
  hideSuggest();
  const { state, error, result } = G.submit(app.game, app.puzzle);
  if (error) {
    app.invalid = new Set(error.errors.flatMap((x) => [x.row, x.also]).filter((r) => r != null && r >= 0));
    const msgs = [...new Set(error.errors.map((x) => x.msg))];
    setMsg([`Not submitted, so no try used. ${summarizeErrors(error.errors)}`, ...msgs.slice(0, 3),
      ...(msgs.length > 3 ? [`and ${msgs.length - 3} more`] : [])], 'error');
    renderBoard();
    return;
  }
  app.invalid.clear();
  app.swapFrom = null;
  showSwapHint();
  const before = G.lockedCount(app.game);
  update(state);
  const locked = G.lockedCount(state);
  const pending = result.found - result.locked;
  if (state.status === 'playing') {
    const gained = locked - before;
    setMsg(`${gained ? `+${gained} locked. ` : 'No new rows locked. '}`
      + (pending ? `${pending} more ${pending === 1 ? 'player is' : 'players are'} in the lineup but not locked yet.`
        : 'Every other player is wrong; check the hints.'), 'ok');
  } else setMsg('');
  renderAll();
  reveal();
  if (G.isDone(state)) setTimeout(() => $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' }), reducedMotion() ? 0 : 700);
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Stagger the marks in, top to bottom: the one animated moment in the game. */
function reveal() {
  if (reducedMotion()) return;
  const rows = [...document.querySelectorAll('#board .row')];
  rows.forEach((li, k) => {
    li.style.setProperty('--d', `${k * 55}ms`);
    li.classList.remove('reveal');
    void li.offsetWidth;   // restart the animation
    li.classList.add('reveal');
  });
  setTimeout(() => rows.forEach((li) => li.classList.remove('reveal')), 1200);
}

function summarizeErrors(errors) {
  const n = (k) => errors.filter((e) => e.kind === k).length;
  const missing = n('player') + n('unpicked');
  const parts = [];
  if (missing) parts.push(`${missing} ${missing === 1 ? 'row needs' : 'rows need'} a player`);
  if (n('pos')) parts.push(`${n('pos')} ${n('pos') === 1 ? 'needs' : 'need'} a position`);
  return parts.length ? `${parts.join(', ')}.` : '';
}

// ------------------------------------------------------------------ practice picker

function buildPicker() {
  const teams = new Map();
  for (const z of app.puzzles) teams.set(z.franch, z);
  const ts = $('#pick-team');
  [...teams.values()].sort((a, b) => a.name.localeCompare(b.name))
    .forEach((z) => ts.append(el('option', { value: z.franch, text: z.name })));
  const years = [...new Set(app.puzzles.map((z) => z.year))].sort();
  $('#pick-year').append(...years.map((y) => el('option', { value: String(y), text: String(y) })));
}

function refreshTeamNames(year) {
  for (const o of $('#pick-team').options) {
    const z = app.puzzles.find((p) => p.franch === o.value && p.year === year);
    if (z) o.textContent = z.name;
  }
}

function pickChanged() {
  const f = $('#pick-team').value, y = +$('#pick-year').value;
  const z = app.puzzles.find((p) => p.franch === f && p.year === y);
  if (z) openPractice(z.id);
}

// ------------------------------------------------------------------ paste

let pasteRows = [];

function previewPaste() {
  const lines = parseLineup($('#paste-text').value).slice(0, ROWS);
  const allowed = new Set(positionsFor(app.puzzle.league));
  pasteRows = lines.map((l) => {
    const res = l.name ? app.index.resolve(l.name, { year: app.puzzle.year }) : { player: null };
    return { ...l, player: res.player, ambiguous: res.ambiguous, posOk: !l.pos || allowed.has(l.pos) };
  });
  const box = $('#paste-preview');
  box.replaceChildren(el('ol', {}, pasteRows.map((r, i) => {
    const locked = app.game.locked[i];
    return el('li', { class: locked ? 'skip' : r.player ? (r.ambiguous ? 'warn' : 'good') : 'bad' },
      locked ? `Locked — kept` : r.player ? `${r.player.name} (${careerLabel(r.player)})` : `“${r.name}” not found`,
      !locked && r.pos ? ` · ${r.pos}${r.posOk ? '' : ' (not used in this league)'}` : '',
      !locked && !r.pos ? ' · no position' : '',
      !locked && r.ambiguous ? ' · check: several players share this name' : '');
  })));
  if (lines.length && lines.length !== ROWS) box.append(el('p', { class: 'small', text: `${lines.length} of 9 lines.` }));
  $('#paste-apply').disabled = !lines.length;
}

function applyPaste() {
  const entries = pasteRows.map((r) => ({
    pid: r.player ? r.player.id : null,
    text: r.player ? r.player.name : r.name,
    pos: r.posOk ? r.pos : '',
  }));
  update(G.fillRows(app.game, entries));
  app.invalid.clear();
  $('#dlg-paste').close();
  $('#paste-text').value = '';
  renderBoard();
  setMsg('Lineup filled. Check the rows, then submit.');
}

// ------------------------------------------------------------------ stats

function openStats() {
  const s = store.loadStats();
  const d = s.daily, p = s.practice;
  const avg = (t) => { const v = store.averageLocked(t); return v == null ? '–' : v.toFixed(1); };
  const tile = (v, l) => el('div', { class: 'tile' }, el('span', { class: 'tile-v', text: String(v) }), el('span', { class: 'tile-l', text: l }));
  const maxN = Math.max(1, ...store.DIST_BUCKETS.map(([k]) => d.dist[k] || 0));
  const n = G.lockedCount(app.game);
  const todays = app.mode === 'daily' && G.isDone(app.game) ? (n >= 5 ? String(n) : '0') : null;
  $('#stats-body').replaceChildren(
    el('h3', { text: 'Daily' }),
    el('div', { class: 'tiles' },
      tile(d.played, 'Played'), tile(d.played ? `${Math.round((100 * d.perfect) / d.played)}%` : '–', 'Perfect'),
      tile(store.currentStreak(s, easternDateKey()), 'Streak'), tile(d.maxStreak, 'Longest')),
    el('p', { class: 'dist-title', text: `Rows locked · average ${avg(d)}` }),
    el('div', { class: 'dist' }, store.DIST_BUCKETS.map(([k, label]) => el('div', { class: `dist-row ${k === todays ? 'today' : ''}` },
      el('span', { class: 'dist-l', text: label }),
      el('span', { class: 'dist-track' }, el('span', { class: 'dist-fill', style: `width:${(100 * (d.dist[k] || 0)) / maxN}%` })),
      el('span', { class: 'dist-n', text: String(d.dist[k] || 0) })))),
    el('p', { class: 'small', text: 'Your streak grows each day you finish the Daily.' }),
    el('h3', { text: 'Practice' }),
    el('div', { class: 'tiles' }, tile(p.played, 'Played'), tile(p.perfect, 'Perfect'), tile(avg(p), 'Avg locked')),
  );
  $('#dlg-stats').showModal();
}

boot();
