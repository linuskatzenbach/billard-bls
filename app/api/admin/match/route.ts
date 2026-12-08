import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { adminDeleteMatch } from "@/lib/db";
import { reportError } from "@/lib/alert";
import { jsonError, readJson, refreshWorld } from "@/lib/server";

// Admin löscht ein Spiel endgültig (ohne Zeitlimit, ohne Mail). Die Elo
// aller späteren Spiele wird dabei einmal neu berechnet und gespeichert.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.admin) return jsonError("Nur für den Admin.", 403);
  const body = await readJson<{ matchId: number }>(req);
  const matchId = Number(body.matchId);
  if (!Number.isInteger(matchId) || matchId <= 0) return jsonError("Ungültiges Spiel.");
  try {
    const deleted = await adminDeleteMatch(matchId, session.playerId);
    if (!deleted) return jsonError("Dieses Spiel gibt es nicht mehr.", 404);
  } catch (err) {
    await reportError("Admin: Spiel löschen", err);
    return jsonError("Das Spiel konnte gerade nicht gelöscht werden. Bitte nochmal versuchen.", 503);
  }
  await refreshWorld();
  return NextResponse.json({ success: true });
}
