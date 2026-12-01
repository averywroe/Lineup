// localStorage persistence for games in progress, stats and streaks.
import { addDays } from './daily.js';

const PREFIX = 'lineup9:';

export function load(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}

export function save(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); return true; } catch { return false; }
}

export function remove(key) { try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ } }

export const gameKey = (mode, id) => (mode === 'daily' ? `game:daily:${id}` : `game:practice:${id}`);

const STATS_KEY = 'stats2';

export function emptyStats() {
  return {
    daily: { played: 0, perfect: 0, totalLocked: 0, streak: 0, maxStreak: 0, lastDay: null, dist: {} },
    practice: { played: 0, perfect: 0, totalLocked: 0 },
  };
}

/** Load stats; carries played/perfect/streaks over from the first version's stats. */
export function loadStats() {
  const base = emptyStats();
  const s = load(STATS_KEY);
  if (s) return { daily: { ...base.daily, ...s.daily }, practice: { ...base.practice, ...s.practice } };
  const old = load('stats');
  if (old?.daily) {
    const { played = 0, perfect = 0, streak = 0, maxStreak = 0, lastDay = null } = old.daily;
    // Old games had a 100-point score, so they count toward totals and streaks but not the average.
    Object.assign(base.daily, { streak, maxStreak, lastDay, played, perfect, legacyPlayed: played, dist: perfect ? { 9: perfect } : {} });
  }
  return base;
}

export const saveStats = (stats) => save(STATS_KEY, stats);

/** Distribution buckets: rows locked at the end of a Daily. */
export const DIST_BUCKETS = [['9', '9/9'], ['8', '8'], ['7', '7'], ['6', '6'], ['5', '5'], ['0', '0–4']];
const bucket = (locked) => (locked >= 5 ? String(locked) : '0');

/** Record a finished game once. Pure: returns updated stats. */
export function recordResult(stats, { mode, day, locked, perfect }) {
  const s = JSON.parse(JSON.stringify(stats));
  const t = mode === 'daily' ? s.daily : s.practice;
  t.played += 1;
  t.totalLocked += locked;
  if (perfect) t.perfect += 1;
  if (mode === 'daily') {
    if (t.lastDay && addDays(t.lastDay, 1) === day) t.streak += 1;
    else if (t.lastDay !== day) t.streak = 1;
    t.maxStreak = Math.max(t.maxStreak, t.streak);
    t.lastDay = day;
    const b = bucket(locked);
    t.dist[b] = (t.dist[b] || 0) + 1;
  }
  return s;
}

/** Average rows locked, counting only games played under the rows-locked score. */
export function averageLocked(t) {
  const n = t.played - (t.legacyPlayed || 0);
  return n > 0 ? t.totalLocked / n : null;
}

/** A streak is only current if the last completed Daily was today or yesterday. */
export function currentStreak(stats, today) {
  const d = stats.daily;
  if (!d.lastDay) return 0;
  return d.lastDay === today || addDays(d.lastDay, 1) === today ? d.streak : 0;
}
