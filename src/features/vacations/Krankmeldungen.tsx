import { useContext, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAktualisierungsRunde } from '@/lib/aktualisieren';
import type { AppUser, Krankmeldung } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { KrankmeldungErgebnis } from '@/lib/db/abwesenheiten';
import {
  getKrankmeldung,
  krankmeldungLoeschen,
  krankmeldungSpeichern,
  listKrankmeldungenAb,
} from '@/lib/db/abwesenheiten';
import { listUsers } from '@/lib/db/users';
import { localDateStr, todayStr } from '@/lib/time';
import Angaben from '@/components/Angaben';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import EingeteiltHinweis from '@/features/assignments/EingeteiltHinweis';
import { Marke } from '@/components/Badge';
import { InputField, SelectField, FormGrid } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { useToast } from '@/components/Toast';
import { eigenesEnde, ergebnisText, fmtTag, zeitraumText } from './abwesenheitText';
import { AntragZeitraum } from './AntragZeile';
import { ImFensterContext } from '@/components/imFenster';
import { grundAus } from '@/lib/fehlerGrund';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';

/**
 * Krankmeldungen — die eigene Liste und die des Büros.
 *
 * „Ende ändern" ist der häufigste Handgriff: krank gemeldet wird, bevor man
 * weiss, wie lange es dauert. Die Datenbank rechnet die Tage im Zeitkonto
 * dabei nach — was wegfällt, geht heraus; was dazukommt und frei ist,
 * kommt hinein.
 */

/**
 * KRANK IM URLAUB (§ 5 UrlG, 09.11.2026). Dauert eine Erkrankung im Urlaub
 * länger als drei Kalendertage, zählen ihre Werktage nicht als Urlaub — wenn
 * sie gemeldet und ärztlich bestätigt ist. Das weiß das Büro; deshalb fragt
 * die App nach dem Speichern, statt selbst umzuwandeln. Die Datenbank sagt,
 * ob es solche Tage gibt und ob der Angemeldete umwandeln darf.
 */
interface UrlaubAngebot {
  meldung: { id: string; von: string; bis: string; notiz: string };
  name: string | null;
  anzahl: number;
  kalendertage: number;
}

function urlaubAngebot(
  r: KrankmeldungErgebnis,
  meldung: { von: string; bis: string; notiz: string },
  name: string | null,
): UrlaubAngebot | null {
  if (!r.darfAnrechnen || !r.urlaubImZeitraum) return null;
  return { meldung: { id: r.id, ...meldung }, name, anzahl: r.urlaubImZeitraum, kalendertage: r.kalendertage ?? 0 };
}

function UrlaubAnrechnenDialog({
  angebot,
  meinName,
  onFertig,
}: {
  angebot: UrlaubAngebot | null;
  meinName: string;
  onFertig: (umgewandelt: boolean) => void;
}) {
  const toast = useToast();
  async function umwandeln() {
    if (!angebot) return;
    const r = await krankmeldungSpeichern({ ...angebot.meldung, melderName: meinName, urlaubAnrechnen: true });
    const n = r.urlaubAngerechnet ?? 0;
    toast.success(`${n} ${n === 1 ? 'Urlaubstag' : 'Urlaubstage'} als Krankenstand gebucht — der Urlaub zählt ${n === 1 ? 'ihn' : 'sie'} nicht mehr`);
    onFertig(true);
  }
  return (
    <ConfirmDialog
      open={!!angebot}
      title="Urlaubstage als Krankenstand?"
      confirmLabel="Als Krankenstand buchen"
      confirmTone="primary"
      message={
        angebot
          ? `${angebot.name ? `${angebot.name}: ` : ''}Im Krankenstand (${angebot.kalendertage} Kalendertage) ${angebot.anzahl === 1 ? 'liegt 1 genehmigter Urlaubstag' : `liegen ${angebot.anzahl} genehmigte Urlaubstage`}. Dauert eine Erkrankung im Urlaub länger als drei Kalendertage, zählen diese Tage nicht als Urlaub (§ 5 UrlG) — wenn sie gleich gemeldet wurde und ärztlich bestätigt ist. Ohne Bestätigung bleibt der Urlaub, wie er ist; wird die Meldung später kürzer oder gelöscht, kommt der Urlaub zurück.`
          : ''
      }
      onCancel={() => onFertig(false)}
      onConfirm={umwandeln}
    />
  );
}

/** Die Liste — mit „Ende ändern" und „Löschen". */
export function KrankmeldungListe({
  meldungen,
  mitNamen,
  meinName,
  buero,
  onGeaendert,
}: {
  meldungen: WithId<Krankmeldung>[];
  mitNamen: boolean;
  meinName: string;
  /** Schaut das Büro (Buchhaltung, Leitung)? Es darf jede Meldung ändern. */
  buero: boolean;
  onGeaendert: () => void;
}) {
  const toast = useToast();
  /*
    WAS DER MONTEUR AN SEINEN MELDUNGEN DARF (Testbericht 30.09.2026, H8):
    eine vom Büro erfasste nur ansehen; eine selbst erfasste ändern und
    löschen, solange sie nicht begonnen hat, danach nur das Ende ändern. Die
    Datenbank hält dieselbe Grenze (`app.krankmeldung_grenzen`); hier stehen
    nur keine Knöpfe, die sie danach abweisen würde.
  */
  const fremdErfasst = (k: Krankmeldung) => !!k.gemeldetVonName && k.gemeldetVonName !== k.userName;
  const vomBuero = (k: Krankmeldung) => !!k.gemeldetVonUid && k.gemeldetVonUid !== k.userId;
  const [bearbeitet, setBearbeitet] = useState<string | null>(null);
  const [neuesEnde, setNeuesEnde] = useState('');
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  /*
    „ENDE ÄNDERN“ IM SEITENFENSTER (Linie „Lot“, Regel 8; 17 J) — wo die
    Liste frei auf der Seite steht (Urlaub, Krankenstände). Vorher klappte
    ein Feld in der Zeile auf und schob die Zeile auseinander. Steht die
    Liste selbst schon in einem Fenster (Zeiterfassung, Mitarbeiterübersicht),
    bleibt es dort in der Zeile: ein Fenster im Fenster wäre schlechter.
  */
  const imFenster = useContext(ImFensterContext);
  const zuAendern = !imFenster && bearbeitet ? meldungen.find((k) => k.id === bearbeitet) ?? null : null;
  const [endeFehler, setEndeFehler] = useState<string | null>(null);
  const [loeschen, setLoeschen] = useState<WithId<Krankmeldung> | null>(null);
  const [angebot, setAngebot] = useState<UrlaubAngebot | null>(null);
  const heute = todayStr();
  /*
    DIE 14-TAGE-GRENZE AUCH AM ENDE (Z-4): das Büro ändert ohne Grenze; die
    Person selbst nur Tage ab „heute − 14“. Das Feld lässt kein früheres Ende
    zu, und eine Meldung, deren Ende schon davor liegt, bietet „Ende ändern“
    gar nicht erst an — die Datenbank wiese es ab.
  */
  const ende = (k: Krankmeldung) => eigenesEnde(heute, k);
  const fruehestes = (k: Krankmeldung) => (buero ? k.von : ende(k).fruehestesEnde);
  const grenzSatz = buero
    ? null
    : `Selbst ändern geht für Tage ab ${fmtTag(eigenesEnde(heute, { von: heute, bis: heute }).grenze)} — davor ändert das Büro.`;

  async function endeSpeichern(k: WithId<Krankmeldung>) {
    // Im Seitenfenster steht die Meldung dort, sonst über der Liste wie bisher.
    const melden = imFenster ? setFehler : setEndeFehler;
    if (!neuesEnde || neuesEnde < k.von) {
      melden('Das Ende liegt vor dem Beginn.');
      return;
    }
    setLaeuft(k.id);
    melden(null);
    try {
      const e = await krankmeldungSpeichern({
        id: k.id, von: k.von, bis: neuesEnde, notiz: k.notiz ?? '', melderName: meinName,
      });
      toast.success(`Ende geändert — ${ergebnisText(e)}`);
      setBearbeitet(null);
      onGeaendert();
      setAngebot(urlaubAngebot(e, { von: k.von, bis: neuesEnde, notiz: k.notiz ?? '' }, mitNamen ? k.userName ?? null : null));
    } catch (e) {
      melden(grundAus(e, 'Das Ende konnte nicht geändert werden.'));
    } finally {
      setLaeuft(null);
    }
  }

  async function loeschenBestaetigt(k: WithId<Krankmeldung>) {
    setLoeschen(null);
    setLaeuft(k.id);
    setFehler(null);
    try {
      const n = await krankmeldungLoeschen(k.id);
      toast.success(`Krankmeldung gelöscht — ${n} ${n === 1 ? 'Tag' : 'Tage'} aus dem Zeitkonto entfernt`);
      onGeaendert();
    } catch (e) {
      setFehler(grundAus(e, 'Die Krankmeldung konnte nicht gelöscht werden.'));
    } finally {
      setLaeuft(null);
    }
  }

  return (
    <>
      {fehler && <ErrorState message={fehler} />}
      <List>
        {meldungen.map((k) => (
          <ListRow
            key={k.id}
            title={
              <span>
                {/* Am Handy der Name allein in der ersten Zeile, ab dem Tablet mit dem Zeitraum in einer. */}
                {mitNamen && <span className="mr-2 block md:inline">{k.userName}</span>}{' '}
                {mitNamen ? <span>{zeitraumText(k.von, k.bis)}</span> : <AntragZeitraum>{zeitraumText(k.von, k.bis)}</AntragZeitraum>}
              </span>
            }
            subtitle={(k.notiz || fremdErfasst(k)) && (
              <Angaben teile={[k.notiz, fremdErfasst(k) && `erfasst von ${k.gemeldetVonName}`]} />
            )}
          >
            {k.von <= heute && k.bis >= heute && <Marke>Läuft</Marke>}
            {imFenster && bearbeitet === k.id ? (
              <span className="flex flex-wrap items-end gap-2">
                <InputField
                  id={`ende-${k.id}`}
                  label="Krank bis"
                  type="date"
                  value={neuesEnde}
                  min={fruehestes(k)}
                  onChange={(e) => setNeuesEnde(e.target.value)}
                />
                {grenzSatz && <span className="w-full text-meta text-ink-muted">{grenzSatz}</span>}
                <Button loading={laeuft === k.id} onClick={() => void endeSpeichern(k)}>Speichern</Button>
                <Button variant="ghost" onClick={() => setBearbeitet(null)}>Abbrechen</Button>
              </span>
            ) : !buero && vomBuero(k) ? (
              <span className="text-meta text-ink-muted">Vom Büro erfasst — ändert das Büro</span>
            ) : !buero && ende(k).zuAlt ? (
              <span className="text-meta text-ink-muted">Älter als 14 Tage — das Ende ändert das Büro</span>
            ) : (
              <>
                <Button
                  variant="ghost"
                  disabled={laeuft !== null}
                  onClick={() => {
                    setNeuesEnde(k.bis);
                    setFehler(null);
                    setEndeFehler(null);
                    setBearbeitet(k.id);
                  }}
                >
                  Ende ändern
                </Button>
                {(buero || k.von > heute) && (
                  <LoeschenKnopf
                    label={`Krankmeldung ${zeitraumText(k.von, k.bis)} löschen`}
                    laeuft={laeuft === k.id}
                    onClick={() => setLoeschen(k)}
                  />
                )}
              </>
            )}
          </ListRow>
        ))}
      </List>

      {!imFenster && (
        <BottomSheet
          open={!!zuAendern}
          onClose={() => setBearbeitet(null)}
          label="Ende der Krankmeldung ändern"
          auchBreit
          titel="Ende ändern"
        >
          {zuAendern && (
            <div className="space-y-4">
              <p>
                {mitNamen && `${zuAendern.userName}, `}krank seit {fmtTag(zuAendern.von)}, bisher bis {fmtTag(zuAendern.bis)}.
              </p>
              {endeFehler && <ErrorState message={endeFehler} />}
              <InputField
                id={`ende-${zuAendern.id}`}
                label="Krank bis"
                type="date"
                value={neuesEnde}
                min={fruehestes(zuAendern)}
                onChange={(e) => setNeuesEnde(e.target.value)}
              />
              {grenzSatz && <p className="text-meta text-ink-muted">{grenzSatz}</p>}
              <p className="text-meta text-ink-muted">
                Die Krank-Tage im Zeitkonto werden nachgerechnet.
              </p>
              <div className="fuss-aktionen">
                <Button variant="ghost" onClick={() => setBearbeitet(null)}>Abbrechen</Button>
                <Button loading={laeuft === zuAendern.id} onClick={() => void endeSpeichern(zuAendern)}>Speichern</Button>
              </div>
            </div>
          )}
        </BottomSheet>
      )}

      <ConfirmDialog
        open={!!loeschen}
        title="Krankmeldung löschen?"
        confirmLabel="Löschen"
        message={
          loeschen
            ? `${mitNamen ? `${loeschen.userName}, ` : ''}${zeitraumText(loeschen.von, loeschen.bis)} — die Meldung und die Krank-Tage, die sie eingetragen hat, verschwinden aus dem Zeitkonto. Gedacht für eine irrtümliche Meldung; ist jemand früher gesund, bitte „Ende ändern“.`
            : ''
        }
        onCancel={() => setLoeschen(null)}
        onConfirm={() => (loeschen ? loeschenBestaetigt(loeschen) : undefined)}
      />

      <UrlaubAnrechnenDialog
        angebot={angebot}
        meinName={meinName}
        onFertig={(umgewandelt) => {
          setAngebot(null);
          if (umgewandelt) onGeaendert();
        }}
      />
    </>
  );
}

/**
 * Die Krankmeldung zu einem Krank-Tag — aus der Zeiterfassung heraus.
 *
 * KRANK ÄNDERT NUR NOCH DIE KRANKMELDUNG, und die Zeiterfassung ist der Ort,
 * an dem jemand den Tag sieht. Hier stehen deshalb dieselben Handgriffe wie
 * auf der Urlaubsseite („Ende ändern", „Löschen") — auch für einen Betrieb,
 * der das Modul Urlaub abgeschaltet hat und die Seite gar nicht kennt.
 */
export function KrankmeldungKarte({
  companyId,
  id,
  meinName,
  mitNamen,
  buero,
  onGeaendert,
  onSchliessen,
}: {
  companyId: string;
  id: string;
  meinName: string;
  mitNamen: boolean;
  buero: boolean;
  onGeaendert: () => void;
  onSchliessen: () => void;
}) {
  return (
    <Card
      title="Krankmeldung"
      // Das ✕ wie in jedem Fensterkopf (E74): die Karte steht hier an der Stelle eines Fensters.
      action={<IconButton label="Schließen" onClick={onSchliessen}><Icon name="schliessen" size={22} /></IconButton>}
    >
      <KrankmeldungInhalt
        companyId={companyId}
        id={id}
        meinName={meinName}
        mitNamen={mitNamen}
        buero={buero}
        onGeaendert={onGeaendert}
      />
    </Card>
  );
}

/**
 * Dieselbe Krankmeldung im Seitenfenster (Linie „Lot“, Regel 8) — für die
 * Zeiterfassung. Dort schob die Karte sich vorher zwischen Formular und
 * Liste, am Handy weit über dem Krank-Tag, auf den man getippt hatte; das
 * Seitenfenster öffnet sich, wo man ist, und die Liste bleibt dahinter.
 */
export function KrankmeldungFenster({
  companyId,
  id,
  meinName,
  mitNamen,
  buero,
  onGeaendert,
  onSchliessen,
}: {
  companyId: string;
  /** Welche Meldung — `null` heisst: das Fenster ist zu. */
  id: string | null;
  meinName: string;
  mitNamen: boolean;
  buero: boolean;
  onGeaendert: () => void;
  onSchliessen: () => void;
}) {
  return (
    <BottomSheet open={!!id} onClose={onSchliessen} label="Krankmeldung" auchBreit titel="Krankmeldung">
      {id && (
        <KrankmeldungInhalt
          key={id}
          companyId={companyId}
          id={id}
          meinName={meinName}
          mitNamen={mitNamen}
          buero={buero}
          onGeaendert={onGeaendert}
        />
      )}
    </BottomSheet>
  );
}

/** Lädt die eine Meldung und zeigt sie mit ihren Handgriffen. */
function KrankmeldungInhalt({
  companyId,
  id,
  meinName,
  mitNamen,
  buero,
  onGeaendert,
}: {
  companyId: string;
  id: string;
  meinName: string;
  mitNamen: boolean;
  buero: boolean;
  onGeaendert: () => void;
}) {
  const [meldung, setMeldung] = useState<WithId<Krankmeldung> | null | 'laedt' | 'fehler'>('laedt');

  useEffect(() => {
    let weg = false;
    setMeldung('laedt');
    getKrankmeldung(companyId, id)
      .then((k) => {
        if (!weg) setMeldung(k);
      })
      .catch(() => {
        if (!weg) setMeldung('fehler');
      });
    return () => {
      weg = true;
    };
  }, [companyId, id]);

  return meldung === 'laedt' ? (
    <SkeletonList rows={1} />
  ) : meldung === 'fehler' ? (
    <ErrorState message="Die Krankmeldung konnte nicht geladen werden." />
  ) : meldung === null ? (
    <EmptyState>Diese Krankmeldung gibt es nicht mehr.</EmptyState>
  ) : (
    <KrankmeldungListe
      meldungen={[meldung]}
      mitNamen={mitNamen}
      meinName={meinName}
      buero={buero}
      onGeaendert={onGeaendert}
    />
  );
}

/**
 * Der Büro-Reiter: Krankmeldungen erfassen (etwa nach einem Anruf) und die
 * laufenden und jüngeren im Blick.
 */
export function KrankenstaendeReiter({ companyId, meinName, planung, vorwahl }: {
  companyId: string;
  meinName: string;
  /** V1: ob die Einsatzplanung an ist und ob der Sprung in den Plan angeboten wird. */
  planung?: { an: boolean; darfPlanen: boolean };
  /** Aus dem Wochenplan (D4-C1): wer und ab wann — im Formular schon gewählt. */
  vorwahl?: { person?: string; tag?: string } | null;
}) {
  const toast = useToast();
  const [leute, setLeute] = useState<AppUser[]>([]);
  const [meldungen, setMeldungen] = useState<WithId<Krankmeldung>[]>([]);
  const [laden, setLaden] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [stand, setStand] = useState(0);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — die Runde lädt sie neu.
  const runde = useAktualisierungsRunde();

  const [wer, setWer] = useState(vorwahl?.person ?? '');
  const [von, setVon] = useState(vorwahl?.tag ?? todayStr());
  const [bis, setBis] = useState(vorwahl?.tag ?? todayStr());
  const [notiz, setNotiz] = useState('');
  /** Die zuletzt erfasste Krankmeldung — für „an N Tagen eingeteilt“ (V1). */
  const [erfasst, setErfasst] = useState<{ uid: string; name: string; von: string; bis: string } | null>(null);
  const [sendet, setSendet] = useState(false);
  const [angebot, setAngebot] = useState<UrlaubAngebot | null>(null);

  // Die letzten acht Wochen und alles, was noch läuft: das ist, was das Büro
  // für die Lohnverrechnung und die Planung braucht. Ältere stehen im
  // Zeitkonto.
  const ab = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 56);
    return localDateStr(d);
  }, []);

  useEffect(() => {
    listUsers(companyId)
      .then((u) =>
        setLeute(u.filter((x) => x.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'de'))),
      )
      .catch(() => setFehler('Die Belegschaft konnte nicht geladen werden.'));
  }, [companyId]);

  useEffect(() => {
    let weg = false;
    setLaden(true);
    listKrankmeldungenAb(companyId, ab)
      .then((m) => {
        if (!weg) setMeldungen(m);
      })
      .catch(() => {
        if (!weg) setFehler('Die Krankmeldungen konnten nicht geladen werden.');
      })
      .finally(() => {
        if (!weg) setLaden(false);
      });
    return () => {
      weg = true;
    };
  }, [companyId, ab, stand, runde]);

  async function erfassen(e: FormEvent) {
    e.preventDefault();
    if (!wer) {
      setFehler('Bitte einen Mitarbeiter wählen.');
      return;
    }
    if (bis < von) {
      setFehler('Das Ende liegt vor dem Beginn.');
      return;
    }
    setSendet(true);
    setFehler(null);
    try {
      const r = await krankmeldungSpeichern({ userId: wer, von, bis, notiz: notiz.trim(), melderName: meinName });
      toast.success(`Krankmeldung erfasst — ${ergebnisText(r)}`);
      setAngebot(urlaubAngebot(r, { von, bis, notiz: notiz.trim() }, leute.find((u) => u.uid === wer)?.name ?? null));
      setErfasst({ uid: wer, name: leute.find((u) => u.uid === wer)?.name ?? 'Die Person', von, bis });
      setNotiz('');
      setStand((n) => n + 1);
    } catch (err) {
      setFehler(grundAus(err, 'Die Krankmeldung konnte nicht erfasst werden.'));
    } finally {
      setSendet(false);
    }
  }

  return (
    <div className="space-y-3 lg:space-y-5">
      {fehler && <ErrorState message={fehler} />}
      {/* Erfassen links, die Krankenstände daneben, wo beide Platz haben (lot-zeit.css). */}
      <div className="zeit-raster">
      <Card
        className="zeit-formularkarte"
        title="Krankmeldung erfassen"
        hint={
          <>
            Für jemanden, der sich telefonisch krank meldet. Eingetragen wird „Krank“ an den
            Arbeitstagen des Zeitraums; Tage, an denen schon gearbeitet oder Urlaub gebucht ist,
            bleiben, wie sie sind. Liegt genehmigter Urlaub im Krankenstand und dauert er länger als
            drei Kalendertage, fragt die App danach, ob diese Tage als Krankenstand zählen (§ 5 UrlG) —
            auch beim Ändern des Endes. Eine Diagnose gehört nicht in die Anmerkung — Krankenstände sind
            Gesundheitsdaten und nur für die Person selbst und das Büro sichtbar.
          </>
        }
      >
        <form onSubmit={erfassen} className="space-y-4">
          <SelectField id="krank-wer" label="Mitarbeiter" value={wer} onChange={(e) => setWer(e.target.value)} pflicht>
            <option value="">— wählen —</option>
            {leute.map((u) => (
              <option key={u.uid} value={u.uid}>{u.name}</option>
            ))}
          </SelectField>
          <FormGrid>
            <InputField
              id="krank-von"
              label="Krank ab"
              type="date"
              value={von}
              onChange={(e) => {
                setVon(e.target.value);
                if (bis < e.target.value) setBis(e.target.value);
              }}
              pflicht
            />
            <InputField
              id="krank-bis"
              label="Voraussichtlich bis"
              type="date"
              value={bis}
              min={von}
              onChange={(e) => setBis(e.target.value)}
              pflicht
            />
          </FormGrid>
          <InputField
            id="krank-notiz"
            label="Anmerkung (freiwillig, keine Diagnose)"
            value={notiz}
            onChange={(e) => setNotiz(e.target.value)}
          />
          <div className="fuss-aktionen">
            <Button type="submit" loading={sendet}>Krankmeldung erfassen</Button>
          </div>
          {/*
            V1: STEHT DIE PERSON IM PLAN? Gleich nach dem Erfassen, mit dem
            Sprung zum Umplanen — sonst erfuhr es der Planer erst beim
            Öffnen der Woche. Der Grund steht hier nicht: wer den Plan sieht,
            erfährt nur „abwesend“.
          */}
          {erfasst && planung && (
            <EingeteiltHinweis
              companyId={companyId} an={planung.an} darfPlanen={planung.darfPlanen}
              uid={erfasst.uid} von={erfasst.von} bis={erfasst.bis}
              vorne={`${erfasst.name}, ${zeitraumText(erfasst.von, erfasst.bis)}: `}
            />
          )}
        </form>
      </Card>

      <Card title="Krankenstände" className="zeit-liste">
        {laden ? (
          <SkeletonList rows={2} />
        ) : meldungen.length === 0 ? (
          <EmptyState>In den letzten acht Wochen keine Krankmeldung.</EmptyState>
        ) : (
          <KrankmeldungListe
            meldungen={meldungen}
            mitNamen
            buero
            meinName={meinName}
            onGeaendert={() => setStand((n) => n + 1)}
          />
        )}
      </Card>
      </div>
      <UrlaubAnrechnenDialog
        angebot={angebot}
        meinName={meinName}
        onFertig={(umgewandelt) => {
          setAngebot(null);
          if (umgewandelt) setStand((n) => n + 1);
        }}
      />
    </div>
  );
}
