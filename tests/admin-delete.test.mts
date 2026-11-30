// Admin löscht ein Spiel: spätere Spiele und gespeicherte Elo werden fest neu berechnet.
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
process.env.LOCAL_PGLITE_DIR = mkdtempSync(join(tmpdir(), "billard-admindel-"));

const { recordMatch, adminDeleteMatch, getMatch, getDisputes } = await import("../lib/db.ts");
const { getSql } = await import("../lib/sql.ts");

const a = await recordMatch({ winnerIds: ["linus"], loserIds: ["julian"], enteredBy: "linus" });
const b = await recordMatch({ winnerIds: ["julian"], loserIds: ["linus"], enteredBy: "julian" });
await adminDeleteMatch(a.id, "linus");

const count = Number((await getSql()`SELECT count(*)::int AS n FROM matches`)[0].n);
const left = (await getMatch(b.id))!;
const elo = async (id: string) => Number((await getSql()`SELECT elo FROM player_elo WHERE id = ${id}`)[0].elo);
const d = (await getDisputes())[0];
const ok =
  count === 1 &&
  left.winner_elo_before === 1500 && left.loser_elo_before === 1500 &&
  (await elo("julian")) === left.winner_elo_after && (await elo("linus")) === left.loser_elo_after &&
  d?.by_admin === true && d.seen === true;
console.log(ok ? "OK – Spiel gelöscht, Elo fest neu berechnet" : "FEHLER – Elo nach Admin-Löschung falsch");
process.exit(ok ? 0 : 1);
