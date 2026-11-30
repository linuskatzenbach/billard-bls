import Link from "next/link";

// Anbieterkennzeichnung nach § 18 Abs. 1 MStV (nicht geschäftsmäßig, daher kein § 5 DDG).
export const metadata = { title: "Impressum – Billard BLS" };

export default function ImpressumPage() {
  return (
    <div className="legal">
      <Link href="/profil" className="back-link">
        ← Zurück
      </Link>
      <h1>Impressum</h1>

      <h2>Angaben gemäß § 18 Abs. 1 MStV</h2>
      <p>
        Linus Katzenbach
        <br />
        Jungiusstr. 6
        <br />
        20355 Hamburg
      </p>

      <h2>Kontakt</h2>
      <p>
        E-Mail: <a href="mailto:billard@law-school.de">billard@law-school.de</a>
      </p>

      <h2>Hinweis</h2>
      <p>
        Billard BLS ist ein privates, nicht kommerzielles Projekt von Studierenden der Bucerius Law School. Es ist kein
        Angebot der Bucerius Law School.
      </p>

      <p>
        <Link href="/datenschutz">Datenschutz ›</Link>
      </p>
    </div>
  );
}
