import { connection } from "next/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { berlinDateTime, getOverview } from "@/lib/server";
import MatchList, { type AdminMatch } from "./MatchList";

export default async function AdminMatchesPage() {
  await connection();
  const session = await getSession();
  if (!session?.admin) redirect("/profil");
  const { world, nameOf } = await getOverview();
  const tourney = new Set((world.tournaments ?? []).flatMap((t) => t.results.map((r) => r.matchId)));

  const matches: AdminMatch[] = [...world.matches].reverse().map((m) => ({
    id: m.id,
    winners: [m.winner_id, m.winner2_id].filter((x): x is string => Boolean(x)).map(nameOf),
    losers: [m.loser_id, m.loser2_id].filter((x): x is string => Boolean(x)).map(nameOf),
    delta: m.winner_elo_after - m.winner_elo_before,
    at: berlinDateTime(m.created_at),
    enteredBy: m.entered_by ? nameOf(m.entered_by) : "–",
    tournament: tourney.has(m.id),
  }));

  return (
    <>
      <Link href="/profil/admin" className="back-link">
        ← Admin-Bereich
      </Link>
      <h1>Spiele</h1>
      <p className="subtitle">{matches.length} Spiele · neueste zuerst</p>
      <p className="hint-left">
        Löschen entfernt das Spiel endgültig. Die Elo aller späteren Spiele wird dabei einmal neu berechnet und
        gespeichert; Rangliste und Profile stimmen sofort. Gelöschte Turnierspiele sind danach wieder offen. Das
        Spiel erscheint im Admin-Bereich unter „Widersprüche“ als „vom Admin gelöscht“.
      </p>
      <MatchList matches={matches} />
    </>
  );
}
