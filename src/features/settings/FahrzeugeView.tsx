import { useEffect, useMemo, useState } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useAuth } from '@/app/AuthContext';
import { canProcessOrders, isTopLevel } from '@/lib/permissions';
import {
  fahrzeugSpeichern, kennzeichenAusBuchungen, listFahrzeuge, type KennzeichenVorschlag,
} from '@/lib/db/lagerorte';
import { listUsers } from '@/lib/db/users';
import { updateCompany } from '@/lib/db/company';
import type { AppUser, Fahrzeug } from '@/types';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import PageHeader from '@/components/PageHeader';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Speicherleiste from '@/components/Speicherleiste';
import BottomSheet from '@/components/BottomSheet';
import { List, ListRow } from '@/components/ListRow';
import { Zustand } from '@/components/Badge';
import { InputField, SelectField } from '@/components/Field';
import { EmptyState, ErrorState, SkeletonList, TeilFehler } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fahrzeugText } from '@/features/orders/lagerorte';
import Schalter from '@/components/Schalter';
import PersonPicker from '@/components/PersonPicker';

/**
 * FAHRZEUGE (SHK-Ausbau M04a) — unter Einstellungen, weil hier später die
 * Fristen dazukommen (W06: Pickerl, Service, Versicherung) und das
 * Fahrtenbuch (W07) dieselbe Kennung braucht.
 *
 * Jedes Fahrzeug hat ein Fahrzeuglager; es entsteht mit ihm und wird mit ihm
 * stillgelegt — nicht, solange darin etwas liegt.
 *
 * KENNZEICHEN AUS BUCHUNGEN sind ein VORSCHLAG. Die Zeiterfassung kennt
 * Fahrzeuge seit jeher nur als Freitext; zugeordnet wird davon nichts, und
 * die Buchungen bleiben, wie sie sind (Altdaten, Exporte). Wer einen
 * Vorschlag übernimmt, legt damit nur das Fahrzeug an.
 */
interface Entwurf {
  id?: string;
  kennzeichen: string;
  bezeichnung: string;
  standardfahrerUid: string;
  /** `undefined`: die Datenbank kennt die Liste noch nicht — dann fehlt auch das Feld. */
  weitereFahrer?: string[];
  aktiv: boolean;
}

const LEER: Entwurf = { kennzeichen: '', bezeichnung: '', standardfahrerUid: '', aktiv: true };

export default function FahrzeugeView() {
  const { user, company, reloadCompany } = useAuth();
  const toast = useToast();
  const [fahrzeuge, setFahrzeuge] = useState<Fahrzeug[] | null>(null);
  const [personen, setPersonen] = useState<AppUser[]>([]);
  const [vorschlaege, setVorschlaege] = useState<KennzeichenVorschlag[] | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [nebenFehler, setNebenFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(() => setVersuch((v) => v + 1));
  const [entwurf, setEntwurf] = useState<Entwurf | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [rueckgabe, setRueckgabe] = useState(false);
  const [zaehlt, setZaehlt] = useState(false);
  const [rechteSpeichert, setRechteSpeichert] = useState(false);
  const firma = user?.companyId;

  const rueckgabeGespeichert = !!company?.lagerRueckgabeFahrer;
  useEffect(() => {
    setRueckgabe(rueckgabeGespeichert);
  }, [rueckgabeGespeichert]);
  const zaehltGespeichert = !!company?.lagerFahrerZaehlt;
  useEffect(() => {
    setZaehlt(zaehltGespeichert);
  }, [zaehltGespeichert]);

  useEffect(() => {
    if (!firma) return;
    let weg = false;
    setLadeFehler(null);
    Promise.resolve()
      .then(() => listFahrzeuge(firma))
      .then((f) => { if (!weg) setFahrzeuge(f); })
      .catch((e) => { if (!weg) setLadeFehler(grundAus(e, 'Die Fahrzeuge konnten nicht geladen werden.')); });
    // Personen und Vorschläge sind Beiwerk: ohne sie steht die Liste trotzdem.
    Promise.resolve()
      .then(() => listUsers(firma))
      .then((p) => { if (!weg) setPersonen(p); })
      .catch(() => { if (!weg) setNebenFehler('Die Belegschaft'); });
    Promise.resolve()
      .then(() => kennzeichenAusBuchungen())
      .then((v) => { if (!weg) setVorschlaege(v); })
      .catch(() => { if (!weg) setNebenFehler('Die Kennzeichen aus Buchungen'); });
    return () => { weg = true; };
  }, [firma, versuch]);

  const namen = useMemo(() => new Map(personen.map((p) => [p.uid, p.name])), [personen]);
  const fahrerWahl = useMemo(
    () => personen.filter((p) => p.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [personen],
  );

  if (!user) return null;
  const darf = canProcessOrders(user.role);
  const spitze = isTopLevel(user.role);

  /** Ein neues Fahrzeug beginnt ohne weitere Fahrer — kennt die Datenbank sie noch nicht, fehlt das Feld. */
  const neuer = (): Entwurf => ({ ...LEER, weitereFahrer: fahrzeuge?.some((f) => !f.weitereFahrer) ? undefined : [] });

  async function speichern() {
    if (!entwurf) return;
    setFehler(null);
    if (!entwurf.kennzeichen.trim()) {
      setFehler('Bitte das Kennzeichen eintragen.');
      return;
    }
    setSpeichert(true);
    try {
      await fahrzeugSpeichern({
        id: entwurf.id,
        kennzeichen: entwurf.kennzeichen.trim(),
        bezeichnung: entwurf.bezeichnung.trim() || null,
        standardfahrerUid: entwurf.standardfahrerUid || null,
        // Wer Standardfahrer ist, steht nicht noch einmal als weiterer Fahrer.
        ...(entwurf.weitereFahrer ? { weitereFahrer: entwurf.weitereFahrer.filter((uid) => uid !== entwurf.standardfahrerUid) } : {}),
        aktiv: entwurf.aktiv,
      });
      toast.success(entwurf.id ? `${entwurf.kennzeichen.trim().toUpperCase()} gespeichert` : `${entwurf.kennzeichen.trim().toUpperCase()} angelegt`);
      setEntwurf(null);
      setVersuch((v) => v + 1);
    } catch (err) {
      setFehler(grundAus(err, 'Das Fahrzeug konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  /** Nur, was geändert ist: wer das eine umstellt, schreibt das andere nicht mit. */
  async function rechteSpeichern() {
    if (!user) return;
    setRechteSpeichert(true);
    try {
      await updateCompany(user.companyId, {
        ...(rueckgabe !== rueckgabeGespeichert ? { lagerRueckgabeFahrer: rueckgabe } : {}),
        ...(zaehlt !== zaehltGespeichert ? { lagerFahrerZaehlt: zaehlt } : {}),
      });
      await reloadCompany();
      toast.success(
        zaehlt !== zaehltGespeichert && rueckgabe !== rueckgabeGespeichert ? 'Rechte der Fahrer gespeichert'
          : zaehlt !== zaehltGespeichert ? (zaehlt ? 'Fahrer zählen ihr Fahrzeug ab jetzt vor' : 'Fahrzeuge zählt wieder das Lager')
            : rueckgabe ? 'Fahrer lagern ab jetzt selbst zurück' : 'Zurücklagern bucht wieder das Lager',
      );
    } catch (err) {
      toast.error(grundAus(err, 'Die Einstellung konnte nicht gespeichert werden.'));
    } finally {
      setRechteSpeichert(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        ort="Einstellungen"
        title="Fahrzeuge"
        subtitle="Kennzeichen, Standardfahrer und je Fahrzeug ein Fahrzeuglager"
        action={darf ? <Button onClick={() => { setFehler(null); setEntwurf(neuer()); }}>Fahrzeug anlegen</Button> : undefined}
        hilfe={
          <>
            Jedes Fahrzeug hat ein eigenes Fahrzeuglager. Was dort liegt, steht im Lager unter dem
            Fahrzeug; dorthin kommt es durch Umlagern oder eine Zählung am Ort. Der Standardfahrer sieht
            sein Fahrzeug unter „Material anfordern“ als „Mein Fahrzeug“, und beim Abhaken der Rüstliste
            wird es vorgeschlagen. Weitere Fahrer dürfen am Bestand des Fahrzeugs dasselbe. Ohne
            Standardfahrer hakt daraus jeder ab, der eingeteilt ist. Ein Fahrzeug, in dem noch Material liegt, lässt sich nicht stilllegen.
            Das Kennzeichen an der Zeitbuchung bleibt ein freies Feld; die Zeiterfassung schlägt die
            Fahrzeuge nur vor. Steht in einer Buchung ein Kennzeichen, das noch zu keinem Fahrzeug gehört,
            erscheint es hier unter „Kennzeichen aus Buchungen“.
          </>
        }
      />

      {nebenFehler && <TeilFehler was={nebenFehler} />}

      <Card title="Fahrzeuge" buendig>
        {ladeFehler ? (
          <div className="px-4 pb-4"><ErrorState message={ladeFehler} /></div>
        ) : fahrzeuge === null ? (
          <div className="px-4 pb-4"><SkeletonList rows={3} /></div>
        ) : fahrzeuge.length === 0 ? (
          <EmptyState>Noch kein Fahrzeug angelegt.</EmptyState>
        ) : (
          <List>
            {fahrzeuge.map((f) => (
              <ListRow
                key={f.id}
                title={fahrzeugText(f)}
                subtitle={
                  <>
                    {f.standardfahrerUid ? `Standardfahrer: ${namen.get(f.standardfahrerUid) ?? '—'}` : 'ohne Standardfahrer'}
                    {!!f.weitereFahrer?.length && (
                      <span className="block">Weitere Fahrer: {f.weitereFahrer.map((uid) => namen.get(uid) ?? '—').sort((a, b) => a.localeCompare(b, 'de')).join(', ')}</span>
                    )}
                  </>
                }
                zustand={f.aktiv ? undefined : <Zustand stand="erledigt">stillgelegt</Zustand>}
                onOeffnen={darf ? () => {
                  setFehler(null);
                  setEntwurf({
                    id: f.id,
                    kennzeichen: f.kennzeichen,
                    bezeichnung: f.bezeichnung ?? '',
                    standardfahrerUid: f.standardfahrerUid ?? '',
                    weitereFahrer: f.weitereFahrer,
                    aktiv: f.aktiv,
                  });
                } : undefined}
                pfeil={darf}
              />
            ))}
          </List>
        )}
      </Card>

      {/* Nur mit Inhalt (D3-T21): ein Blatt, das „keines“ sagt, ist keine Auskunft. Scheitert das Laden, sagt es der Hinweis oben. */}
      {vorschlaege !== null && vorschlaege.length > 0 && (
        <Card
          title="Kennzeichen aus Buchungen"
          hint="Kennzeichen, die in Zeitbuchungen eingetragen sind und noch zu keinem Fahrzeug gehören — häufigste zuerst. Das ist nur ein Vorschlag: übernommen wird nichts von selbst, und die Buchungen bleiben, wie sie sind."
          buendig
        >
          <List>
            {vorschlaege.map((v) => (
              <ListRow
                key={v.kennzeichen}
                title={v.kennzeichen}
                subtitle={`${v.buchungen === 1 ? '1 Buchung' : `${v.buchungen} Buchungen`} · zuletzt ${datumAT(v.zuletzt)}`}
              >
                {darf && (
                  <Button
                    variant="secondary"
                    onClick={() => { setFehler(null); setEntwurf({ ...neuer(), kennzeichen: v.kennzeichen }); }}
                  >
                    Als Fahrzeug anlegen
                  </Button>
                )}
              </ListRow>
            ))}
          </List>
        </Card>
      )}

      <Card
        title="Was der Fahrer selbst darf"
        hint="Das Lager bucht die Verwaltung oder die Leitung. Ist das Zurücklagern eingeschaltet, lagert, wer das Fahrzeug fährt, Material daraus selbst ins Hauptlager zurück — unter „Mein Fahrzeug“. In andere Fahrzeuge oder Lager umlagern kann er nicht. Ist das Vorzählen eingeschaltet, zählt er dort sein Fahrzeug und gibt die Zählung ab; geprüft und gebucht wird sie im Lager. Festlegen darf es die Geschäftsführung."
      >
        <div className="formular flex flex-col gap-4">
          <Schalter
            id="lagerRueckgabeFahrer"
            label="Der Fahrer lagert aus seinem Fahrzeug selbst ins Hauptlager zurück"
            an={rueckgabe}
            gespeichert={spitze ? rueckgabeGespeichert : undefined}
            gesperrt={!spitze}
            onChange={(wert) => setRueckgabe(wert)}
          />
          <Schalter
            id="lagerFahrerZaehlt"
            label="Der Fahrer zählt sein Fahrzeug vor"
            beschreibung="Gebucht wird im Lager"
            an={zaehlt}
            gesperrt={!spitze}
            onChange={(wert) => setZaehlt(wert)}
          />
          {spitze && (
            <Speicherleiste
              geaendert={rueckgabe !== rueckgabeGespeichert || zaehlt !== zaehltGespeichert}
              speichert={rechteSpeichert}
              onVerwerfen={() => { setRueckgabe(rueckgabeGespeichert); setZaehlt(zaehltGespeichert); }}
              onSpeichern={() => void rechteSpeichern()}
            />
          )}
        </div>
      </Card>

      <BottomSheet
        open={!!entwurf}
        onClose={() => setEntwurf(null)}
        label="Fahrzeug"
        auchBreit
        titel={entwurf?.id ? 'Fahrzeug ändern' : 'Fahrzeug anlegen'}
      >
        {entwurf && (
          <div className="formular space-y-4">
            <InputField
              id="fahrzeug-kennzeichen"
              label="Kennzeichen"
              pflicht
              autoComplete="off"
              placeholder="z. B. W-12345A"
              value={entwurf.kennzeichen}
              onChange={(e) => setEntwurf({ ...entwurf, kennzeichen: e.target.value.toUpperCase() })}
            />
            <InputField
              id="fahrzeug-bezeichnung"
              label="Bezeichnung"
              placeholder="z. B. Sprinter Kundendienst"
              value={entwurf.bezeichnung}
              onChange={(e) => setEntwurf({ ...entwurf, bezeichnung: e.target.value })}
            />
            <SelectField
              id="fahrzeug-fahrer"
              label="Standardfahrer (freiwillig)"
              value={entwurf.standardfahrerUid}
              onChange={(e) => setEntwurf({ ...entwurf, standardfahrerUid: e.target.value })}
            >
              <option value="">kein Standardfahrer</option>
              {fahrerWahl.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}
            </SelectField>
            {entwurf.weitereFahrer && (
              <PersonPicker
                legend="Weitere Fahrer (freiwillig)"
                idPrefix="fahrzeug-weitere"
                // Wer schon eingetragen ist, bleibt zu sehen — auch mit stillgelegtem Konto, sonst ließe er sich nicht entfernen.
                people={personen
                  .filter((p) => p.uid !== entwurf.standardfahrerUid && (p.active !== false || entwurf.weitereFahrer!.includes(p.uid)))
                  .sort((a, b) => a.name.localeCompare(b.name, 'de'))}
                selected={entwurf.weitereFahrer.filter((uid) => uid !== entwurf.standardfahrerUid)}
                onChange={(weitereFahrer) => setEntwurf({ ...entwurf, weitereFahrer })}
                emptyHint="Keine weiteren aktiven Konten."
              />
            )}
            {entwurf.id && (
              <Schalter
                id="fahrzeug-aktiv"
                label="In Betrieb"
                an={entwurf.aktiv}
                onChange={(wert) => setEntwurf({ ...entwurf, aktiv: wert })}
              />
            )}
            {fehler && <ErrorState message={fehler} />}
            <div className="fuss-aktionen">
              <Button variant="ghost" onClick={() => setEntwurf(null)}>Abbrechen</Button>
              <Button loading={speichert} onClick={() => void speichern()}>Speichern</Button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
