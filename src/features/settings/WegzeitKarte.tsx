import { useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { wegzeitUmstellen } from '@/lib/db/zeitkonto';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { standardZeitfeldAktiv } from '@/lib/standardZeitfelder';
import { todayStr } from '@/lib/time';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import { WEGZEIT_HILFE } from '@/lib/wegzeit';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import Schalter from '@/components/Schalter';
import Speicherleiste from '@/components/Speicherleiste';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * ZÄHLT DIE WEGZEIT ZUR ARBEITSZEIT? (Z-14, Kanzlei-Recherche K-5)
 *
 * Eine Regel mit Beginn statt eines einfachen Schalters: ohne „Gilt ab“
 * änderte sie rückwirkend jeden Saldo und jeden Lohnmonat.
 */
export default function WegzeitKarte() {
  const { company, reloadCompany } = useAuth();
  const toast = useToast();
  const verlauf = company?.wegzeitVerlauf ?? [];
  const letzter = verlauf[verlauf.length - 1];
  const gespeichert = letzter?.zaehlt === true;
  const [an, setAn] = useState(gespeichert);
  const [ab, setAb] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [folge, setFolge] = useState<{ buchungen: number; personen: number } | null>(null);
  const uebernehmen = (wert: boolean) => { setAn(wert); setAb(''); setFehler(null); };
  useInhaltUebernehmen(gespeichert, uebernehmen);

  const heute = todayStr();
  const geaendert = an !== gespeichert;

  function umschalten(wert: boolean) {
    setAn(wert);
    setFehler(null);
    // Eine Umstellung, die noch bevorsteht, nimmt man am selben Tag zurück.
    setAb(wert !== gespeichert && letzter && letzter.ab > heute ? letzter.ab : '');
  }

  async function pruefen() {
    if (!ab) {
      setFehler('Bitte angeben, ab wann es gilt.');
      document.getElementById('wegzeit-ab')?.focus();
      return;
    }
    setSpeichert(true);
    setFehler(null);
    try {
      setFolge(await wegzeitUmstellen({ zaehlt: an, ab, nurPruefen: true }));
    } catch (e) {
      setFehler(grundAus(e, 'Die Einstellung konnte nicht geprüft werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  async function umstellen() {
    try {
      await wegzeitUmstellen({ zaehlt: an, ab });
    } catch (e) {
      throw new Error(grundAus(e, 'Die Einstellung konnte nicht gespeichert werden.'));
    }
    setFolge(null);
    await reloadCompany();
    toast.success(an ? `Wegzeit zählt ab ${datumAT(ab)}` : `Wegzeit zählt ab ${datumAT(ab)} nicht mehr`);
  }

  const stand = letzter && (letzter.ab > heute
    ? `Ab ${datumAT(letzter.ab)} zählt sie ${letzter.zaehlt ? 'zur Arbeitszeit' : 'nicht mehr'}.`
    : `Seit ${datumAT(letzter.ab)} zählt sie ${letzter.zaehlt ? 'zur Arbeitszeit' : 'nicht mehr'}.`);

  return (
    <Card
      title="Wegzeit"
      hint={
        <>
          {WEGZEIT_HILFE}
          <br />
          <br />
          Ob diese Minuten Arbeitszeit sind, hängt an Arbeitsort, Kollektivvertrag und Dienstvertrag.
          Nach dem Kollektivvertrag Metallgewerbe werden sie vergütet, zählen aber nicht als
          Arbeitszeit — so rechnet Senklot, solange hier nichts anderes steht. Die Vergütung selbst
          rechnet die Lohnverrechnung.
          <br />
          <br />
          Eingeschaltet zählen sie ab dem gewählten Tag im Zeitkonto, bei den Überstunden, in der
          Lohn-Datei und im Stundennachweis. Baustellenstunden, Handwerksschein und Rechnung bleiben
          bei Von–Bis. Die Prüfung auf 12 und 60 Stunden lässt die Wegzeit bei Erwachsenen außer
          Acht (§ 20b AZG); bei Jugendlichen zählt sie mit.
          <br />
          <br />
          Eine Umstellung verschieben: zuerst ab demselben Tag wieder umschalten, dann mit dem
          richtigen Tag neu eintragen.
        </>
      }
    >
      <div className="formular">
        <Schalter
          id="wegzeit-zaehlt"
          label="Wegzeit zählt zur Arbeitszeit"
          beschreibung={stand || undefined}
          an={an}
          gespeichert={gespeichert}
          onChange={umschalten}
        />
        {geaendert && (
          <div className="mt-3">
            <InputField
              id="wegzeit-ab" type="date" label="Gilt ab" pflicht value={ab}
              aria-invalid={!!fehler && !ab ? true : undefined}
              onChange={(e) => { setAb(e.target.value); setFehler(null); }}
            />
            <p className="mt-1 text-meta text-ink-muted">Zeiten vor diesem Tag bleiben, wie sie sind.</p>
          </div>
        )}
        {an && !standardZeitfeldAktiv(company?.zeitStandardfelder, 'travelTime') && (
          <p className="mt-3 text-meta text-ink-muted">Das Feld „Wegzeit“ ist in der Zeiterfassung ausgeblendet (Zeitfelder).</p>
        )}
        {fehler && <div className="mt-3"><ErrorState message={fehler} /></div>}
        <Speicherleiste
          geaendert={geaendert} speichert={speichert}
          onVerwerfen={() => uebernehmen(gespeichert)} onSpeichern={() => void pruefen()}
        />
      </div>
      <ConfirmDialog
        open={folge !== null}
        title={an ? `Wegzeit ab ${ab ? datumAT(ab) : ''} als Arbeitszeit zählen?` : `Wegzeit ab ${ab ? datumAT(ab) : ''} nicht mehr zählen?`}
        message={!folge ? undefined : folge.buchungen === 0
          ? 'Bisher ist ab diesem Tag keine Wegzeit eingetragen. Zeiten davor bleiben, wie sie sind.'
          : `${folge.buchungen === 1 ? 'Eine schon eingetragene Zeit' : `${folge.buchungen} schon eingetragene Zeiten`} von ${folge.personen === 1 ? 'einer Person' : `${folge.personen} Personen`} ${folge.buchungen === 1 ? 'zählt' : 'zählen'} danach ${an ? 'mehr' : 'weniger'}. Zeiten davor bleiben, wie sie sind.`}
        confirmLabel="Umstellen"
        confirmTone="primary"
        onCancel={() => setFolge(null)}
        onConfirm={umstellen}
      />
    </Card>
  );
}
