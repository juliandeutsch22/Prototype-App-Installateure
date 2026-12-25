import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import RechnungDetail, { mahnungZeile, type RechnungAktion } from '@/features/invoices/RechnungDetail';
import { mahnungPdfLaden, rechnungPdfLaden, stornorechnungPdfLaden } from '@/features/invoices/belegeLaden';
import { mahnkostenRest } from '@/features/invoices/mahnung';
import { listMahnungenZurRechnung } from '@/lib/db/invoices';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import type { WithId } from '@/lib/db/core';
import type { Company, Invoice, Mahnung } from '@/types';
import { useAuth } from '@/app/AuthContext';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';

/**
 * DIE RECHNUNG IN DER AKTE (Auftrag 03.11.2026: „die Rechnungen sollten
 * sich direkt in der Akte öffnen lassen … und nicht einfach zur
 * Rechnungsseite wechseln“). Seit E99 in der Kunden- und der Baustellenakte
 * dasselbe Fenster: vorher sprang die Baustellenakte auf die Rechnungsseite.
 *
 * Dasselbe Seitenfenster wie auf der Rechnungsseite (`RechnungDetail`):
 * Angaben, Leistungen, Summen, Zahlstand und Mahnungen; die Rechnung, ihre
 * Mahnungen und eine ausgestellte Stornorechnung als PDF. Was Geld- oder
 * Belegstände schreibt — Zahlung, Mahnung, Storno, E-Rechnung, Bankgarantie —
 * bleibt bei den Rechnungen: dort führen Mahnlauf, Zahlungsabgleich und
 * Rechnungskreis es mit, und zwei Wege zu denselben Buchungen liefen
 * auseinander. „In Rechnungen bearbeiten“ öffnet dort genau dieses Fenster.
 */
export default function AkteRechnungFenster({
  inv,
  companyId,
  company,
  onClose,
}: {
  inv: WithId<Invoice> | null;
  companyId: string;
  company: Company | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const { user, einblick } = useAuth();
  const [mahnungen, setMahnungen] = useState<{ fuer: string; liste: WithId<Mahnung>[] } | null>(null);

  // Auch ohne Mahnstufe: eine zurückgenommene Mahnung steht nur in dieser Liste (G-7) — wie auf der Rechnungsseite.
  const id = inv?.id;
  // Die Projektleitung liest keine Mahnungen; aus der leeren Antwort entstünde eine falsche Zahl.
  const darfMahnungen = user?.role !== 'Projektleiter';
  useEffect(() => {
    if (!id || !darfMahnungen) {
      setMahnungen(null);
      return;
    }
    let weg = false;
    listMahnungenZurRechnung(companyId, id)
      .then((liste) => { if (!weg) setMahnungen({ fuer: id, liste }); })
      // Ohne Liste bleibt die Zeile „Gemahnt“ — die Rechnung selbst ist lesbar.
      .catch(() => { if (!weg) setMahnungen(null); });
    return () => { weg = true; };
  }, [companyId, id, darfMahnungen]);

  const laden = (was: () => Promise<void>, fehler: string) => () => {
    void was().catch((err: unknown) => toast.error(grundAus(err, fehler)));
  };

  // Die PDFs brauchen die Firmendaten; solange sie fehlen, bleibt der Weg zum Bearbeiten.
  const aktionen: RechnungAktion[] = inv ? [
    ...(company ? [{ label: 'PDF laden', onSelect: laden(() => rechnungPdfLaden(company, inv), 'Das PDF konnte nicht erzeugt werden.') }] : []),
    ...(company && inv.stornoNummer
      ? [{ label: 'Stornorechnung (PDF)', onSelect: laden(() => stornorechnungPdfLaden(company, inv), 'Die Stornorechnung konnte nicht geladen werden.') }]
      : []),
    {
      label: 'In Rechnungen bearbeiten',
      onSelect: () => navigate(`/invoices?suche=${encodeURIComponent(inv.invoiceNumber)}&oeffnen=${encodeURIComponent(inv.id)}`),
    },
  ] : [];

  const liste = inv && mahnungen?.fuer === inv.id ? mahnungen.liste : [];
  return (
    <RechnungDetail
      inv={inv}
      onClose={onClose}
      aktionen={aktionen}
      mahnungen={liste.map(mahnungZeile)}
      mahnkostenOffen={inv && mahnungen?.fuer === inv.id ? mahnkostenRest(liste, inv) : 0}
      onMahnungLaden={company ? (mid) => {
        const m = liste.find((x) => x.id === mid);
        if (m) laden(() => mahnungPdfLaden(company, m), 'Die Mahnung konnte nicht geladen werden.')();
      } : undefined}
      verlauf={inv && verlaufSichtbar(user?.role, 'rechnung', !!einblick)
        ? <ObjektVerlauf companyId={companyId} objektart="rechnung" objektId={inv.id} />
        : null}
    />
  );
}
