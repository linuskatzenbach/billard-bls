import type { MatchRow, PlayerRow, World } from "./db";
import { START_ELO } from "./elo";
import { computeAchievements, type PlayerAchievements } from "./achievements";
import { isDoubles, seatOf, seats, underdogGap } from "./match";

// Alles, was sich aus den Spielen ableiten lässt: Rangliste, XP, Level,
// Aktivität, Wochenwertung. Wird bei jedem Seitenaufruf aus dem
// zwischengespeicherten "World"-Paket berechnet (geht schnell, keine
// Datenbankabfrage).

export { TIME_ZONE } from "./time";
export const MIN_GAMES_RANKED = 3; // erst ab 3 Spielen in der Elo-Rangliste
export const MAX_LEVEL = 18;
export const UPSET_GAP = 150; // Upset-Bonus ab so viel Elo Unterschied

export const XP = { game: 10, win: 5, upset: 15 } as const;
// Turnierspiele geben dreifache Spiel-XP (Spiel, Sieg und Upset-Bonus).
export const TOURNAMENT_XP_FACTOR = 3;

// XP, die man insgesamt braucht, um ein Level zu erreichen (Index = Level).
// Grobe Richtwerte für sehr aktive Spieler (~15 Spiele pro Woche plus die
// meisten Wochenaufgaben, rund 350 XP pro Woche):
//   Bronze (Level 4) nach ca. 3 Wochen, Silber (7) nach ca. 2 Monaten,
//   Gold (10) nach ca. 5 Monaten, Champion (16) erst nach über einem Jahr.
export const LEVEL_XP: number[] = [
  0, // (Level 0 gibt es nicht)
  0, // Level 1 – Olivenzweig
  100,
  300,
  1_000, // Level 4 – Bronze
  1_600,
  2_400,
  3_400, // Level 7 – Silber
  4_600,
  6_000,
  8_000, // Level 10 – Gold
  10_000,
  12_500,
  15_000, // Level 13 – Gold mit Rubinen
  17_500,
  20_000,
  24_000, // Level 16 – Champion
  30_000,
  38_000,
];

export function levelFor(xp: number): { level: number; into: number; need: number; next: number | null } {
  let level = 1;
  while (level < MAX_LEVEL && xp >= LEVEL_XP[level + 1]) level++;
  if (level === MAX_LEVEL) return { level, into: 0, need: 0, next: null };
  return { level, into: xp - LEVEL_XP[level], need: LEVEL_XP[level + 1] - LEVEL_XP[level], next: level + 1 };
}

export const TIERS = [
  { name: "Olivenzweig", color: "#8fb35f" },
  { name: "Bronze", color: "#c07a3d" },
  { name: "Silber", color: "#cfd3d8" },
  { name: "Gold", color: "#e0bc4a" },
  { name: "Gold mit Rubinen", color: "#d2233a" },
  { name: "Champion", color: "#ffe27a" },
];

export function tierOf(level: number) {
  const t = Math.min(Math.floor((level - 1) / 3), 5);
  return { ...TIERS[t], index: t, stage: ((level - 1) % 3) + 1 };
}

// Kurzer Name des Kranzes, z. B. "Silberkranz" oder "Olivenzweig".
export function wreathName(level: number): string {
  const t = tierOf(level);
  if (t.index === 0) return "Olivenzweig";
  if (t.index === 1) return "Bronzekranz";
  if (t.index === 2) return "Silberkranz";
  if (t.index === 3) return "Goldkranz";
  if (t.index === 4) return "Rubinkranz";
  return "Championkranz";
}

export { dayKey, weekKey, addWeeks } from "./time";
import { dayKey, weekKey, addWeeks, DAY } from "./time";

// ---------------------------------------------------------------------------

export type PlayerSummary = {
  id: string;
  name: string;
  hidden: boolean;
  founder: boolean;
  isAdmin: boolean;
  cohort: string | null;
  elo: number;
  peakElo: number;
  games: number;
  wins: number;
  losses: number;
  doubles: number; // davon Doppel
  rank: number | null; // Platz in der Elo-Rangliste (null = vorläufig)
  isLeader: boolean; // aktueller Platz 1 → goldener Name
  isLast: boolean; // aktuell letzter Platz → rote Laterne
  xp: number;
  gameXp: number;
  badgeXp: number;
  questXp: number;
  podiumXp: number;
  level: number;
  levelInto: number;
  levelNeed: number;
  winStreak: number; // aktuelle Siege in Folge
  bestWinStreak: number;
  trend7: number; // Elo-Veränderung der letzten 7 Tage
  weekGames: number; // Spiele in der laufenden Woche
  weekXp: number;
  lastWeekGames: number; // Spiele in der abgeschlossenen Vorwoche
  prevWeekGames: number; // Spiele in der Woche davor (vorletzte Woche)
  activity: {
    streak: number; // Wochen in Folge mit mindestens einem Spiel
    thisWeek: boolean; // in der laufenden Woche schon gespielt
    atRisk: boolean; // Serie läuft, aber diese Woche noch nicht gespielt
    weeks8: boolean[]; // letzte 8 Wochen, älteste zuerst, laufende zuletzt
  };
};

// Ein Wochenergebnis: so viele Spiele hat jemand in einer Woche gemacht.
export type WeekScore = { playerId: string; week: string; games: number; rank: number };

export type Overview = {
  byId: Record<string, PlayerSummary>;
  ranked: PlayerSummary[]; // Elo-Rangliste
  provisional: PlayerSummary[]; // weniger als 3 Spiele
  visible: PlayerSummary[];
  week: string; // erster Tag der laufenden Woche
  activityRecord: { playerId: string; weeks: number; from: string; to: string } | null;
  weekRecords: WeekScore[]; // Platz 1–3 der höchsten Wochenergebnisse aller Zeiten
  ach: Record<string, PlayerAchievements>;
};

// Doppel geben gleich viel XP wie ein Einzel; der Upset-Bonus zählt im
// Doppel nach dem Elo-Schnitt der Teams. Turnierspiele zählen dreifach.
export function gameXp(m: MatchRow, playerId: string, tournament = false): number {
  const won = seatOf(m, playerId)?.won ?? false;
  let xp = XP.game;
  if (won) {
    xp += XP.win;
    if (underdogGap(m) >= UPSET_GAP) xp += XP.upset;
  }
  return tournament ? xp * TOURNAMENT_XP_FACTOR : xp;
}

export function computeOverview(world: World, now = new Date()): Overview {
  const thisWeek = weekKey(now);
  const lastWeek = addWeeks(thisWeek, -1);
  const prevWeek = addWeeks(thisWeek, -2);
  const cutoff7 = now.getTime() - 7 * DAY;

  const base = (p: PlayerRow): PlayerSummary => ({
    id: p.id,
    name: p.name,
    hidden: p.hidden,
    founder: p.founder,
    isAdmin: p.is_admin,
    cohort: p.cohort,
    elo: START_ELO,
    peakElo: START_ELO,
    games: 0,
    wins: 0,
    losses: 0,
    doubles: 0,
    rank: null,
    isLeader: false,
    isLast: false,
    xp: 0,
    gameXp: 0,
    badgeXp: 0,
    questXp: 0,
    podiumXp: 0,
    level: 1,
    levelInto: 0,
    levelNeed: LEVEL_XP[2],
    winStreak: 0,
    bestWinStreak: 0,
    trend7: 0,
    weekGames: 0,
    weekXp: 0,
    lastWeekGames: 0,
    prevWeekGames: 0,
    activity: { streak: 0, thisWeek: false, atRisk: false, weeks8: [] },
  });

  const byId: Record<string, PlayerSummary> = {};
  for (const p of world.players) byId[p.id] = base(p);
  const weeks: Record<string, Set<string>> = {};
  const weekGames: Record<string, Record<string, number>> = {}; // Spieler → Woche → Spiele
  const eloBefore7: Record<string, number> = {};

  const tIds = tournamentMatchIds(world);
  for (const m of world.matches) {
    const wk = weekKey(m.created_at);
    const t = new Date(m.created_at).getTime();
    const dbl = isDoubles(m);
    for (const { id, won, before, after } of seats(m)) {
      const s = byId[id];
      if (!s) continue;
      s.games++;
      if (dbl) s.doubles++;
      s.elo = after;
      s.peakElo = Math.max(s.peakElo, after);
      const xp = gameXp(m, id, tIds.has(m.id));
      s.xp += xp;
      if (won) {
        s.wins++;
        s.winStreak++;
        s.bestWinStreak = Math.max(s.bestWinStreak, s.winStreak);
      } else {
        s.losses++;
        s.winStreak = 0;
      }
      (weeks[id] ??= new Set()).add(wk);
      const wg = (weekGames[id] ??= {});
      wg[wk] = (wg[wk] ?? 0) + 1;
      if (wk === thisWeek) {
        s.weekGames++;
        s.weekXp += xp;
      } else if (wk === lastWeek) {
        s.lastWeekGames++;
      } else if (wk === prevWeek) {
        s.prevWeekGames++;
      }
      if (t >= cutoff7 && !(id in eloBefore7)) eloBefore7[id] = before;
    }
  }

  // Abzeichen und Wochenaufgaben bringen zusätzliche XP.
  const ach = computeAchievements(world, now);
  for (const s of Object.values(byId)) {
    s.gameXp = s.xp;
    s.badgeXp = ach[s.id]?.badgeXp ?? 0;
    s.questXp = ach[s.id]?.questXp ?? 0;
    s.podiumXp = ach[s.id]?.podiumXp ?? 0;
    s.xp += s.badgeXp + s.questXp + s.podiumXp;
  }

  // Aktivität: Wochen in Folge mit mindestens einem Spiel.
  let record: Overview["activityRecord"] = null;
  for (const s of Object.values(byId)) {
    const set = weeks[s.id] ?? new Set<string>();
    const played = set.has(thisWeek);
    let streak = 0;
    let wk = played ? thisWeek : addWeeks(thisWeek, -1);
    while (set.has(wk)) {
      streak++;
      wk = addWeeks(wk, -1);
    }
    s.activity = {
      streak,
      thisWeek: played,
      atRisk: !played && streak > 0,
      weeks8: Array.from({ length: 8 }, (_, i) => set.has(addWeeks(thisWeek, i - 7))),
    };
    if (!s.hidden) {
      // längste Serie aller Zeiten
      const sorted = [...set].sort();
      let run = 0;
      let start = "";
      let prev = "";
      for (const w of sorted) {
        if (prev && addWeeks(prev, 1) === w) run++;
        else {
          run = 1;
          start = w;
        }
        prev = w;
        if (!record || run > record.weeks) record = { playerId: s.id, weeks: run, from: start, to: w };
      }
    }
    const lv = levelFor(s.xp);
    s.level = lv.level;
    s.levelInto = lv.into;
    s.levelNeed = lv.need;
    s.trend7 = s.id in eloBefore7 ? s.elo - eloBefore7[s.id] : 0;
  }

  const visible = world.players.filter((p) => !p.hidden).map((p) => byId[p.id]);
  const ranked = visible
    .filter((s) => s.games >= MIN_GAMES_RANKED)
    .sort((a, b) => b.elo - a.elo || b.xp - a.xp || a.name.localeCompare(b.name, "de"));
  // Geteilte Plätze bei gleicher Elo („1, 1, 3“) – passend zur Krone.
  ranked.forEach((s, i) => {
    const prev = ranked[i - 1];
    s.rank = prev && prev.elo === s.elo ? prev.rank : i + 1;
  });
  if (ranked.length > 0) {
    const top = ranked[0].elo;
    for (const s of ranked) if (s.elo === top) s.isLeader = true;
    // Rote Laterne für den letzten Platz – erst ab zwei Spielern in der
    // Rangliste und nie für jemanden, der zugleich vorne steht.
    const bottom = ranked[ranked.length - 1].elo;
    if (bottom !== top) for (const s of ranked) if (s.elo === bottom) s.isLast = true;
  }
  const provisional = visible
    .filter((s) => s.games < MIN_GAMES_RANKED)
    .sort((a, b) => b.games - a.games || b.elo - a.elo || a.name.localeCompare(b.name, "de"));

  // Historische Wochenzocker: die höchsten Wochenergebnisse aller Zeiten, die
  // laufende Woche zählt mit. Gleiche Spielzahl = gleicher Platz („1, 2, 2“);
  // wer mehrere starke Wochen hatte, steht mehrfach drin.
  const scores = visible
    .flatMap((s) => Object.entries(weekGames[s.id] ?? {}).map(([week, games]) => ({ playerId: s.id, week, games })))
    .sort((a, b) => b.games - a.games || a.week.localeCompare(b.week) || byId[a.playerId].name.localeCompare(byId[b.playerId].name, "de"));
  const weekRecords = scores
    .map((r) => ({ ...r, rank: 1 + scores.findIndex((o) => o.games === r.games) }))
    .filter((r) => r.rank <= 3);

  return { byId, ranked, provisional, visible, week: thisWeek, activityRecord: record, weekRecords, ach };
}

// Spiele eines Spielers (älteste zuerst) aus Sicht dieses Spielers.
export type PlayerGame = {
  id: number;
  opponentId: string; // im Doppel: der erste Gegner
  opponentIds: string[];
  partnerId: string | null; // nur im Doppel
  doubles: boolean;
  tournament: boolean; // Turnierspiel
  won: boolean;
  eloBefore: number;
  eloAfter: number;
  createdAt: string;
  enteredBy: string | null;
  xp: number;
  upset: boolean;
};

// IDs aller Spiele, die zu einem Turnier gehören.
export function tournamentMatchIds(world: World): Set<number> {
  return new Set((world.tournaments ?? []).flatMap((t) => t.results.map((r) => r.matchId)));
}

export function gamesOf(world: World, playerId: string): PlayerGame[] {
  const out: PlayerGame[] = [];
  const tIds = tournamentMatchIds(world);
  for (const m of world.matches) {
    const seat = seatOf(m, playerId);
    if (!seat) continue;
    out.push({
      id: m.id,
      opponentId: seat.opps[0],
      opponentIds: seat.opps,
      partnerId: seat.partner,
      doubles: isDoubles(m),
      tournament: tIds.has(m.id),
      won: seat.won,
      eloBefore: seat.before,
      eloAfter: seat.after,
      createdAt: m.created_at,
      enteredBy: m.entered_by,
      xp: gameXp(m, playerId, tIds.has(m.id)),
      upset: seat.won && underdogGap(m) >= UPSET_GAP,
    });
  }
  return out;
}
