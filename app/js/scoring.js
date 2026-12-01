// Lineup Nine rules. Pure functions, shared by the browser app and the Node tests.
//
// One goal, one score: lock all nine rows in three tries. A row locks when its player,
// position and batting slot are all right. Your score is the number of rows locked (0-9).
//
// Feedback uses three colors on two marks per row:
//   player mark   green  = right player, right slot
//                 yellow = in the lineup, bats earlier (up) or later (down)
//                 gray   = not in the lineup (plus a roster hint: same season / nearby season / neither)
//   position mark green  = right position for that player (wherever he bats)
//                 gray   = wrong position for that player
//                 none   = not shown, because the player isn't in the lineup
// Hints never change the score.

export const ROWS = 9;
export const NEARBY_WINDOW = 3;   // seasons either side, inclusive

export const AL_POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
export const NL_POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
export const positionsFor = (league) => (league === 'AL' ? AL_POSITIONS : NL_POSITIONS);

/** Precompute lookups for a puzzle (cached on the object). */
export function prepare(puzzle) {
  if (puzzle._prep) return puzzle._prep;
  const slotOf = new Map();
  puzzle.lineup.forEach(([pid], i) => {
    if (i !== puzzle.pitcherSlot) slotOf.set(pid, i);
  });
  const pitchers = new Set((puzzle.pitchers || []).map(([pid]) => pid));
  if (puzzle.pitcherSlot != null) pitchers.add(puzzle.lineup[puzzle.pitcherSlot][0]);
  const roster = new Set(puzzle.roster || []);
  const prep = { slotOf, pitchers, roster };
  Object.defineProperty(puzzle, '_prep', { value: prep, enumerable: false });
  return prep;
}

/** Validation. Invalid lineups do not use a try. */
export function validate(puzzle, rows) {
  const errors = [];
  const allowed = new Set(positionsFor(puzzle.league));
  const seenP = new Map();
  const seenPos = new Map();
  rows.forEach((r, i) => {
    const n = i + 1;
    if (!r.pid) {
      errors.push({ row: i, kind: r.text ? 'unpicked' : 'player', msg: r.text ? `Row ${n}: pick “${r.text}” from the list` : `Row ${n} needs a player` });
    } else if (seenP.has(r.pid)) {
      errors.push({ row: i, also: seenP.get(r.pid), kind: 'dupPlayer', msg: `Rows ${seenP.get(r.pid) + 1} and ${n} have the same player` });
    } else seenP.set(r.pid, i);
    if (!r.pos) errors.push({ row: i, kind: 'pos', msg: `Row ${n} needs a position` });
    else if (!allowed.has(r.pos)) errors.push({ row: i, kind: 'league', msg: `Row ${n}: ${puzzle.league} lineups have no ${r.pos}` });
    else if (seenPos.has(r.pos)) errors.push({ row: i, also: seenPos.get(r.pos), kind: 'dupPos', msg: `Rows ${seenPos.get(r.pos) + 1} and ${n} are both ${r.pos}` });
    else seenPos.set(r.pos, i);
  });
  return { ok: errors.length === 0, errors };
}

/** Roster hint for a player who is not in the lineup. Information only. */
export function hintFor(puzzle, pid) {
  const { roster } = prepare(puzzle);
  if (roster.has(pid)) return { type: 'roster' };
  const years = puzzle.nearby?.[pid];
  if (years && years.length) return { type: 'nearby', years };
  return { type: 'none' };
}

/**
 * Score a lineup. rows: [{pid, pos}] x 9 in batting order.
 * Returns per-row feedback plus the number of rows locked.
 */
export function scoreLineup(puzzle, rows) {
  const { slotOf, pitchers } = prepare(puzzle);
  const pSlot = puzzle.pitcherSlot;

  // NL: any accepted starting pitcher can fill the pitcher's slot, but only one row can claim it.
  // The row closest to the real pitcher slot wins; ties go to the earlier row.
  let pitcherRow = -1;
  if (pSlot != null) {
    let best = Infinity;
    rows.forEach((r, i) => {
      if (r.pid && pitchers.has(r.pid) && !slotOf.has(r.pid)) {
        const d = Math.abs(i - pSlot);
        if (d < best) { best = d; pitcherRow = i; }
      }
    });
  }

  const out = rows.map((r, i) => {
    let target = -1;
    if (slotOf.has(r.pid)) target = slotOf.get(r.pid);
    else if (i === pitcherRow) target = pSlot;

    if (target < 0) {
      // A second accepted starter only missed because another row already holds the pitcher's slot.
      const hint = pSlot != null && pitchers.has(r.pid) ? 'pitcher' : hintFor(puzzle, r.pid).type;
      return { player: 'gray', arrow: null, pos: 'none', locked: false, hint };
    }
    const player = target === i ? 'green' : 'yellow';
    const pos = r.pos === puzzle.lineup[target][1] ? 'green' : 'gray';
    return {
      player,
      arrow: target < i ? 'up' : target > i ? 'down' : null,
      pos,
      locked: player === 'green' && pos === 'green',
      hint: null,
    };
  });

  const locked = out.filter((f) => f.locked).length;
  const found = out.filter((f) => f.player !== 'gray').length;
  return { rows: out, locked, found, perfect: locked === ROWS };
}

/** The answer key as scoreable rows. */
export function answerRows(puzzle) {
  return puzzle.lineup.map(([pid, pos]) => ({ pid, pos }));
}
