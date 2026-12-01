import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreLineup, answerRows, validate, hintFor } from '../app/js/scoring.js';

const puzzles = JSON.parse(readFileSync(new URL('../app/data/puzzles.json', import.meta.url)));
const byId = (id) => puzzles.find((p) => p.id === id);

// A small synthetic AL puzzle so the rules are easy to follow.
const POS = ['CF', 'SS', 'DH', '3B', 'C', 'RF', '1B', 'LF', '2B'];
function synth() {
  return {
    id: 'TEST', league: 'AL', year: 2007, pitcherSlot: null, pitchers: [],
    lineup: POS.map((p, i) => [`t${i}`, p]),
    roster: [...POS.map((_, i) => `t${i}`), 'bench'],
    nearby: { near: [2004, 2005] },
  };
}
const key = (z) => answerRows(z);

test('the score is rows locked; only all nine is perfect', () => {
  const z = synth();
  const r = scoreLineup(z, key(z));
  assert.equal(r.locked, 9);
  assert.equal(r.perfect, true);
  const rows = key(z);
  rows[0] = { pid: 't0', pos: 'LF' };
  rows[7] = { pid: 't7', pos: 'CF' };
  const r2 = scoreLineup(z, rows);
  assert.equal(r2.locked, 7);
  assert.equal(r2.found, 9);
  assert.equal(r2.perfect, false);
});

test('green player + green position locks; either one alone does not', () => {
  const z = synth();
  const rows = key(z);
  rows[3] = { pid: 't3', pos: 'SS' };        // right player, right slot, wrong position
  const r = scoreLineup(z, rows);
  assert.equal(r.rows[3].player, 'green');
  assert.equal(r.rows[3].pos, 'gray');
  assert.equal(r.rows[3].locked, false);
});

test('a lineup player in the wrong slot is yellow with an arrow; his position is judged for him', () => {
  const z = synth();
  const rows = key(z);
  [rows[0], rows[4]] = [rows[4], rows[0]];   // t0 (bats 1st) now in row 5, t4 (bats 5th) in row 1
  const r = scoreLineup(z, rows);
  assert.deepEqual([r.rows[4].player, r.rows[4].arrow], ['yellow', 'up']);
  assert.deepEqual([r.rows[0].player, r.rows[0].arrow], ['yellow', 'down']);
  assert.equal(r.rows[4].pos, 'green', 'right position for that player, even in the wrong slot');
  assert.equal(r.rows[4].locked, false);
  assert.equal(r.locked, 7);
});

test('players not in the lineup are gray, with an information-only hint', () => {
  const z = synth();
  const rows = key(z);
  rows[6] = { pid: 'bench', pos: '1B' };
  rows[7] = { pid: 'near', pos: 'LF' };
  rows[8] = { pid: 'nobody01', pos: '2B' };
  const r = scoreLineup(z, rows);
  assert.deepEqual(r.rows.slice(6).map((f) => [f.player, f.pos, f.hint]),
    [['gray', 'none', 'roster'], ['gray', 'none', 'nearby'], ['gray', 'none', 'none']]);
  assert.equal(r.locked, 6, 'hints never add to the score');
  assert.equal(r.found, 6);
});

test('three-season window is inclusive (real data)', () => {
  // Robin Ventura: Yankee in 2003 only. 2006 - 3 = 2003 -> nearby. 2007 - 4 -> not.
  assert.deepEqual(byId('2006-NYA').nearby.venturo01, [2003]);
  assert.equal(byId('2007-NYA').nearby.venturo01, undefined);
  // Ichiro: Yankee from 2012. 2009 + 3 = 2012 -> nearby. 2008 + 4 -> not.
  assert.deepEqual(byId('2009-NYA').nearby.suzukic01, [2012]);
  assert.equal(byId('2008-NYA').nearby.suzukic01, undefined);
  assert.equal(hintFor(byId('2006-NYA'), 'venturo01').type, 'nearby');
  assert.equal(hintFor(byId('2007-NYA'), 'venturo01').type, 'none');
});

test('nearby lists never include the target year or anything beyond +/-3', () => {
  let lo = 0, hi = 0;
  for (const z of puzzles) {
    const roster = new Set(z.roster);
    for (const [pid, years] of Object.entries(z.nearby)) {
      assert.ok(!roster.has(pid), `${z.id}: ${pid} is on the target roster and nearby`);
      for (const y of years) {
        assert.ok(y !== z.year && Math.abs(y - z.year) <= 3, `${z.id}: ${pid} year ${y}`);
        if (y === z.year - 3) lo++;
        if (y === z.year + 3) hi++;
      }
    }
  }
  assert.ok(lo > 0 && hi > 0, 'both window edges are represented');
});

test('NL: only one row can claim the pitcher slot; the other starter gets the pitcher hint', () => {
  const z = byId('2009-PHI');
  const rows = answerRows(z);
  const other = z.pitchers.map(([p]) => p).find((p) => p !== rows[z.pitcherSlot].pid);
  rows[0] = { pid: other, pos: 'SS' };
  const r = scoreLineup(z, rows);
  assert.equal(r.rows[z.pitcherSlot].player, 'green');
  assert.deepEqual([r.rows[0].player, r.rows[0].hint], ['gray', 'pitcher']);
});

test('validation rejects duplicates, missing fields and league-invalid positions', () => {
  const z = synth();
  assert.ok(validate(z, key(z)).ok);
  const dup = key(z); dup[1] = { ...dup[0] };
  assert.ok(!validate(z, dup).ok);
  const noPos = key(z); noPos[4] = { pid: 't4', pos: '' };
  assert.equal(validate(z, noPos).errors[0].kind, 'pos');
  const noPlayer = key(z); noPlayer[4] = { pid: null, text: 'Jorge', pos: 'C' };
  assert.equal(validate(z, noPlayer).errors[0].kind, 'unpicked');
  const pInAL = key(z); pInAL[2] = { pid: 't2', pos: 'P' };
  assert.ok(!validate(z, pInAL).ok);
  const dupPos = key(z); dupPos[2] = { pid: 't2', pos: 'CF' };
  const v = validate(z, dupPos);
  assert.deepEqual([v.errors[0].row, v.errors[0].also], [2, 0], 'both rows are reported');
});
