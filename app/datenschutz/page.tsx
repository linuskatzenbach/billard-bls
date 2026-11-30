import Link from "next/link";

export default function DatenschutzPage() {
  return (
    <div className="legal">
      <Link href="/profil" className="back-link">
        ← Zurück
      </Link>
      <h1>Datenschutz</h1>

      <h2>Wer ist verantwortlich?</h2>
      <p>
        Verantwortlich für die Datenverarbeitung ist Linus Katzenbach, Jungiusstr. 6, 20355 Hamburg, E-Mail:{" "}
        <a href="mailto:billard@law-school.de">billard@law-school.de</a> (siehe <Link href="/impressum">Impressum</Link>).
      </p>
      <p>
        Billard BLS ist ein privates, nicht kommerzielles Projekt von Studierenden der Bucerius Law School. Es ist kein
        Angebot der Bucerius Law School.
      </p>

      <h2>Welche Daten speichern wir?</h2>
      <ul>
        <li>deine Uni-Mail-Adresse (nur für die Anmeldung, nicht öffentlich sichtbar)</li>
        <li>deinen Vornamen (aus der Uni-Mail, bei Namensgleichheit mit Anfangsbuchstaben des Nachnamens) und deinen Jahrgang</li>
        <li>deine eingetragenen Spiele mit Datum und Uhrzeit sowie die daraus berechneten Werte (Elo, Level, Statistiken)</li>
      </ul>
      <p>
        Öffentlich sichtbar sind dein Vorname, dein Jahrgang, deine Spiele und die daraus berechneten Werte – das ist der Sinn der
        Rangliste.
      </p>

      <h2>Wofür?</h2>
      <p>
        Nur für den Betrieb der Rangliste: Anmeldung, Anzeige der Spiele und Ranglisten. Keine Werbung, keine
        Werbe-Tracker, keine Weitergabe an Dritte zu anderen Zwecken.
      </p>

      <h2>Technik</h2>
      <p>
        Die Seite läuft bei Vercel (Hosting), die Daten liegen in einer Datenbank bei Neon. Anmelde-Mails werden über
        Gmail verschickt. Es wird nur ein Anmelde-Cookie gesetzt, das für die Funktion nötig ist. Um zu sehen, wie oft die Seite
        genutzt wird, zählen wir Seitenaufrufe anonym mit Vercel Web Analytics – ohne Cookies und ohne dass einzelne
        Besucher wiedererkannt werden.
      </p>

      <h2>Löschen</h2>
      <p>
        Schreib eine Mail an <a href="mailto:billard@law-school.de">billard@law-school.de</a>, dann löschen wir dein
        Profil bzw. deine Mail-Adresse.
      </p>
    </div>
  );
}
