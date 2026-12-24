import { useEffect, useMemo, useState, type FormEvent } from 'react';
import NeuFormular from '@/components/NeuFormular';
import { useAktualisierungsRunde } from '@/lib/aktualisieren';
import type { AppUser, Betriebsurlaub } from '@/types';
import type { WithId } from '@/lib/db/core';
import { listUsers } from '@/lib/db/users';
import {
  betriebsurlaubAnlegen,
  betriebsurlaubLoeschen,
  listBetriebsurlaubeAb,
} from '@/lib/db/abwesenheiten';
import { localDateStr, tageZahl, todayStr } from '@/lib/time';
import Angaben from '@/components/Angaben';
import Fensteraktionen from '@/components/Fensteraktionen';
import Card from '@/components/Card';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import InfoHint from '@/components/InfoHint';
import { Marke } from '@/components/Badge';
import { CheckboxField, InputField, FormGrid } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { WeitereAngaben } from '@/components/LotBausteine';
import { useToast } from '@/components/Toast';
import { zeitraumText } from './abwesenheitText';
import { grundAus } from '@/lib/fehlerGrund';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import Schalter from '@/components/Schalter';

/**
 * Betriebsurlaub — der Betrieb hat zu.
 *
 * Er sperrt die Planung (Wochenplan grau, Warnung in der Einsatzplanung und
 * bei Baustellendaten) und bucht auf Wunsch jedem aktiven Mitarbeiter die
 * Arbeitstage als Urlaub. Löschen nimmt genau das wieder zurück.
 *
 * AUSNAHMEN (seit 24.09.2026, gewünscht vom Betrieb): wer in der Zeit
 * arbeitet — Notdienst, Lager —, wird beim Anlegen ausgenommen. Er bekommt
 * keinen Urlaub gebucht und gilt in der Planung als verfügbar.
 */
export default function BetriebsurlaubReiter({ companyId, meinName, neuOffen = false, onNeuOffen }: {
  companyId: string;
  meinName: string;
  /** Am Handy steht „Betriebsurlaub anlegen“ als Blatt (U2); die Seite öffnet es aus dem Seitenkopf. */
  neuOffen?: boolean;
  onNeuOffen?: (offen: boolean) => void;
}) {
  const toast = useToast();
  const [liste, setListe] = useState<WithId<Betriebsurlaub>[]>([]);
  const [laden, setLaden] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  /** Was beim Anlegen schiefging, steht im Formular: am Handy ist es ein Blatt, und eine Meldung auf der Seite läge dahinter. */
  const [formFehler, setFormFehler] = useState<string | null>(null);
  const [stand, setStand] = useState(0);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — die Runde lädt sie neu.
  const runde = useAktualisierungsRunde();

  const [bezeichnung, setBezeichnung] = useState('Betriebsurlaub');
  const [von, setVon] = useState(todayStr());
  const [bis, setBis] = useState(todayStr());
  const [abbuchen, setAbbuchen] = useState(true);
  const [fragen, setFragen] = useState(false);
  const [loeschen, setLoeschen] = useState<WithId<Betriebsurlaub> | null>(null);
  const [leute, setLeute] = useState<AppUser[]>([]);
  const [ausgenommen, setAusgenommen] = useState<string[]>([]);

  useEffect(() => {
    let weg = false;
    listUsers(companyId)
      .then((l) => {
        if (!weg) {
          setLeute(
            l.filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'de')),
          );
        }
      })
      // Ohne die Liste lässt sich niemand ausnehmen — anlegen geht trotzdem.
      .catch(() => undefined);
    return () => {
      weg = true;
    };
  }, [companyId]);

  const nameVon = (uid: string) => leute.find((u) => u.uid === uid)?.name ?? 'ehemaliger Mitarbeiter';
  const ausgenommenText = ausgenommen.map(nameVon).join(', ');

  // Ein Jahr zurück: ein gelöschter Betriebsurlaub bucht auch rückwirkend
  // aus, und wer im Jänner den Weihnachtsurlaub korrigiert, braucht ihn noch.
  const ab = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    return localDateStr(d);
  }, []);

  useEffect(() => {
    let weg = false;
    setLaden(true);
    listBetriebsurlaubeAb(companyId, ab)
      .then((l) => {
        if (!weg) setListe(l);
      })
      .catch(() => {
        if (!weg) setFehler('Die Betriebsurlaube konnten nicht geladen werden.');
      })
      .finally(() => {
        if (!weg) setLaden(false);
      });
    return () => {
      weg = true;
    };
  }, [companyId, ab, stand, runde]);

  function pruefen(e: FormEvent) {
    e.preventDefault();
    if (bis < von) {
      setFormFehler('Das Ende liegt vor dem Beginn.');
      return;
    }
    setFormFehler(null);
    setFragen(true);
  }

  async function anlegen() {
    setFragen(false);
    try {
      const r = await betriebsurlaubAnlegen({
        von, bis, bezeichnung: bezeichnung.trim() || 'Betriebsurlaub', abbuchen, name: meinName,
        ausgenommen,
      });
      toast.success(
        abbuchen
          ? `Betriebsurlaub angelegt — ${tageZahl(r.tage)} ${r.tage === 1 ? 'Urlaubstag' : 'Urlaubstage'} für ${r.mitarbeiter} Mitarbeiter gebucht${r.uebersprungen ? `, ${r.uebersprungen} übersprungen (dort war schon gebucht)` : ''}`
          : 'Betriebsurlaub angelegt — die Planung ist gesperrt, gebucht wurde nichts',
      );
      setAusgenommen([]);
      setStand((n) => n + 1);
      onNeuOffen?.(false);
    } catch (err) {
      setFormFehler(grundAus(err, 'Der Betriebsurlaub konnte nicht angelegt werden.'));
    }
  }

  async function loeschenBestaetigt(b: WithId<Betriebsurlaub>) {
    setLoeschen(null);
    try {
      const r = await betriebsurlaubLoeschen(b.id);
      toast.success(
        r.tage
          ? `Betriebsurlaub gelöscht — ${tageZahl(r.tage)} ${r.tage === 1 ? 'Urlaubstag' : 'Urlaubstage'} bei ${r.mitarbeiter} Mitarbeitern zurückgenommen`
          : 'Betriebsurlaub gelöscht',
      );
      setStand((n) => n + 1);
    } catch (err) {
      setFehler(grundAus(err, 'Der Betriebsurlaub konnte nicht gelöscht werden.'));
    }
  }

  return (
    <div className="space-y-3 lg:space-y-5">
      {fehler && <ErrorState message={fehler} />}
      {/* Anlegen links, die Betriebsurlaube daneben, wo beide Platz haben (lot-zeit.css). */}
      <div className="zeit-raster">
      {/* U2: am Handy ein Blatt von unten, die Seite zeigt zuerst die Betriebsurlaube. */}
      <NeuFormular
        className="zeit-formularkarte"
        titel="Betriebsurlaub anlegen"
        offen={neuOffen}
        onSchliessen={() => onNeuOffen?.(false)}
        hint={
          <>
            Der Zeitraum steht im Wochenplan als „Betriebsurlaub“, und wer im Zeitraum einen
            Einsatz plant oder eine Baustelle terminiert, bekommt eine Warnung. Ändern heißt:
            löschen und neu anlegen.
          </>
        }
      >
        <form onSubmit={pruefen} className="space-y-4">
          <InputField
            id="bu-bezeichnung"
            label="Bezeichnung"
            value={bezeichnung}
            // Vorbelegt: beim Hineintippen ersetzen statt anhängen (Testbericht 30.09.2026, G2).
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setBezeichnung(e.target.value)}
            pflicht
          />
          <FormGrid>
            <InputField
              id="bu-von"
              label="Von"
              type="date"
              value={von}
              onChange={(e) => {
                setVon(e.target.value);
                if (bis < e.target.value) setBis(e.target.value);
              }}
              pflicht
            />
            <InputField
              id="bu-bis"
              label="Bis (einschließlich)"
              type="date"
              value={bis}
              min={von}
              onChange={(e) => setBis(e.target.value)}
              pflicht
            />
          </FormGrid>
          {/*
            UMBRECHEN UND DEM HAKEN DEN RAUM LASSEN. Ohne `flex-wrap` stand der
            aufgeklappte Text als schmale Spalte neben dem Haken, ein Wort je
            Zeile (Rückmeldung 24.09.2026); ohne `min-w-0 flex-1` rutschte das
            „i" allein unter die Beschriftung.
          */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <Schalter
                id="bu-abbuchen"
                label="Urlaubskonto aller aktiven Mitarbeiter belasten"
                an={abbuchen}
                onChange={(wert) => setAbbuchen(wert)}
              />
            </div>
            <InfoHint about="Urlaubskonto belasten">
              Mit Häkchen bekommt jeder aktive Mitarbeiter die Arbeitstage des Zeitraums als
              genehmigten Urlaub gebucht — nach seinen eigenen Arbeitstagen, ohne Feiertage. Tage, an
              denen schon etwas gebucht ist (etwa ein Notdienst), bleiben unangetastet und werden
              nicht abgezogen. Gezählt wird ab dem Starttag jedes Mitarbeiters und bis zu seinem
              Austritt; wer später eintritt oder wieder aktiv wird, bekommt den Betriebsurlaub ab
              dann automatisch nachgebucht. Ohne Häkchen wird nichts gebucht: die Tage regelt dann jeder selbst,
              etwa als Zeitausgleich.
            </InfoHint>
          </div>
          {/*
            SELTENES UNTER „WEITERE ANGABEN“ (Regel 9): meistens hat der ganze
            Betrieb zu, und die Liste aller Mitarbeiter wäre dann nur Länge.
            Zugeklappt steht in der Zeile trotzdem, wer ausgenommen ist — sonst
            ginge eine Ausnahme unbemerkt mit in den Betriebsurlaub.
          */}
          <WeitereAngaben
            titel={
              ausgenommen.length > 0
                ? `Mitarbeiter ausnehmen (${ausgenommen.length}) – arbeiten in dieser Zeit: ${ausgenommenText}`
                : 'Mitarbeiter ausnehmen'
            }
          >
            <fieldset id="bu-ausnahmen">
              <legend className="text-meta text-ink-muted">
                Wer hier angehakt ist, arbeitet in dieser Zeit: kein Urlaub gebucht, in der
                Planung verfügbar.
              </legend>
              {leute.length === 0 ? (
                <p className="mt-2 text-meta text-ink-muted">Die Mitarbeiter konnten nicht geladen werden.</p>
              ) : (
                <div className="mt-1 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  {leute.map((u) => (
                    <CheckboxField
                      key={u.uid}
                      id={`bu-aus-${u.uid}`}
                      label={u.name}
                      checked={ausgenommen.includes(u.uid)}
                      onChange={(e) =>
                        setAusgenommen((a) =>
                          e.target.checked ? [...a, u.uid] : a.filter((x) => x !== u.uid),
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </fieldset>
          </WeitereAngaben>
          {formFehler && <ErrorState message={formFehler} />}
          <Fensteraktionen fest about="Betriebsurlaub anlegen" haupt={<Button type="submit">Betriebsurlaub anlegen</Button>} />
        </form>
      </NeuFormular>

      <Card title="Betriebsurlaube" className="zeit-liste">
        {laden ? (
          <SkeletonList rows={2} />
        ) : liste.length === 0 ? (
          <EmptyState>Kein Betriebsurlaub eingetragen.</EmptyState>
        ) : (
          <List>
            {liste.map((b) => (
              <ListRow
                key={b.id}
                title={
                  <span>
                    <span className="block md:inline">{b.bezeichnung}</span>{' '}
                    <span className="text-ink-muted">{zeitraumText(b.von, b.bis)}</span>
                  </span>
                }
                subtitle={
                  (b.angelegtVonName || !!b.ausgenommen?.length) && (
                    <Angaben teile={[
                      b.angelegtVonName && `angelegt von ${b.angelegtVonName}`,
                      !!b.ausgenommen?.length && `arbeiten: ${b.ausgenommen.map(nameVon).join(', ')}`,
                    ]} />
                  )
                }
              >
                <Marke>{b.urlaubAbbuchen ? 'vom Urlaub abgebucht' : 'nur Planungssperre'}</Marke>
                <LoeschenKnopf label={`${b.bezeichnung} ${zeitraumText(b.von, b.bis)} löschen`} onClick={() => setLoeschen(b)} />
              </ListRow>
            ))}
          </List>
        )}
      </Card>
      </div>

      <ConfirmDialog
        open={fragen}
        title="Betriebsurlaub anlegen?"
        confirmLabel="Betriebsurlaub anlegen"
        confirmTone="primary"
        message={`${bezeichnung.trim() || 'Betriebsurlaub'}, ${zeitraumText(von, bis)}. ${
          abbuchen
            ? ausgenommen.length
              ? 'Allen aktiven Mitarbeitern außer den Ausgenommenen werden die Arbeitstage als Urlaub gebucht.'
              : 'Allen aktiven Mitarbeitern werden die Arbeitstage als Urlaub gebucht.'
            : 'Es wird kein Urlaub gebucht — nur die Planung ist gesperrt.'
        }${ausgenommen.length ? ` Arbeiten in dieser Zeit: ${ausgenommenText}.` : ''}`}
        onCancel={() => setFragen(false)}
        onConfirm={anlegen}
      />
      <ConfirmDialog
        open={!!loeschen}
        title="Betriebsurlaub löschen?"
        confirmLabel="Löschen"
        message={
          loeschen
            ? `${loeschen.bezeichnung}, ${zeitraumText(loeschen.von, loeschen.bis)}.${
                loeschen.urlaubAbbuchen
                  ? ' Die Urlaubstage, die er gebucht hat, werden bei allen wieder entfernt. Eigener Urlaub im selben Zeitraum bleibt.'
                  : ''
              }`
            : ''
        }
        onCancel={() => setLoeschen(null)}
        onConfirm={() => (loeschen ? loeschenBestaetigt(loeschen) : undefined)}
      />
    </div>
  );
}
