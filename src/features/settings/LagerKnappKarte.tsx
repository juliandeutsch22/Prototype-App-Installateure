import { useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import { updateCompany } from '@/lib/db/company';
import { leseZahl } from '@/lib/zahl';
import Card from '@/components/Card';
import Speicherleiste from '@/components/Speicherleiste';
import ZahlFeld from '@/components/ZahlFeld';
import Schalter from '@/components/Schalter';
import { useToast } from '@/components/Toast';
import { ErrorState } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { KNAPP_VORGABE, knappGrenze } from '@/features/orders/lagerartikel';

/** Wie die Datenbank (`companies_lager_knapp_grenze`). */
const HOECHSTENS = 1_000_000;

/**
 * „KNAPP OHNE MINDESTMENGE“ (M-15, Durchsicht 23.11.2026): bis hierher hieß
 * knapp ohne Mindestmenge in jedem Betrieb „höchstens 5 frei“ — für Meter
 * Rohr wie für Rollen Hanf. Jetzt stellt die Spitze die Zahl selbst ein.
 *
 * AUS IST EIN EIGENER WERT, NICHT 0: mit 0 wäre ein Artikel knapp, sobald
 * nichts mehr frei ist; „aus“ heißt, ohne Mindestmenge warnt das Lager gar
 * nicht — nur unter der Mindestmenge. Gespeichert wird „aus“ als leerer Wert.
 *
 * Bei den Sätzen neben „Katalog und Preisvergleich“: dort stehen die übrigen
 * Zahlen der Spitze zum Material. Schreiben darf die Spitze
 * (`companies_aendern`).
 */
export default function LagerKnappKarte() {
  const { user, company, reloadCompany } = useAuth();
  const toast = useToast();
  const [an, setAn] = useState(true);
  const [zahl, setZahl] = useState('');
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const gespeichert = knappGrenze(company);
  const alsText = (g: number | null) => (g === null ? String(KNAPP_VORGABE) : String(g).replace('.', ','));
  // Nur, wenn sich DIESER Wert im Betrieb geändert hat — speichert eine andere Karte, bleibt das Getippte.
  const uebernehmen = (g: number | null) => {
    setAn(g !== null);
    setZahl(alsText(g));
  };
  useInhaltUebernehmen(gespeichert, uebernehmen);
  const geaendert = an !== (gespeichert !== null) || (an && zahl !== alsText(gespeichert));

  async function speichern() {
    if (!user) return;
    setFehler(null);
    let wert: number | null = null;
    if (an) {
      const z = leseZahl(zahl);
      if (z.fehler || z.wert === null || z.wert < 0 || z.wert > HOECHSTENS) {
        setFehler('Knapp ab: bitte eine Zahl ab 0 — oder „Ohne Mindestmenge warnen“ ausschalten.');
        return;
      }
      wert = Math.round(z.wert * 1000) / 1000;
    }
    setSpeichert(true);
    try {
      await updateCompany(user.companyId, { lagerKnappGrenze: wert });
      await reloadCompany();
      toast.success(wert === null ? 'Ohne Mindestmenge warnt das Lager nicht mehr' : 'Grenze für „knapp“ gespeichert');
    } catch (err) {
      setFehler(grundAus(err, 'Die Einstellung konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Card
      title="Lager: knapp"
      hint={
        <>
          Ein Lagerartikel mit Mindestmenge ist knapp, sobald weniger frei ist als sie. Für Artikel
          ohne Mindestmenge gilt diese Zahl: knapp, wenn höchstens so viel frei ist — gleich in
          welcher Einheit. Ausgeschaltet warnt das Lager bei ihnen nicht; dann zählt nur die
          Mindestmenge. 0 heißt: knapp, sobald nichts mehr frei ist.
        </>
      }
    >
      <div className="formular flex flex-col gap-4">
        <Schalter id="lagerKnappAn" label="Ohne Mindestmenge warnen" an={an} gespeichert={gespeichert !== null} onChange={setAn} />
        {an && (
          <ZahlFeld id="lagerKnappGrenze" label="Knapp ab höchstens … frei" value={zahl} onChange={setZahl} />
        )}
        {fehler && <ErrorState message={fehler} />}
        <Speicherleiste
          geaendert={geaendert}
          speichert={speichert}
          onVerwerfen={() => { setFehler(null); uebernehmen(gespeichert); }}
          onSpeichern={() => void speichern()}
          speichernText="Lager-Einstellung speichern"
        />
      </div>
    </Card>
  );
}
