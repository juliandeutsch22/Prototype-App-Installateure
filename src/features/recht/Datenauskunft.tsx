import { useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import {
  personAuskunftDatei, personLoeschen, type AuskunftArt, type LoeschBericht,
} from '@/lib/db/auskunft';
import Card from '@/components/Card';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import Hinweiszeile from '@/components/Hinweiszeile';
import { useToast } from '@/components/Toast';
import { datumAT } from '@/lib/datum';
import { auskunftDateiname, sofortBezeichnung, zeigtAuskunft } from './auskunftDatei';
import { grundAus } from '@/lib/fehlerGrund';

/**
 * Datenschutz je Person — Auskunft (Art. 15) und Löschung (Art. 17) — in der
 * Benutzer- und der Kundenakte.
 *
 * NUR FÜR DIE GESCHÄFTSFÜHRUNG, und nicht im Supporteinblick. Beides zieht
 * die Datenbank ohnehin (`person_auskunft`, `person_loeschen`); hier fehlt der
 * Knopf, wo er nur mit einer Fehlermeldung antworten könnte.
 *
 * DIE AUSKUNFT IST EINE DATEI, KEINE ANSICHT. Sie geht an die Person hinaus;
 * der Betrieb soll sie weitergeben können, wie sie ist.
 *
 * DIE LÖSCHUNG BEGINNT MIT DEM PROBELAUF. Erst steht im Dialog, was gelöscht
 * wird und was bis wann aufbewahrt werden muss; gelöscht wird erst danach.
 */
export default function Datenauskunft({
  art,
  id,
  onGeloescht,
  aktiv = false,
}: {
  art: AuskunftArt;
  id: string;
  /**
   * Ein noch aktives Konto (nur bei Mitarbeitern). Gelöscht wird erst nach
   * dem Deaktivieren — das sagt der Knopf jetzt vorher (Testbericht
   * 30.09.2026, M42), statt erst nach dem Klick eine Meldung zu schicken.
   */
  aktiv?: boolean;
  /** Nach der Löschung: die Akte neu laden, oder — war es der ganze Kunde — verlassen. */
  onGeloescht?: (ganz: boolean) => void;
}) {
  const { user, einblick } = useAuth();
  const toast = useToast();
  const [laedt, setLaedt] = useState<'auskunft' | 'probe' | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [probe, setProbe] = useState<LoeschBericht | null>(null);
  const [teile, setTeile] = useState<{ fertig: number; gesamt: number } | null>(null);

  if (!zeigtAuskunft(user?.role, !!einblick)) return null;

  async function herunterladen() {
    setLaedt('auskunft');
    setFehler(null);
    setTeile(null);
    try {
      /*
        IN TEILEN (K4, Durchsicht 15.11.2026): vorher brach die Auskunft über
        8 MB ab — etwa bei einer Hausverwaltung mit Hunderten unterschriebenen
        Scheinen — und verwies auf einen Weg, der an derselben Grenze endete.
      */
      const { blob, kopf } = await personAuskunftDatei(art, id, (fertig, gesamt) => setTeile({ fertig, gesamt }));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = auskunftDateiname(String(kopf.person ?? ''), String(kopf.erstellt_am ?? ''));
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Datenauskunft heruntergeladen');
    } catch (e) {
      // Die Meldung der Datenbank ist für Menschen geschrieben.
      setFehler(grundAus(e, 'Die Auskunft konnte nicht erstellt werden.'));
    } finally {
      setLaedt(null);
      setTeile(null);
    }
  }

  async function pruefen() {
    setLaedt('probe');
    setFehler(null);
    try {
      setProbe(await personLoeschen(art, id, true));
    } catch (e) {
      // Etwa: „Zuerst das Konto deaktivieren".
      setFehler(grundAus(e, 'Die Löschung konnte nicht geprüft werden.'));
    } finally {
      setLaedt(null);
    }
  }

  /*
    EIN UNBEKANNTER SCHLÜSSEL ERSCHEINT NICHT ROH. Kommt aus der Datenbank ein
    Teil, den die Oberfläche noch nicht benennen kann, zählt er unter
    „Weitere Einträge“ mit — die Zahl stimmt, nur der Name fehlt. Dass das
    nicht vorkommt, prüft `tests/unit/loeschBezeichnungen.test.ts`.
  */
  const sofort: Array<[string, number]> = [];
  let weitere = 0;
  for (const [schluessel, n] of probe ? Object.entries(probe.sofort) : []) {
    if (!(n > 0)) continue;
    const name = sofortBezeichnung(art, schluessel);
    if (name) sofort.push([name, n]);
    else weitere += n;
  }
  if (weitere > 0) sofort.push(['Weitere Einträge', weitere]);

  return (
    <Card
      title="Datenschutz"
      hint={
        <>
          Nach der DSGVO kann jede Person erfahren, was der Betrieb über sie gespeichert hat
          (Auskunft, Art. 15), und die Löschung verlangen (Art. 17). Die Auskunft ist eine Datei mit
          allem zu {art === 'kunde' ? 'diesem Kunden' : 'dieser Person'} — Daten anderer bleiben
          draußen; vor dem Weitergeben den Hinweis darin lesen. Gelöscht wird, was nicht aufbewahrt
          werden muss; Belege und Zeitaufzeichnungen bleiben nach § 132 BAO sieben Jahre gesperrt
          erhalten. Vor dem Löschen zeigt ein Probelauf, was geschieht.
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" loading={laedt === 'auskunft'} onClick={() => void herunterladen()}>
            Auskunft herunterladen
          </Button>
          <Button
            variant="ghost"
            loading={laedt === 'probe'}
            disabled={art === 'mitarbeiter' && aktiv}
            onClick={() => void pruefen()}
          >
            Löschen …
          </Button>
        </div>
        {laedt === 'auskunft' && teile && teile.gesamt > 1 && (
          <p className="text-meta text-ink-muted" role="status">Teil {teile.fertig} von {teile.gesamt} abgeholt</p>
        )}
        {art === 'mitarbeiter' && aktiv && (
          <Hinweiszeile>
            <p>
              <b>Zuerst deaktivieren.</b> Gelöscht wird nur ein deaktiviertes Konto — wer noch
              arbeitet, braucht Einsätze und Zeiten. Den Status auf „Deaktiviert“ stellen und
              speichern.
            </p>
          </Hinweiszeile>
        )}
        {fehler && <Hinweiszeile stufe="fehl" role="alert">{fehler}</Hinweiszeile>}
      </div>

      <ConfirmDialog
        open={probe !== null}
        title={probe?.ganz ? `${probe.person} ganz löschen?` : `Daten von ${probe?.person ?? ''} löschen?`}
        confirmLabel="Jetzt löschen"
        gesperrt={!!probe?.vorher?.length}
        onCancel={() => setProbe(null)}
        onConfirm={async () => {
          const bericht = await personLoeschen(art, id, false);
          setProbe(null);
          toast.success(bericht.ganz ? `${bericht.person} gelöscht` : 'Gelöscht, was gehen darf');
          onGeloescht?.(bericht.ganz);
        }}
      >
        {probe && (
          <div className="space-y-3 text-fliess">
            {probe.ganz ? (
              <p>Keine Belege — der Kunde und seine Wartungen werden ganz gelöscht.</p>
            ) : (
              <>
                {!!probe.vorher?.length && (
                  <Hinweiszeile stufe="warn">
                    <p>
                      <b>Zuerst entscheiden.</b> Zu diesen Anträgen ist ein Nachweis hochgeladen. Er wird erst
                      entfernt, wenn unter „Urlaub“ über den Antrag entschieden ist.
                    </p>
                    <ul className="list-disc pl-5">
                      {probe.vorher.map((v) => (
                        <li key={`${v.von}-${v.bis}`}>
                          {v.was}: {v.von === v.bis ? datumAT(v.von) : `${datumAT(v.von)} – ${datumAT(v.bis)}`}
                        </li>
                      ))}
                    </ul>
                  </Hinweiszeile>
                )}
                <div>
                  <p className="font-semibold">Wird gelöscht</p>
                  {sofort.length === 0 ? (
                    <p className="text-ink-muted">Nichts — es gibt nichts, was sofort gehen darf.</p>
                  ) : (
                    <ul className="list-disc pl-5">
                      {sofort.map(([name, n]) => (
                        <li key={name}>
                          {name}: {n}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {probe.aufbewahren.length > 0 && (
                  <div>
                    {/*
                      NICHT ALLES BLEIBT NACH § 132 BAO: gemeldete Nachrichten
                      bleiben, bis die Geschäftsführung die Meldung erledigt
                      (Art. 17 Abs. 3 lit. e DSGVO), ohne festes Ende. Deshalb
                      steht der Grund je Eintrag, und „bis“ nur, wo es eines gibt.
                    */}
                    <p className="font-semibold">Bleibt gesperrt</p>
                    <ul className="list-disc pl-5">
                      {probe.aufbewahren.map((a) => (
                        <li key={a.was}>
                          {a.was}: {a.anzahl}{a.bis ? `, bis ${datumAT(a.bis)}` : ''}
                          {a.grund && <span className="block text-ink-muted">{a.grund}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-ink-muted">{probe.hinweis}</p>
              </>
            )}
          </div>
        )}
      </ConfirmDialog>
    </Card>
  );
}
