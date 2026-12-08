import { getSql, type Query, type Row } from "./sql";
import { SEED_PLAYERS, SEED_EMAILS, SEED_ADMINS } from "./players";
import { START_ELO, eloDelta } from "./elo";

// Alle Daten, die für Rangliste, Profile und Statistiken gebraucht werden,
// stecken in einem einzigen zwischengespeicherten Paket ("World"). Es wird
// nur neu aus der Datenbank geladen, wenn sich etwas geändert hat (neues
// Spiel, gelöschtes Spiel, neuer/geänderter Spieler). Das schont die
// Gratis-Limits von Neon und Vercel.
export const WORLD_TAG = "world";

export type PlayerRow = {
  id: string;
  name: string;
  email: string | null;
  cohort: string | null;
  hidden: boolean;
  founder: boolean;
  is_admin: boolean;
  created_at: string;
};

export type MatchRow = {
  id: number;
  winner_id: string;
  loser_id: string;
  winner_elo_before: number;
  loser_elo_before: number;
  winner_elo_after: number;
  loser_elo_after: number;
  created_at: string; // ISO
  entered_by: string | null;
  // Nur im Doppel gesetzt (sonst null): jeweils der zweite Spieler je Team.
  winner2_id: string | null;
  loser2_id: string | null;
  winner2_elo_before: number | null;
  loser2_elo_before: number | null;
  winner2_elo_after: number | null;
  loser2_elo_after: number | null;
};

// Für bestehenden Code, der nur die Elo-Felder braucht.
export type MatchRecord = MatchRow;

// Turnierdaten, soweit sie für Abzeichen gebraucht werden (alle Turniere).
export type TournamentFacts = {
  id: string;
  teams: { id: number; player1: string; player2: string }[];
  groups: number[][] | null; // nur, wenn die Auslosung veröffentlicht ist
  results: { key: string; matchId: number; winnerTeam: number }[]; // nur bestehende Spiele
};

export type World = {
  players: PlayerRow[];
  matches: MatchRow[]; // chronologisch, älteste zuerst
  tournaments?: TournamentFacts[];
};

const iso = (v: unknown): string =>
  v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();

let schemaReady: Promise<void> | null = null;

async function ensureSchema(): Promise<void> {
  const sql = getSql();

  // Hinweis: DEFAULT-Werte als feste Literale, nicht als ${...}.
  await sql`
    CREATE TABLE IF NOT EXISTS player_elo (
      id TEXT PRIMARY KEY,
      elo INTEGER NOT NULL DEFAULT 1500
    );
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS matches (
      id SERIAL PRIMARY KEY,
      winner_id TEXT NOT NULL,
      loser_id TEXT NOT NULL,
      winner_elo_before INTEGER NOT NULL,
      loser_elo_before INTEGER NOT NULL,
      winner_elo_after INTEGER NOT NULL,
      loser_elo_after INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`ALTER TABLE matches ADD COLUMN IF NOT EXISTS entered_by TEXT;`;
  // Doppel: zweiter Spieler je Team (im Einzel leer).
  await sql`
    ALTER TABLE matches
      ADD COLUMN IF NOT EXISTS winner2_id TEXT,
      ADD COLUMN IF NOT EXISTS loser2_id TEXT,
      ADD COLUMN IF NOT EXISTS winner2_elo_before INTEGER,
      ADD COLUMN IF NOT EXISTS loser2_elo_before INTEGER,
      ADD COLUMN IF NOT EXISTS winner2_elo_after INTEGER,
      ADD COLUMN IF NOT EXISTS loser2_elo_after INTEGER;
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      cohort TEXT,
      hidden BOOLEAN NOT NULL DEFAULT false,
      founder BOOLEAN NOT NULL DEFAULT false,
      is_admin BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS players_name_lower ON players (lower(name));`;
  // Neue Anmeldungen für den roten Punkt beim Admin: bestehende Spieler gelten
  // als gesehen, neu angelegte starten als ungesehen.
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS admin_seen BOOLEAN NOT NULL DEFAULT true;`;
  await sql`ALTER TABLE players ALTER COLUMN admin_seen SET DEFAULT false;`;
  await sql`
    CREATE TABLE IF NOT EXISTS login_tokens (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS disputes (
      id SERIAL PRIMARY KEY,
      match_id INTEGER NOT NULL,
      winner_id TEXT NOT NULL,
      loser_id TEXT NOT NULL,
      entered_by TEXT,
      played_at TIMESTAMPTZ NOT NULL,
      disputed_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      seen BOOLEAN NOT NULL DEFAULT false
    );
  `;
  await sql`ALTER TABLE disputes ADD COLUMN IF NOT EXISTS winner2_id TEXT, ADD COLUMN IF NOT EXISTS loser2_id TEXT;`;
  // Vom Admin im Admin-Bereich gelöscht (kein Widerspruch).
  await sql`ALTER TABLE disputes ADD COLUMN IF NOT EXISTS by_admin BOOLEAN NOT NULL DEFAULT false;`;
  // Wann zuletzt eine automatische Sicherung verschickt wurde.
  await sql`
    CREATE TABLE IF NOT EXISTS backup_log (
      id SERIAL PRIMARY KEY,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      matches INTEGER NOT NULL
    );
  `;
  // Fehler, die in der App aufgetreten sind (für Admin-Mail und Übersicht).
  await sql`
    CREATE TABLE IF NOT EXISTS error_log (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      place TEXT NOT NULL,
      message TEXT NOT NULL,
      mailed BOOLEAN NOT NULL DEFAULT false
    );
  `;

  // 2v2-Turnier: Team-Anfragen und feste Teams. Jeder Spieler kann pro
  // Turnier nur in einem Team sein (Primärschlüssel der Mitglieder) und nur
  // eine offene Anfrage verschickt haben (eindeutiger Index).
  await sql`
    CREATE TABLE IF NOT EXISTS tournament_requests (
      id SERIAL PRIMARY KEY,
      tournament TEXT NOT NULL,
      from_id TEXT NOT NULL,
      to_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    );
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS tournament_requests_one_open ON tournament_requests (tournament, from_id) WHERE status = 'pending';`;
  await sql`
    CREATE TABLE IF NOT EXISTS tournament_teams (
      id SERIAL PRIMARY KEY,
      tournament TEXT NOT NULL,
      player1_id TEXT NOT NULL,
      player2_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS tournament_members (
      tournament TEXT NOT NULL,
      player_id TEXT NOT NULL,
      team_id INTEGER NOT NULL,
      PRIMARY KEY (tournament, player_id)
    );
  `;
  // Auslosung (erst nur im Admin-Bereich sichtbar, published = später live).
  await sql`
    CREATE TABLE IF NOT EXISTS tournament_draw (
      tournament TEXT PRIMARY KEY,
      groups JSONB NOT NULL,
      seeds JSONB NOT NULL,
      drawn_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      published BOOLEAN NOT NULL DEFAULT false
    );
  `;
  // Ergebnisse der Turnierspiele: welches normale Spiel zu welcher Paarung
  // gehört. Wird das Spiel per Widerspruch gelöscht, zählt die Zeile nicht mehr.
  await sql`
    CREATE TABLE IF NOT EXISTS tournament_results (
      tournament TEXT NOT NULL,
      pair_key TEXT NOT NULL,
      match_id INTEGER NOT NULL,
      winner_team INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (tournament, pair_key)
    );
  `;
  // Termine der K.O.-Serien (vf1 … f): Tag und Uhrzeit als deutsche Ortszeit,
  // wie eingegeben ("2026-11-27", "18:30"), dazu optional ein Ort.
  await sql`
    CREATE TABLE IF NOT EXISTS tournament_schedule (
      tournament TEXT NOT NULL,
      series_id TEXT NOT NULL,
      day TEXT NOT NULL,
      time TEXT NOT NULL,
      place TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (tournament, series_id)
    );
  `;

  // Testspiel Julian gegen Linus vom 20.10.2026 entfernen (bereits erledigt).
  await deleteMatchOnce("2026-10-20-testspiel-julian-linus", ["julian", "linus"], "2026-10-20T19:40:00Z");

  // Einmalig: die bisher im Code eingetragenen Spieler in die Datenbank
  // übernehmen. Danach werden Spieler nur noch in der Datenbank verwaltet.
  const seeded = await sql`SELECT 1 FROM migrations WHERE name = 'players-seed-v1';`;
  if (seeded.length === 0) {
    const queries: Query[] = [];
    for (const p of SEED_PLAYERS) {
      const email = SEED_EMAILS[p.id] ?? null;
      queries.push(sql`
        INSERT INTO players (id, name, email, hidden, founder, is_admin, admin_seen)
        VALUES (${p.id}, ${p.name}, ${email}, ${p.hidden ?? false}, true, ${SEED_ADMINS.includes(p.id)}, true)
        ON CONFLICT (id) DO NOTHING
      `);
      queries.push(sql`
        INSERT INTO player_elo (id, elo) VALUES (${p.id}, ${START_ELO}) ON CONFLICT (id) DO NOTHING
      `);
    }
    queries.push(sql`INSERT INTO migrations (name) VALUES ('players-seed-v1')`);
    try {
      await sql.transaction(queries);
    } catch (err) {
      const again = await sql`SELECT 1 FROM migrations WHERE name = 'players-seed-v1';`;
      if (again.length === 0) throw err;
    }
  }
}

// Einmalig: Julian möchte wieder öffentlich in allen Ranglisten stehen.
async function unhideJulian(): Promise<void> {
  const sql = getSql();
  const done = await sql`SELECT 1 FROM migrations WHERE name = 'unhide-julian';`;
  if (done.length > 0) return;
  try {
    await sql.transaction([
      sql`UPDATE players SET hidden = false WHERE id = 'julian'`,
      sql`INSERT INTO migrations (name) VALUES ('unhide-julian')`,
    ]);
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = 'unhide-julian';`;
    if (again.length === 0) throw err;
  }
}

// Einmalig: "Promotion" und "Mitarbeiter" heißen jetzt zusammen "WissMit".
async function wissMit(): Promise<void> {
  const sql = getSql();
  const done = await sql`SELECT 1 FROM migrations WHERE name = 'cohort-wissmit';`;
  if (done.length > 0) return;
  try {
    await sql.transaction([
      sql`UPDATE players SET cohort = 'WissMit' WHERE cohort IN ('Promotion', 'Mitarbeiter')`,
      sql`INSERT INTO migrations (name) VALUES ('cohort-wissmit')`,
    ]);
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = 'cohort-wissmit';`;
    if (again.length === 0) throw err;
  }
}

// Einmalig: alle Spieler aus der Startliste sind Jahrgang 2022.
async function founderCohort(): Promise<void> {
  const sql = getSql();
  const done = await sql`SELECT 1 FROM migrations WHERE name = 'founder-cohort-2022';`;
  if (done.length > 0) return;
  try {
    await sql.transaction([
      sql`UPDATE players SET cohort = '2022' WHERE founder = true AND cohort IS NULL`,
      sql`INSERT INTO migrations (name) VALUES ('founder-cohort-2022')`,
    ]);
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = 'founder-cohort-2022';`;
    if (again.length === 0) throw err;
  }
}

// Einmalig: Tobias heißt in der App jetzt "Tobi".
async function renameTobi(): Promise<void> {
  const sql = getSql();
  const done = await sql`SELECT 1 FROM migrations WHERE name = 'rename-tobi';`;
  if (done.length > 0) return;
  try {
    await sql.transaction([
      sql`UPDATE players SET name = 'Tobi' WHERE id = 'tobias'`,
      sql`INSERT INTO migrations (name) VALUES ('rename-tobi')`,
    ]);
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = 'rename-tobi';`;
    if (again.length === 0) throw err;
  }
}

// Einmalig: den Master gibt es nur als MLB (Master of Law and Business).
async function masterToMlb(): Promise<void> {
  const sql = getSql();
  const done = await sql`SELECT 1 FROM migrations WHERE name = 'cohort-mlb';`;
  if (done.length > 0) return;
  try {
    await sql.transaction([
      sql`UPDATE players SET cohort = 'MLB' WHERE cohort = 'Master / LL.M.'`,
      sql`INSERT INTO migrations (name) VALUES ('cohort-mlb')`,
    ]);
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = 'cohort-mlb';`;
    if (again.length === 0) throw err;
  }
}

// Einmalig: Tobis Sieg vom 29.10.2026 um 14:04 war nicht gegen Linus,
// sondern gegen Jannik. Verlierer tauschen und Elo neu rechnen.
async function fixTobiJannik(): Promise<void> {
  const sql = getSql();
  const name = "2026-10-29-tobi-gegen-jannik-statt-linus";
  const done = await sql`SELECT 1 FROM migrations WHERE name = ${name};`;
  if (done.length > 0) return;
  const rows = await sql`
    SELECT id FROM matches
    WHERE winner_id = 'tobias' AND loser_id = 'linus'
      AND created_at >= '2026-10-29T13:00:00Z' AND created_at < '2026-10-29T13:10:00Z'
    ORDER BY created_at ASC, id ASC
  `;
  if (rows.length !== 1) {
    console.error(`[${name}] erwartet genau 1 Spiel, gefunden: ${rows.length} – nichts geändert`);
    return;
  }
  const mark = sql`INSERT INTO migrations (name) VALUES (${name})`;
  try {
    await changeLoserRecalc(Number(rows[0].id), "jannik", [mark]);
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = ${name};`;
    if (again.length === 0) throw err;
  }
}

// Stand der Datenbank-Einrichtung. Bei jeder Änderung an Tabellen oder
// einer neuen einmaligen Korrektur oben diesen Namen erhöhen – dann läuft die
// volle Einrichtung genau einmal neu.
const SCHEMA_VERSION = "schema-2026-11-30-admin-loeschen";

// Früher liefen bei jedem Kaltstart eines Servers über 20 Prüf- und
// Korrekturschritte nacheinander, bevor die erste echte Abfrage kam. Jetzt
// genügt im Normalfall eine einzige Abfrage: Ist der aktuelle Stand schon
// eingerichtet, geht es sofort los.
async function setup(): Promise<void> {
  const sql = getSql();
  try {
    const done = await sql`SELECT 1 FROM migrations WHERE name = ${SCHEMA_VERSION}`;
    if (done.length > 0) return;
  } catch {
    // Tabelle "migrations" gibt es noch nicht (neue Datenbank) – volle Einrichtung.
  }
  await ensureSchema();
  await founderCohort();
  await unhideJulian();
  await wissMit();
  await renameTobi();
  await fixTobiJannik();
  await masterToMlb();
  // 14.11.2026: Linus' Auslosung des 2v2-Turniers veröffentlichen (Turnier-Tab).
  await sql`UPDATE tournament_draw SET published = true WHERE tournament = '2v2-herbst-2026'`;
  await sql`INSERT INTO migrations (name) VALUES (${SCHEMA_VERSION}) ON CONFLICT (name) DO NOTHING`;
}

export function ready(): Promise<void> {
  if (!schemaReady) {
    // Ein zweiter Versuch nach kurzer Pause: Laufen direkt nach einem Update
    // mehrere Server gleichzeitig die Einrichtung, kann einer kurz scheitern
    // (z. B. zwei legen dieselbe neue Tabelle gleichzeitig an).
    schemaReady = setup()
      .catch(() => new Promise((r) => setTimeout(r, 400)).then(setup))
      .catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

// ---------------------------------------------------------------------------
// Lesen (zwischengespeichert)

async function loadWorld(): Promise<World> {
  await ready();
  const sql = getSql();
  const [players, matches, tTeams, tDraws, tResults] = await Promise.all([
    sql`
      SELECT id, name, email, cohort, hidden, founder, is_admin, created_at
      FROM players ORDER BY created_at ASC, id ASC
    `,
    sql`
      SELECT id, winner_id, loser_id, winner_elo_before, loser_elo_before,
             winner_elo_after, loser_elo_after, created_at, entered_by,
             winner2_id, loser2_id, winner2_elo_before, loser2_elo_before,
             winner2_elo_after, loser2_elo_after
      FROM matches ORDER BY created_at ASC, id ASC
    `,
    sql`SELECT tournament, id, player1_id, player2_id FROM tournament_teams ORDER BY id ASC`,
    sql`SELECT tournament, groups FROM tournament_draw WHERE published = true`,
    sql`
      SELECT r.tournament, r.pair_key, r.match_id, r.winner_team FROM tournament_results r
      WHERE EXISTS (SELECT 1 FROM matches m WHERE m.id = r.match_id)
      ORDER BY r.match_id ASC
    `,
  ]);
  const tById = new Map<string, TournamentFacts>();
  const T = (id: string) => {
    let t = tById.get(id);
    if (!t) tById.set(id, (t = { id, teams: [], groups: null, results: [] }));
    return t;
  };
  for (const r of tTeams) T(r.tournament).teams.push({ id: Number(r.id), player1: r.player1_id, player2: r.player2_id });
  for (const r of tDraws) T(r.tournament).groups = typeof r.groups === "string" ? JSON.parse(r.groups) : r.groups;
  for (const r of tResults)
    T(r.tournament).results.push({ key: r.pair_key, matchId: Number(r.match_id), winnerTeam: Number(r.winner_team) });
  return {
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      email: p.email ?? null,
      cohort: p.cohort ?? null,
      hidden: Boolean(p.hidden),
      founder: Boolean(p.founder),
      is_admin: Boolean(p.is_admin),
      created_at: iso(p.created_at),
    })),
    matches: matches.map(mapMatch),
    tournaments: [...tById.values()],
  };
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function mapMatch(m: Row): MatchRow {
  return {
    id: Number(m.id),
    winner_id: m.winner_id,
    loser_id: m.loser_id,
    winner_elo_before: Number(m.winner_elo_before),
    loser_elo_before: Number(m.loser_elo_before),
    winner_elo_after: Number(m.winner_elo_after),
    loser_elo_after: Number(m.loser_elo_after),
    created_at: iso(m.created_at),
    entered_by: m.entered_by ?? null,
    winner2_id: m.winner2_id ?? null,
    loser2_id: m.loser2_id ?? null,
    winner2_elo_before: numOrNull(m.winner2_elo_before),
    loser2_elo_before: numOrNull(m.loser2_elo_before),
    winner2_elo_after: numOrNull(m.winner2_elo_after),
    loser2_elo_after: numOrNull(m.loser2_elo_after),
  };
}

// Kein Vercel-Cache mehr: Jeder Lese- und Schreibzugriff darauf zählt pro
// angefangene 8 KB, und die Welt mit allen Spielen ist viele Einheiten groß.
// Das hat erst die Reads (1 Mio.) und dann die Writes (200.000) im
// Gratis-Kontingent aufgebraucht. Stattdessen hält jede Server-Instanz die
// Welt im eigenen Arbeitsspeicher und fragt in der Datenbank nur eine winzige
// Versionsnummer ab. Jede Änderung (refreshWorld) zählt sie hoch; erst dann
// wird die Welt neu geladen. Zur Sicherheit spätestens alle 10 Minuten neu
// (z. B. nach Änderungen direkt in der Datenbank).
const STAMP_CHECK_MS = 2000;
const WORLD_MAX_AGE_MS = 10 * 60 * 1000;

let worldMemo: { version: string; at: number; world: World } | null = null;
let lastCheck: { at: number; version: string } | null = null;
let loading: Promise<World> | null = null;

async function readWorldVersion(): Promise<string> {
  const sql = getSql();
  try {
    const rows = await sql`SELECT v FROM world_version WHERE id = 1`;
    if (rows.length > 0) return String(rows[0].v);
  } catch {
    // Tabelle gibt es noch nicht – gleich anlegen.
  }
  await sql`CREATE TABLE IF NOT EXISTS world_version (id INT PRIMARY KEY, v BIGINT NOT NULL DEFAULT 0)`;
  await sql`INSERT INTO world_version (id, v) VALUES (1, 0) ON CONFLICT (id) DO NOTHING`;
  return "0";
}

export async function bumpWorldVersion(): Promise<void> {
  worldMemo = null;
  lastCheck = null;
  const sql = getSql();
  try {
    await sql`UPDATE world_version SET v = v + 1 WHERE id = 1`;
  } catch {
    await readWorldVersion();
    await sql`UPDATE world_version SET v = v + 1 WHERE id = 1`;
  }
}

export async function getWorld(): Promise<World> {
  const now = Date.now();
  let version: string;
  if (lastCheck && now - lastCheck.at < STAMP_CHECK_MS) {
    version = lastCheck.version;
  } else {
    version = await readWorldVersion();
    lastCheck = { at: now, version };
  }
  if (worldMemo && worldMemo.version === version && now - worldMemo.at < WORLD_MAX_AGE_MS) {
    return worldMemo.world;
  }
  // Gleichzeitige Aufrufe teilen sich einen Ladevorgang.
  if (!loading) {
    loading = loadWorld()
      .then((world) => {
        worldMemo = { version, at: Date.now(), world };
        return world;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

// ---------------------------------------------------------------------------
// Spieler (direkt aus der Datenbank, nicht zwischengespeichert)

const mapPlayer = (p: Row): PlayerRow => ({
  id: p.id,
  name: p.name,
  email: p.email ?? null,
  cohort: p.cohort ?? null,
  hidden: Boolean(p.hidden),
  founder: Boolean(p.founder),
  is_admin: Boolean(p.is_admin),
  created_at: iso(p.created_at),
});

export async function getPlayerById(id: string): Promise<PlayerRow | null> {
  await ready();
  const rows = await getSql()`SELECT * FROM players WHERE id = ${id}`;
  return rows[0] ? mapPlayer(rows[0]) : null;
}

export async function getPlayerByEmail(email: string): Promise<PlayerRow | null> {
  await ready();
  const rows = await getSql()`SELECT * FROM players WHERE lower(email) = lower(${email})`;
  return rows[0] ? mapPlayer(rows[0]) : null;
}

export async function isNameTaken(name: string, exceptId?: string): Promise<boolean> {
  await ready();
  const rows = await getSql()`
    SELECT id FROM players WHERE lower(name) = lower(${name.trim()})
  `;
  return rows.some((r) => r.id !== exceptId);
}

// Freie Spieler-ID aus der Mail ableiten: vorname.nachname → vorname-nachname
export async function createPlayer(params: {
  email: string;
  name: string;
  cohort: string | null;
}): Promise<PlayerRow> {
  await ready();
  const sql = getSql();
  const base =
    params.email
      .split("@")[0]
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "spieler";
  let id = base;
  for (let i = 2; ; i++) {
    const taken = await sql`SELECT 1 FROM players WHERE id = ${id}`;
    if (taken.length === 0) break;
    id = `${base}-${i}`;
  }
  await sql.transaction([
    sql`
      INSERT INTO players (id, name, email, cohort)
      VALUES (${id}, ${params.name.trim()}, ${params.email.toLowerCase()}, ${params.cohort})
    `,
    sql`INSERT INTO player_elo (id, elo) VALUES (${id}, ${START_ELO}) ON CONFLICT (id) DO NOTHING`,
  ]);
  return (await getPlayerById(id))!;
}

export async function updatePlayer(
  id: string,
  fields: { name?: string; email?: string | null; hidden?: boolean; cohort?: string | null }
): Promise<void> {
  await ready();
  const sql = getSql();
  const cur = await getPlayerById(id);
  if (!cur) throw new Error("Unbekannter Spieler.");
  const name = fields.name !== undefined ? fields.name.trim() : cur.name;
  const email =
    fields.email !== undefined ? (fields.email ? fields.email.trim().toLowerCase() : null) : cur.email;
  const hidden = fields.hidden !== undefined ? fields.hidden : cur.hidden;
  const cohort = fields.cohort !== undefined ? fields.cohort : cur.cohort;
  await sql`
    UPDATE players SET name = ${name}, email = ${email}, hidden = ${hidden}, cohort = ${cohort}
    WHERE id = ${id}
  `;
}

// Zeitpunkt, bis zu dem der Spieler seine Benachrichtigungen gesehen hat.
export async function getSeenAt(id: string): Promise<string | null> {
  await ready();
  const rows = await getSql()`SELECT seen_at FROM players WHERE id = ${id}`;
  return rows[0] ? iso(rows[0].seen_at) : null;
}

export async function markSeen(id: string): Promise<void> {
  await ready();
  await getSql()`UPDATE players SET seen_at = now() WHERE id = ${id}`;
}

// Anzahl neuer Spiele, die jemand anderes mit diesem Spieler eingetragen hat.
export async function countUnread(id: string): Promise<number> {
  await ready();
  const rows = await getSql()`
    SELECT count(*)::int AS n FROM matches m, players p
    WHERE p.id = ${id}
      AND (m.winner_id = ${id} OR m.loser_id = ${id} OR m.winner2_id = ${id} OR m.loser2_id = ${id})
      AND m.entered_by IS NOT NULL AND m.entered_by <> ${id}
      AND m.created_at > p.seen_at
  `;
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Anmeldung

export async function createLoginToken(params: {
  email: string;
  tokenHash: string;
  codeHash: string;
  minutes: number;
}): Promise<void> {
  await ready();
  const sql = getSql();
  const expires = new Date(Date.now() + params.minutes * 60_000).toISOString();
  await sql.transaction([
    // Alte, ungenutzte Links derselben Adresse werden ungültig.
    sql`UPDATE login_tokens SET used_at = now() WHERE email = ${params.email} AND used_at IS NULL`,
    sql`
      INSERT INTO login_tokens (email, token_hash, code_hash, expires_at)
      VALUES (${params.email}, ${params.tokenHash}, ${params.codeHash}, ${expires})
    `,
    sql`DELETE FROM login_tokens WHERE created_at < now() - interval '2 days'`,
  ]);
}

export async function recentTokenCount(email: string, seconds: number): Promise<number> {
  await ready();
  const since = new Date(Date.now() - seconds * 1000).toISOString();
  const rows = await getSql()`
    SELECT count(*)::int AS n FROM login_tokens WHERE email = ${email} AND created_at > ${since}
  `;
  return Number(rows[0]?.n ?? 0);
}

// Löst einen Link ein. Gibt die Mail-Adresse zurück oder null.
export async function consumeToken(tokenHash: string): Promise<string | null> {
  await ready();
  const rows = await getSql()`
    UPDATE login_tokens SET used_at = now()
    WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()
    RETURNING email
  `;
  return rows[0]?.email ?? null;
}

// Prüft einen 6-stelligen Code. Nach 5 Fehlversuchen ist der Code gesperrt.
export async function consumeCode(email: string, codeHash: string): Promise<boolean> {
  await ready();
  const sql = getSql();
  const ok = await sql`
    UPDATE login_tokens SET used_at = now()
    WHERE email = ${email} AND code_hash = ${codeHash}
      AND used_at IS NULL AND expires_at > now() AND attempts < 5
    RETURNING id
  `;
  if (ok.length > 0) return true;
  await sql`
    UPDATE login_tokens SET attempts = attempts + 1
    WHERE email = ${email} AND used_at IS NULL AND expires_at > now()
  `;
  return false;
}

// ---------------------------------------------------------------------------
// Spiele

// Schutz gegen gleichzeitiges Eintragen. Die Elo wird zuerst gelesen und
// erst danach geschrieben. Tragen zwei Leute fast zeitgleich ein Spiel mit
// demselben Spieler ein, würden beide mit derselben alten Elo rechnen und
// eines der Ergebnisse ginge verloren. Deshalb beginnt jede Elo-Änderung mit
// (1) einer Sperre, sodass immer nur eine Änderung gleichzeitig schreibt, und
// (2) einer Prüfung, ob die gelesenen Werte noch stimmen. Stimmen sie nicht,
// bricht die Transaktion ab (nichts wird geschrieben) und es wird mit den
// frischen Werten neu gerechnet.
const ELO_LOCK = 724_001;
const STALE = "Gerade wurden mehrere Spiele gleichzeitig eingetragen. Bitte nochmal versuchen.";

const lockQuery = () => getSql()`SELECT pg_advisory_xact_lock(${ELO_LOCK})`;

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const stale = /division by zero/i.test(String((err as Error)?.message ?? err));
      if (!stale || attempt >= 5) throw stale ? new Error(STALE) : err;
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 80 * attempt));
    }
  }
}

// Einzel: je ein Sieger und Verlierer. Doppel: je zwei; gerechnet wird mit
// dem Elo-Schnitt der Teams, die Änderung gilt für jeden Spieler voll.
export async function recordMatch(params: {
  winnerIds: string[];
  loserIds: string[];
  enteredBy: string | null;
}): Promise<MatchRow> {
  await ready();
  const sql = getSql();
  const { winnerIds, loserIds, enteredBy } = params;
  const all = [...winnerIds, ...loserIds];
  const doubles = winnerIds.length === 2 && loserIds.length === 2;
  if (!doubles && (winnerIds.length !== 1 || loserIds.length !== 1)) throw new Error("Ungültige Teams.");
  if (new Set(all).size !== all.length) throw new Error("Jeder Spieler darf nur einmal vorkommen.");

  return withRetry(async () => {
  const rows = await sql`SELECT id, elo FROM player_elo WHERE id = ANY(${all})`;
  const eloOf = (id: string) => Number(rows.find((r) => r.id === id)?.elo ?? START_ELO);
  const avg = (ids: string[]) => ids.reduce((n, id) => n + eloOf(id), 0) / ids.length;
  const d = eloDelta(avg(winnerIds), avg(loserIds));
  const before = (id: string) => eloOf(id);
  const after = (id: string, won: boolean) => eloOf(id) + (won ? d.win : d.lose);
  const [w1, w2] = winnerIds;
  const [l1, l2] = loserIds;

  const queries: Query[] = [
    lockQuery(),
    // Division durch 0 (= Abbruch), falls sich eine Elo inzwischen geändert hat.
    sql`SELECT 1 / (CASE WHEN bool_and(COALESCE(p.elo, ${START_ELO}) = x.elo) THEN 1 ELSE 0 END) AS ok
      FROM unnest(${all}::text[], ${all.map(eloOf)}::int[]) AS x(id, elo)
      LEFT JOIN player_elo p ON p.id = x.id`,
    ...all.map(
      (id) => sql`
        INSERT INTO player_elo (id, elo) VALUES (${id}, ${after(id, winnerIds.includes(id))})
        ON CONFLICT (id) DO UPDATE SET elo = EXCLUDED.elo
      `
    ),
  ];
  queries.push(sql`
    INSERT INTO matches (
      winner_id, loser_id, winner_elo_before, loser_elo_before,
      winner_elo_after, loser_elo_after, entered_by,
      winner2_id, loser2_id, winner2_elo_before, loser2_elo_before,
      winner2_elo_after, loser2_elo_after
    ) VALUES (
      ${w1}, ${l1}, ${before(w1)}, ${before(l1)}, ${after(w1, true)}, ${after(l1, false)}, ${enteredBy},
      ${doubles ? w2 : null}, ${doubles ? l2 : null},
      ${doubles ? before(w2) : null}, ${doubles ? before(l2) : null},
      ${doubles ? after(w2, true) : null}, ${doubles ? after(l2, false) : null}
    )
    RETURNING *
  `);
  const res = await sql.transaction(queries);
  return mapMatch(res[res.length - 1][0]);
  });
}

export async function getMatch(id: number): Promise<MatchRow | null> {
  await ready();
  const rows = await getSql()`SELECT * FROM matches WHERE id = ${id}`;
  return rows[0] ? mapMatch(rows[0]) : null;
}

// Löscht ein Spiel und rechnet die Elo aller späteren Spiele neu.
// extra: weitere Abfragen, die in derselben Transaktion laufen sollen.
async function deleteMatchRecalc(matchId: number, extra: Query[] = []): Promise<boolean> {
  return recalcAround(matchId, null, extra);
}

// Wie oben, aber das Spiel bleibt stehen – nur der Verlierer wird getauscht
// (z. B. falscher Gegner eingetragen). Elo ab diesem Spiel wird neu gerechnet.
async function changeLoserRecalc(matchId: number, newLoserId: string, extra: Query[] = []): Promise<boolean> {
  return recalcAround(matchId, newLoserId, extra);
}

async function recalcAround(matchId: number, newLoserId: string | null, extra: Query[]): Promise<boolean> {
  return withRetry(() => recalcOnce(matchId, newLoserId, extra));
}

async function recalcOnce(matchId: number, newLoserId: string | null, extra: Query[]): Promise<boolean> {
  const sql = getSql();
  type R = { id: number; winner_id: string; loser_id: string; winner2_id: string | null; loser2_id: string | null };
  const all = (await sql`
    SELECT id, winner_id, loser_id, winner2_id, loser2_id, winner_elo_after, loser_elo_after,
           winner2_elo_after, loser2_elo_after,
           COALESCE((SELECT md5(string_agg(concat_ws(',', id, winner_id, loser_id, winner2_id, loser2_id,
             winner_elo_after, loser_elo_after, winner2_elo_after, loser2_elo_after), ';' ORDER BY id)) FROM matches), '') AS fp
    FROM matches ORDER BY created_at ASC, id ASC
  `) as (R & { winner_elo_after: number; loser_elo_after: number; winner2_elo_after: number | null; loser2_elo_after: number | null })[];
  const idx = all.findIndex((m) => Number(m.id) === matchId);
  if (idx < 0) return false;
  const fp = String((all[0] as unknown as { fp: string }).fp);

  const queries: Query[] = [
    lockQuery(),
    // Division durch 0 (= Abbruch), falls inzwischen ein Spiel dazugekommen ist
    // oder sich geändert hat.
    sql`SELECT 1 / (CASE WHEN COALESCE((SELECT md5(string_agg(concat_ws(',', id, winner_id, loser_id, winner2_id, loser2_id,
      winner_elo_after, loser_elo_after, winner2_elo_after, loser2_elo_after), ';' ORDER BY id)) FROM matches), '') = ${fp}
      THEN 1 ELSE 0 END) AS ok`,
    ...extra,
  ];
  if (newLoserId === null) queries.push(sql`DELETE FROM matches WHERE id = ${matchId}`);
  else queries.push(sql`UPDATE matches SET loser_id = ${newLoserId} WHERE id = ${matchId}`);
  const elo: Record<string, number> = {};
  for (const m of all.slice(0, idx)) {
    elo[m.winner_id] = Number(m.winner_elo_after);
    elo[m.loser_id] = Number(m.loser_elo_after);
    if (m.winner2_id) elo[m.winner2_id] = Number(m.winner2_elo_after);
    if (m.loser2_id) elo[m.loser2_id] = Number(m.loser2_elo_after);
  }
  const ids = (m: R) => [m.winner_id, m.loser_id, m.winner2_id, m.loser2_id].filter((x): x is string => Boolean(x));
  const touched = new Set(ids(all[idx]));
  const rest: R[] = newLoserId === null ? all.slice(idx + 1) : [{ ...all[idx], loser_id: newLoserId }, ...all.slice(idx + 1)];
  for (const m of rest) {
    const cur = (id: string | null) => (id ? elo[id] ?? START_ELO : 0);
    const W = [m.winner_id, m.winner2_id].filter((x): x is string => Boolean(x));
    const L = [m.loser_id, m.loser2_id].filter((x): x is string => Boolean(x));
    const avg = (xs: string[]) => xs.reduce((n, id) => n + cur(id), 0) / xs.length;
    const d = eloDelta(avg(W), avg(L));
    const b = { w1: cur(m.winner_id), l1: cur(m.loser_id), w2: cur(m.winner2_id), l2: cur(m.loser2_id) };
    for (const id of W) elo[id] = cur(id) + d.win;
    for (const id of L) elo[id] = cur(id) + d.lose;
    ids(m).forEach((id) => touched.add(id));
    queries.push(sql`
      UPDATE matches SET
        winner_elo_before = ${b.w1}, loser_elo_before = ${b.l1},
        winner_elo_after = ${b.w1 + d.win}, loser_elo_after = ${b.l1 + d.lose},
        winner2_elo_before = ${m.winner2_id ? b.w2 : null}, loser2_elo_before = ${m.loser2_id ? b.l2 : null},
        winner2_elo_after = ${m.winner2_id ? b.w2 + d.win : null}, loser2_elo_after = ${m.loser2_id ? b.l2 + d.lose : null}
      WHERE id = ${m.id}
    `);
  }
  for (const id of touched) {
    queries.push(sql`UPDATE player_elo SET elo = ${elo[id] ?? START_ELO} WHERE id = ${id}`);
  }
  await sql.transaction(queries);
  return true;
}

async function deleteMatchOnce(name: string, [a, b]: [string, string], before: string): Promise<void> {
  const sql = getSql();
  const done = await sql`SELECT 1 FROM migrations WHERE name = ${name};`;
  if (done.length > 0) return;
  const rows = await sql`
    SELECT id FROM matches
    WHERE ((winner_id = ${a} AND loser_id = ${b}) OR (winner_id = ${b} AND loser_id = ${a}))
      AND created_at < ${before}
    ORDER BY created_at DESC, id DESC LIMIT 1
  `;
  const mark = sql`INSERT INTO migrations (name) VALUES (${name})`;
  try {
    if (rows[0]) await deleteMatchRecalc(Number(rows[0].id), [mark]);
    else await mark;
  } catch (err) {
    const again = await sql`SELECT 1 FROM migrations WHERE name = ${name};`;
    if (again.length === 0) throw err;
  }
}

// "Stimmt nicht": Spiel löschen und für den Admin festhalten.
export async function disputeMatch(matchId: number, disputedBy: string): Promise<MatchRow | null> {
  await ready();
  const sql = getSql();
  const m = await getMatch(matchId);
  if (!m) return null;
  const ok = await deleteMatchRecalc(matchId, [
    sql`
      INSERT INTO disputes (match_id, winner_id, loser_id, entered_by, played_at, disputed_by, winner2_id, loser2_id)
      VALUES (${m.id}, ${m.winner_id}, ${m.loser_id}, ${m.entered_by}, ${m.created_at}, ${disputedBy}, ${m.winner2_id}, ${m.loser2_id})
    `,
  ]);
  return ok ? m : null;
}

// Admin löscht ein Spiel. Die Elo aller späteren Spiele wird dabei einmal neu
// berechnet und fest gespeichert – danach muss nichts mehr nachgerechnet
// werden. Festgehalten wird es in der Liste unter „Widersprüche“ (gesehen).
export async function adminDeleteMatch(matchId: number, adminId: string): Promise<MatchRow | null> {
  await ready();
  const sql = getSql();
  const m = await getMatch(matchId);
  if (!m) return null;
  const ok = await deleteMatchRecalc(matchId, [
    sql`
      INSERT INTO disputes (match_id, winner_id, loser_id, entered_by, played_at, disputed_by, winner2_id, loser2_id, seen, by_admin)
      VALUES (${m.id}, ${m.winner_id}, ${m.loser_id}, ${m.entered_by}, ${m.created_at}, ${adminId}, ${m.winner2_id}, ${m.loser2_id}, true, true)
    `,
  ]);
  return ok ? m : null;
}

export type DisputeRow = {
  id: number;
  match_id: number;
  winner_id: string;
  loser_id: string;
  winner2_id: string | null;
  loser2_id: string | null;
  entered_by: string | null;
  played_at: string;
  disputed_by: string;
  created_at: string;
  seen: boolean;
  by_admin: boolean;
};

export async function getDisputes(): Promise<DisputeRow[]> {
  await ready();
  const rows = await getSql()`SELECT * FROM disputes ORDER BY created_at DESC LIMIT 50`;
  return rows.map((d) => ({
    id: Number(d.id),
    match_id: Number(d.match_id),
    winner_id: d.winner_id,
    loser_id: d.loser_id,
    winner2_id: d.winner2_id ?? null,
    loser2_id: d.loser2_id ?? null,
    entered_by: d.entered_by ?? null,
    played_at: iso(d.played_at),
    disputed_by: d.disputed_by,
    created_at: iso(d.created_at),
    seen: Boolean(d.seen),
    by_admin: Boolean(d.by_admin),
  }));
}

export async function markDisputesSeen(): Promise<void> {
  await ready();
  await getSql()`UPDATE disputes SET seen = true WHERE seen = false`;
}

// Neue Anmeldungen, die der Admin noch nicht gesehen hat.
export async function getUnseenSignups(): Promise<{ id: string; name: string }[]> {
  await ready();
  const rows = await getSql()`SELECT id, name FROM players WHERE admin_seen = false ORDER BY created_at ASC`;
  return rows.map((r) => ({ id: String(r.id), name: String(r.name) }));
}

export async function countUnseenSignups(): Promise<number> {
  await ready();
  const rows = await getSql()`SELECT count(*)::int AS n FROM players WHERE admin_seen = false`;
  return Number(rows[0]?.n ?? 0);
}

export async function markSignupsSeen(): Promise<void> {
  await ready();
  await getSql()`UPDATE players SET admin_seen = true WHERE admin_seen = false`;
}

export async function countUnseenDisputes(): Promise<number> {
  await ready();
  const rows = await getSql()`SELECT count(*)::int AS n FROM disputes WHERE seen = false`;
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Sicherung

// Alles, was sich nicht neu berechnen lässt: Spieler, Spiele, Widersprüche.
// (Elo, Level, Abzeichen usw. ergeben sich aus den Spielen.)
export async function exportAll(): Promise<{
  players: Row[];
  matches: Row[];
  disputes: Row[];
  player_elo: Row[];
}> {
  await ready();
  const sql = getSql();
  const [players, matches, disputes, player_elo] = await Promise.all([
    sql`SELECT * FROM players ORDER BY created_at, id`,
    sql`SELECT * FROM matches ORDER BY created_at, id`,
    sql`SELECT * FROM disputes ORDER BY created_at, id`,
    sql`SELECT * FROM player_elo ORDER BY id`,
  ]);
  return { players, matches, disputes, player_elo };
}

export async function lastBackupAt(): Promise<string | null> {
  await ready();
  const rows = await getSql()`SELECT max(sent_at) AS at FROM backup_log`;
  return rows[0]?.at ? iso(rows[0].at) : null;
}

export async function logBackup(matches: number): Promise<void> {
  await ready();
  await getSql()`INSERT INTO backup_log (matches) VALUES (${matches})`;
}

// ---------------------------------------------------------------------------
// Fehlerprotokoll

// Speichert einen Fehler. Gibt zurück, ob dafür eine Admin-Mail rausgehen
// soll: höchstens eine alle 30 Minuten (die Mail fasst dann alles seitdem
// zusammen). Bei mehr als 100 Einträgen pro Stunde wird nichts mehr
// gespeichert, damit das Protokoll nicht vollläuft.
export async function logError(place: string, message: string): Promise<{ mail: boolean; recent: { place: string; message: string; at: string }[] }> {
  await ready();
  const sql = getSql();
  const flood = await sql`SELECT count(*)::int AS n FROM error_log WHERE created_at > now() - interval '1 hour'`;
  if (Number(flood[0].n) >= 100) return { mail: false, recent: [] };
  await sql`INSERT INTO error_log (place, message) VALUES (${place.slice(0, 200)}, ${message.slice(0, 1000)})`;
  // Mail nur, wenn in den letzten 30 Minuten keine rausging. Das UPDATE
  // markiert alle offenen Einträge auf einmal; nur wer etwas markiert, mailt.
  const claimed = await sql`
    UPDATE error_log SET mailed = true
    WHERE mailed = false
      AND NOT EXISTS (SELECT 1 FROM error_log WHERE mailed = true AND created_at > now() - interval '30 minutes')
    RETURNING place, message, created_at
  `;
  return {
    mail: claimed.length > 0,
    recent: claimed.map((r) => ({ place: r.place, message: r.message, at: iso(r.created_at) })),
  };
}

export async function countErrors(days: number): Promise<number> {
  await ready();
  const rows = await getSql()`SELECT count(*)::int AS n FROM error_log WHERE created_at > now() - make_interval(days => ${days})`;
  return Number(rows[0].n);
}
