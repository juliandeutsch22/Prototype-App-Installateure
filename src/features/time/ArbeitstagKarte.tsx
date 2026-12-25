import { useEffect, useMemo, useRef, useState } from 'react';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import BottomSheet from '@/components/BottomSheet';
import BaustellenSelect from '@/components/BaustellenSelect';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import InfoHint from '@/components/InfoHint';
import { InputField } from '@/components/Field';
import { baustellenTitel } from '@/lib/baustellenTitel';
import { dauerText, timerBaustelle, timerDauer, timerOrtszeit } from '@/lib/zeitsitzung';
import { useBaustelleVorbelegung } from '@/features/projects/useBaustelleVorbelegung';
import { zuletztMerken } from '@/lib/baustelleVorbelegen';
import { useBaustellenAuswahl } from '@/features/nachrichten/useBaustellenAuswahl';
import { useZeitsitzung } from './zeitsitzungStand';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import { useZustandswechsel } from '@/lib/useZustandswechsel';

/**
 * DIE KARTE „ARBEITSTAG“ (M06a, schlanke Fassung vom 08.11.2026) — auf der
 * Startseite und oben in der Zeiterfassung, dieselbe Sitzung.
 *
 * Drei eigene Zustände (V10, 13.11.2026): bereit ein helles Blatt, läuft
 * eine dunkle ruhige Fläche, Pause ein warmer heller Ton (`lot-timer.css`).
 * Darauf steht nur, was man im Laufen braucht:
 *   - vor Beginn: der runde Start-Knopf und die Baustelle (freiwillig);
 *   - läuft: seit wann, die Arbeitszeit bisher als Uhr, die Baustelle (ein
 *     Tipp wechselt sie), Pause und Feierabend;
 *   - Pause: seit wann und wie lange, die Arbeit bisher, Weiter und
 *     Feierabend.
 * Gebucht wird hier nichts: nach „Stoppen und prüfen“ bestätigt man je
 * Baustelle eine Zeit im gewohnten Formular (Zeiterfassung, „Arbeitstag
 * prüfen“, E73).
 */
export default function ArbeitstagKarte({ vorschlag, aufStart = false, handZeit }: {
  /** Die Baustelle laut heutigem Einsatz — vorgewählt, solange nichts läuft. */
  vorschlag?: string;
  /** Womit „Zeit von Hand eintragen“ die Zeiterfassung öffnet (Baustelle des Einsatzes). */
  handZeit?: { projectNumber?: string; asHelper?: boolean };
  /** Auf der Startseite: offene Abschnitte als Verweis in die Zeiterfassung. */
  aufStart?: boolean;
}) {
  const { user } = useAuth();
  const z = useZeitsitzung();
  const navigate = useNavigate();
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [wahl, setWahl] = useState(false);
  const [entwurf, setEntwurf] = useState('');
  const [verwerfen, setVerwerfen] = useState(false);
  const [grund, setGrund] = useState('');
  /*
    OHNE EINSATZ DIE ZULETZT BENUTZTE BAUSTELLE (B3, E83) — nach der einen
    Regel, nur solange nichts läuft und der Aufrufer nichts vorgibt. Sie steht
    sichtbar auf dem Knopf darunter und ist dort mit einem Tipp geändert.
  */
  const regel = useBaustelleVorbelegung({ aktiv: !!user && !vorschlag && z.an && !z.laeuft });
  const baustellen = useBaustellenAuswahl(!!user && (z.an || !!z.laeuft), user?.companyId ?? '', user?.uid ?? '', user?.role ?? 'Mitarbeiter', '');
  /*
    DIE LAUFENDE BAUSTELLE MIT NAMEN, auch wenn sie nicht in der eigenen
    Auswahl steht (D7, E90) — etwa, wenn der Monteur nicht im Team der
    Baustelle steht, aber für sie eingeteilt ist. Die Leiste holt sie
    genauso; ohne Netz bleibt die Nummer.
  */
  const [nachgeholt, setNachgeholt] = useState<{ nr: string; text: string } | null>(null);
  const laufendNr = z.laeuft ? timerBaustelle(z.laeuft) : '';
  const inListe = !!baustellen.liste?.some((p) => p.projectNumber === laufendNr);
  useEffect(() => {
    if (!user || !laufendNr || (baustellen.liste === null && !baustellen.fehler) || inListe || nachgeholt?.nr === laufendNr) return;
    let weg = false;
    listProjectsByNumbers(user.companyId, [laufendNr])
      .then(([p]) => { if (!weg && p) setNachgeholt({ nr: laufendNr, text: baustellenTitel(p) || laufendNr }); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [user, laufendNr, baustellen.liste, baustellen.fehler, inListe, nachgeholt?.nr]);
  const namen = useMemo(() => {
    const m = new Map((baustellen.liste ?? []).map((p) => [p.projectNumber, baustellenTitel(p) || p.projectNumber]));
    if (nachgeholt && !m.has(nachgeholt.nr)) m.set(nachgeholt.nr, nachgeholt.text);
    return m;
  }, [baustellen.liste, nachgeholt]);

  // Fläche, Uhr und Knöpfe wechseln gemeinsam (B7) — der Zustand selbst gilt sofort.
  const karte = useRef<HTMLElement>(null);
  useZustandswechsel(karte, z.laeuft ? (z.laeuft.stand === 'pause' ? 'pause' : 'laeuft') : 'bereit', '.arbeitstag-knoepfe .rund-knopf, .rund-knopf-start');

  if (!user) return null;
  const offen = z.offen.length;
  if (!z.an && !z.laeuft && !(aufStart && offen > 0)) return null;

  const s = z.laeuft;
  const pause = s?.stand === 'pause';
  const dauer = s ? timerDauer(s, z.jetzt) : null;
  // Vor Beginn: was jemand gewählt hat, sonst der heutige Einsatz laut Plan, sonst die zuletzt benutzte (E83).
  const startBaustelle = gewaehlt ?? vorschlag ?? regel?.nr ?? '';
  const laufendeBaustelle = s ? timerBaustelle(s) : '';
  const name = (nr: string) => namen.get(nr) ?? nr;
  const pruefen = aufStart && offen > 0 && (
    <Link to="/time" className={s || z.an ? 'arbeitstag-pruefen' : 'arbeitstag-pruefen arbeitstag-pruefen-allein'}>
      {offen === 1 ? 'Ein Arbeitstag wartet auf die Prüfung' : `${offen} Arbeitstage warten auf die Prüfung`}
      <Icon name="weiter" size={16} aria-hidden="true" />
    </Link>
  );

  /*
    FEIERABEND FÜHRT INS FORMULAR (E73): „Stoppen und prüfen“ geht in die
    Zeiterfassung, und dort öffnet sich die erste offene Zeit gleich
    vorbelegt (`ZeitsitzungPanel`). Vorher blieb man auf der Startseite
    stehen und musste den Arbeitstag erst suchen.
  */
  async function feierabend() {
    if (!s) return;
    if (await z.befehl('stop', s, laufendeBaustelle)) navigate('/time', { state: { pruefen: s.id } });
  }

  async function wechseln() {
    if (!s) { setGewaehlt(entwurf); setWahl(false); return; }
    if (await z.befehl('wechsel', s, entwurf)) setWahl(false);
  }

  return (
    /*
      `aria-busy`, SOLANGE EIN SCHRITT UNTERWEGS IST (14.11.2026). Ein zweiter
      Tipp in dieser Zeit geht bewusst nicht hinaus (C4, E90) — er bliebe
      aber ohne jedes Zeichen. So sagt die Karte Vorlesehilfen und Prüfungen,
      dass sie gerade bestätigt wird; die Knöpfe bleiben dabei bedienbar.
    */
    <section ref={karte} className="arbeitstag" aria-labelledby="arbeitstag-titel" aria-busy={z.unterwegs || undefined} data-stand={s ? (pause ? 'pause' : 'laeuft') : 'bereit'}>
      <h2 id="arbeitstag-titel" className="sr-only">Arbeitstag</h2>
      <div className="arbeitstag-hilfe">
        <InfoHint about="Arbeitstag">
          Der Timer sammelt Anwesenheit, Pausen und Baustellenwechsel. Nach „Stoppen und prüfen“ bestätigst du je
          Baustelle eine Zeit im gewohnten Formular, die Pausen schon eingerechnet — dadurch gelten alle bisherigen
          Prüfungen, Pflichtfelder und Zuschläge. Ein vergessener Timer wird nie automatisch gebucht. Ohne Empfang warten Schritte im Ausgangsfach;
          ein anderer Gerätestand wird als Konflikt gemeldet.
        </InfoHint>
      </div>

      {z.fehler && (
        <p role="alert" className="arbeitstag-fehler">
          <Icon name="warnung" size={16} aria-hidden="true" />
          <span>{z.fehler} <button type="button" className="link" onClick={() => void z.laden()}>Erneut laden</button></span>
        </p>
      )}

      {s && dauer && (
        /*
          KOMPAKT AM HANDY (D7, E90): Uhr und Knöpfe in einer Zeile, darunter
          die Baustelle; der Papierkorb oben rechts in der Kopfzeile — eine
          ganze Zeile über Pause und Stopp, damit der Daumen ihn beim
          Feierabend nicht trifft (der Grund aus E74 bleibt). Ab dem Tablet
          eine breite Zeile: Uhr, Baustelle, beschriftete Knöpfe; der
          Papierkorb bleibt oben rechts (V10). Dieselben Teile, nur anders im
          Raster (`lot-timer.css`).
        */
        <div className="arbeitstag-lauf">
          <p className="arbeitstag-stand">
            <span className="arbeitstag-punkt" aria-hidden="true" />
            {pause && dauer.pauseSeit
              ? `Pause seit ${timerOrtszeit(dauer.pauseSeit).time}`
              : `Läuft seit ${timerOrtszeit(dauer.beginn).time}`}
          </p>
          <div className="arbeitstag-fuss">
            <LoeschenKnopf label="Arbeitstag verwerfen …" disabled={z.speichert} onClick={() => setVerwerfen(true)} />
          </div>
          <p className="arbeitstag-uhr" role="timer" aria-label={pause ? `Pause ${dauerText(dauer.pauseMs, false)} Stunden` : `Arbeitszeit ${dauerText(dauer.arbeitMs, false)} Stunden`}>
            <UhrText ms={pause ? dauer.pauseMs : dauer.arbeitMs} />
          </p>
          {/*
            KREIS UND WORT (V10, 13.11.2026): in der großen Karte steht unter
            jedem Kreis ein kurzes Wort, beides ist ein Knopf; am Handy trägt
            die kompakte Karte nur die Symbole (`lot-timer.css`). Der Name für
            die Vorlesehilfe bleibt der ausführliche.
          */}
          <div className="arbeitstag-knoepfe">
            {pause ? (
              <>
                <button type="button" className="rund-aktion" aria-label="Weiterarbeiten" title="Weiterarbeiten" disabled={z.speichert} onClick={() => void z.befehl('weiter', s, laufendeBaustelle)}>
                  <span className="rund-knopf rund-knopf-voll"><Icon name="play" size={24} aria-hidden="true" /></span>
                  <span className="rund-aktion-text" aria-hidden="true">Weiter</span>
                </button>
                <button type="button" className="rund-aktion" aria-label="Stoppen und prüfen" title="Feierabend: stoppen und prüfen" disabled={z.speichert} onClick={() => void feierabend()}>
                  <span className="rund-knopf"><Icon name="stopp" size={22} aria-hidden="true" /></span>
                  <span className="rund-aktion-text" aria-hidden="true">Stopp</span>
                </button>
              </>
            ) : (
              <>
                <button type="button" className="rund-aktion" aria-label="Pause beginnen" title="Pause beginnen" disabled={z.speichert} onClick={() => void z.befehl('pause', s, laufendeBaustelle)}>
                  <span className="rund-knopf"><Icon name="pause" size={22} aria-hidden="true" /></span>
                  <span className="rund-aktion-text" aria-hidden="true">Pause</span>
                </button>
                <button type="button" className="rund-aktion" aria-label="Stoppen und prüfen" title="Feierabend: stoppen und prüfen" disabled={z.speichert} onClick={() => void feierabend()}>
                  <span className="rund-knopf rund-knopf-voll"><Icon name="stopp" size={22} aria-hidden="true" /></span>
                  <span className="rund-aktion-text" aria-hidden="true">Stopp</span>
                </button>
              </>
            )}
          </div>
          {z.ueberfaellig && (
            <p role="status" className="arbeitstag-erinnerung">
              Der Timer läuft schon länger. Bitte prüfen: beenden und Zeiten berichtigen oder bewusst weiterlaufen lassen.{' '}
              <button type="button" className="link" disabled={z.speichert} onClick={() => void z.befehl('weiterlaufen', s, laufendeBaustelle)}>
                Weiterlaufen lassen
              </button>
            </p>
          )}
          <div className="arbeitstag-unten">
            {pause ? (
              <span className="arbeitstag-neben">Arbeit bisher <span className="tabular-nums">{dauerText(dauer.arbeitMs, false)}</span> h</span>
            ) : (
              <button
                type="button"
                className="arbeitstag-baustelle"
                disabled={!z.an || z.speichert}
                onClick={() => { setEntwurf(laufendeBaustelle); setWahl(true); }}
                aria-label={`Baustelle wechseln — jetzt ${laufendeBaustelle ? name(laufendeBaustelle) : 'ohne Baustelle'}`}
              >
                <Icon name="building" size={16} aria-hidden="true" />
                <span className="arbeitstag-baustelle-name">{laufendeBaustelle ? name(laufendeBaustelle) : 'Ohne Baustelle'}</span>
                {/* Die Nummer dazu, wo der Name sie nicht schon ist: zwei Baustellen eines Kunden unterscheidet nur sie. */}
                {laufendeBaustelle && name(laufendeBaustelle) !== laufendeBaustelle && (
                  <span className="arbeitstag-baustelle-nr nr">{laufendeBaustelle}</span>
                )}
                {z.an && <Icon name="wechsel" size={16} aria-hidden="true" />}
              </button>
            )}
            {/* Was „Stopp“ tut, in der großen Karte als kurzer Satz (Mappe V10); am Handy steht es in der Hilfe. */}
            <span className="arbeitstag-hinweis">Stopp führt zur Prüfung · keine automatische Buchung</span>
          </div>
        </div>
      )}

      {!s && z.an && (
        <div className="arbeitstag-start">
          <button
            type="button"
            className="rund-knopf rund-knopf-voll rund-knopf-start"
            aria-label="Arbeitstag starten"
            disabled={z.speichert || !z.geladen}
            onClick={() => { zuletztMerken(user.companyId, user.uid, startBaustelle); void z.befehl('start', undefined, startBaustelle); }}
          >
            <Icon name="play" size={28} aria-hidden="true" />
          </button>
          <div className="arbeitstag-start-text">
            <span className="arbeitstag-start-titel" aria-hidden="true">Arbeitstag starten</span>
            <button type="button" className="arbeitstag-baustelle" onClick={() => { setEntwurf(startBaustelle); setWahl(true); }}>
              <Icon name="building" size={16} aria-hidden="true" />
              <span className="arbeitstag-baustelle-name">{startBaustelle ? name(startBaustelle) : 'Baustelle wählen'}</span>
              <Icon name="chevron" size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/*
        ZEIT VON HAND, WO DER TIMER DER WEG ZUR ZEIT IST (D7, E90): am Handy
        fällt auf der Startseite „Zeit erfassen“ unten weg — der Timer ist
        der Weg. Wer doch von Hand bucht (Nachtrag, vergessener Start),
        findet es hier. Ab dem Tablet steht „Zeit erfassen“ weiter im
        Seitenkopf; dort braucht es die Zeile nicht.
      */}
      {aufStart && z.an && (
        // `vonHand`: die Zeiterfassung öffnet das Formular gleich — auch ohne Einsatz, also ohne Baustelle.
        <Link to="/time" state={{ ...handZeit, vonHand: true }} className="arbeitstag-pruefen arbeitstag-hand">
          Zeit von Hand eintragen
          <Icon name="weiter" size={16} aria-hidden="true" />
        </Link>
      )}

      {pruefen}

      <BottomSheet open={wahl} onClose={() => setWahl(false)} label={s ? 'Baustelle wechseln' : 'Baustelle wählen'} titel={s ? 'Baustelle wechseln' : 'Baustelle wählen'} auchBreit>
        {wahl && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void wechseln(); }}>
            <BaustellenSelect id="timer-baustelle" companyId={user.companyId} meineUid={user.uid} value={entwurf} onChange={(nr) => setEntwurf(nr)} nummerVorn />
            <p className="text-meta text-ink-muted">
              {s ? 'Ab jetzt zählt die Arbeit für die gewählte Baustelle; der bisherige Abschnitt endet.' : 'Ohne Baustelle zählt die Zeit als Anwesenheit; die Baustelle lässt sich beim Prüfen noch setzen.'}
            </p>
            {z.fehler && <p role="alert" className="text-meta text-danger">{z.fehler}</p>}
            <div className="fuss-aktionen">
              <Button type="button" variant="ghost" onClick={() => setWahl(false)}>Abbrechen</Button>
              <Button type="submit" loading={z.speichert} disabled={!!s && entwurf === laufendeBaustelle}>{s ? 'Baustelle wechseln' : 'Übernehmen'}</Button>
            </div>
          </form>
        )}
      </BottomSheet>

      <BottomSheet open={verwerfen} onClose={() => setVerwerfen(false)} label="Arbeitstag verwerfen" titel="Arbeitstag verwerfen" auchBreit>
        {verwerfen && s && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void z.befehl('verwerfen', s, grund.trim()).then((ok) => { if (ok) { setVerwerfen(false); setGrund(''); } });
            }}
          >
            <p className="text-meta text-ink-muted">Hieraus wird keine Arbeitszeit gebucht. Der Grund bleibt nachvollziehbar erhalten.</p>
            {z.fehler && <p role="alert" className="text-meta text-danger">{z.fehler}</p>}
            <InputField id="arbeitstag-grund" label="Begründung" required pflicht value={grund} onChange={(e) => setGrund(e.target.value)} />
            <div className="fuss-aktionen">
              <Button type="button" variant="ghost" onClick={() => setVerwerfen(false)}>Abbrechen</Button>
              <Button type="submit" variant="danger" disabled={!grund.trim()} loading={z.speichert}>Begründet verwerfen</Button>
            </div>
          </form>
        )}
      </BottomSheet>
    </section>
  );
}

/** Stunden und Minuten groß, die Sekunden klein daneben — wie auf einer Stoppuhr. */
function UhrText({ ms }: { ms: number }) {
  const [hm, sek] = [dauerText(ms, false), dauerText(ms).slice(-2)];
  return <><span aria-hidden="true">{hm}</span><small aria-hidden="true">:{sek}</small></>;
}
