"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

export type AdminMatch = {
  id: number;
  winners: string[];
  losers: string[];
  delta: number;
  at: string;
  enteredBy: string;
  tournament: boolean;
};

const PAGE = 50;

export default function MatchList({ matches }: { matches: AdminMatch[] }) {
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [gone, setGone] = useState<Set<number>>(new Set());

  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return matches.filter((m) => {
      if (gone.has(m.id)) return false;
      if (words.length === 0) return true;
      const hay = [...m.winners, ...m.losers, m.at, `#${m.id}`].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [matches, q, gone]);

  return (
    <>
      <input
        type="search"
        className="opp-search am-search"
        placeholder="🔍 Spieler, Datum oder #Nummer …"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setLimit(PAGE);
        }}
      />
      {filtered.length === 0 ? (
        <p className="empty small">Keine Spiele gefunden.</p>
      ) : (
        <div className="card disputes">
          {filtered.slice(0, limit).map((m) => (
            <Row key={m.id} m={m} onDeleted={() => setGone((s) => new Set(s).add(m.id))} />
          ))}
        </div>
      )}
      {filtered.length > limit && (
        <button type="button" className="linkish am-more" onClick={() => setLimit((n) => n + PAGE)}>
          Weitere {Math.min(PAGE, filtered.length - limit)} anzeigen
        </button>
      )}
    </>
  );
}

function Row({ m, onDeleted }: { m: AdminMatch; onDeleted: () => void }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "confirm" | "busy" | "error">("idle");
  const [msg, setMsg] = useState("");
  const doubles = m.winners.length === 2;

  async function remove() {
    setState("busy");
    const res = await fetch("/api/admin/match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matchId: m.id }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      setMsg(data.error ?? "Hat nicht geklappt.");
      setState("error");
      return;
    }
    onDeleted();
    router.refresh();
  }

  return (
    <div className="dispute-row am-row">
      <div className="am-main">
        <div>
          <b>{m.winners.join(" & ")}</b> schlägt <b>{m.losers.join(" & ")}</b>
          {m.tournament ? <span className="muted small"> (Turnier)</span> : doubles && <span className="muted small"> (Doppel)</span>}
        </div>
        <div className="muted small">
          #{m.id} · {m.at} · ±{Math.abs(m.delta)} Elo · eingetragen von {m.enteredBy}
        </div>
        {state === "error" && <div className="small dispute-err">{msg}</div>}
      </div>
      <div className="am-actions">
        {state === "idle" || state === "error" ? (
          <button type="button" className="linkish danger" onClick={() => setState("confirm")}>
            Löschen
          </button>
        ) : (
          <>
            <button type="button" className="linkish danger" disabled={state === "busy"} onClick={remove}>
              {state === "busy" ? "…" : "Ja, löschen"}
            </button>
            <button type="button" className="linkish" disabled={state === "busy"} onClick={() => setState("idle")}>
              Nein
            </button>
          </>
        )}
      </div>
    </div>
  );
}
