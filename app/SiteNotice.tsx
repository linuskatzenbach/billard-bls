"use client";

import { useEffect, useState } from "react";

// Einmaliger Hinweis beim nächsten Öffnen der App (gemerkt im Browser).
// Für einen neuen Hinweis einfach ID und Text ändern.
const NOTICE_ID = "2026-12-08-kapazitaet";
const NOTICE_TEXT =
  "Weil mittlerweile so viel gezockt wird, hatten wir vorhin kurz die Serverkapazitäten erreicht. " +
  "Der Code wurde jetzt optimiert, sodass wieder alles klappen sollte. Wenn in den nächsten Tagen " +
  "Spiele trotzdem nicht gespeichert werden oder andere Probleme auftreten, schreibt mir bitte einmal kurz.";

const key = `billard:site-notice:${NOTICE_ID}`;

export default function SiteNotice() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      return;
    }
    // Erst nach der Break-Animation zeigen.
    const firstOpen = !document.documentElement.classList.contains("bs-seen");
    const t = setTimeout(() => setOpen(true), firstOpen ? 3800 : 500);
    return () => clearTimeout(t);
  }, []);
  if (!open) return null;
  const close = () => {
    try {
      localStorage.setItem(key, "1");
    } catch {}
    setOpen(false);
  };
  return (
    <div className="sn-backdrop" role="dialog" aria-modal="true" aria-labelledby="sn-h">
      <div className="sn-card">
        <p className="sn-h" id="sn-h">Achtung</p>
        <p className="sn-text">{NOTICE_TEXT}</p>
        <button type="button" className="sn-btn" onClick={close}>
          Alles klar
        </button>
      </div>
    </div>
  );
}
