import { useState } from 'react';
import type { AppUser, Company } from '@/types';
import { updateCompany } from '@/lib/db/company';
import { urlaubsjahrUmstellen, type UmstellungsFolge } from '@/lib/db/urlaubsanspruch';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { fuehrtZeitkonto } from '@/lib/permissions';
import { todayStr } from '@/lib/time';
import { istArbeitsjahr } from '@/lib/urlaubsregeln';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField, SelectField } from '@/components/Field';
import Hinweiszeile from '@/components/Hinweiszeile';
import Schalter from '@/components/Schalter';
import Speicherleiste from '@/components/Speicherleiste';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Monate und die Zahl ihrer Tage.
 *
 * DER 29. FEBRUAR STEHT BEWUSST NICHT ZUR WAHL. Es gibt ihn nur jedes vierte
 * Jahr; ein Tag, der in drei von vier Jahren gar nicht eintritt, ist keine
 * Regel, sondern eine Falle. Dieselbe Grenze zieht die Datenbank.
 */
const MONATE = [
  ['01', 'Jänner', 31], ['02', 'Februar', 28], ['03', 'März', 31],
  ['04', 'April', 30], ['05', 'Mai', 31], ['06', 'Juni', 30],
  ['07', 'Juli', 31], ['08', 'August', 31], ['09', 'September', 30],
  ['10', 'Oktober', 31], ['11', 'November', 30], ['12', 'Dezember', 31],
] as const;
const tageIm = (monat: string) => MONATE.find((m) => m[0] === monat)?.[2] ?? 31;

type Grundlage = NonNullable<Company['urlaubsjahrGrundlage']>;
const GRUNDLAGEN: [Grundlage, string][] = [
  ['kollektivvertrag', 'Kollektivvertrag'],
  ['betriebsvereinbarung', 'Betriebsvereinbarung'],
  ['einzelvereinbarung', 'schriftliche Einzelvereinbarung'],
];

interface Entwurf {
  art: 'fest' | 'arbeitsjahr';
  /** 'MM-DD' */
  tag: string;
  grundlage: Grundlage | '';
  vereinbartAm: string;
  erinnern: boolean;
  erinnerungstag: string;
  vorlauf: number;
  aliquot: 'taggenau' | 'zwoelftel';
}

function entwurfAus(c: Company | null | undefined): Entwurf {
  return {
    art: istArbeitsjahr(c) ? 'arbeitsjahr' : 'fest',
    tag: c?.urlaubJahresbeginn || '01-01',
    grundlage: c?.urlaubsjahrGrundlage ?? '',
    vereinbartAm: c?.urlaubsjahrVereinbartAm ?? '',
    erinnern: c?.urlaubUebertrag === 'stichtag',
    erinnerungstag: c?.urlaubStichtag ?? '03-31',
    vorlauf: c?.urlaubHinweisVorlauf ?? 3,
    aliquot: c?.urlaubEintrittAliquot === 'zwoelftel' ? 'zwoelftel' : 'taggenau',
  };
}

/** Tag und Monat als zwei Auswahlen — so lässt sich kein 31. Februar einstellen. */
function TagImJahr({ id, label, wert, onWert }: { id: string; label: string; wert: string; onWert: (w: string) => void }) {
  const [monat, tag] = wert.split('-');
  return (
    <>
      <SelectField id={`${id}-tag`} label={label} value={tag} onChange={(e) => onWert(`${monat}-${e.target.value}`)}>
        {Array.from({ length: tageIm(monat) }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => (
          <option key={d} value={d}>{Number(d)}.</option>
        ))}
      </SelectField>
      <SelectField
        id={`${id}-monat`}
        label="Monat"
        value={monat}
        onChange={(e) => onWert(`${e.target.value}-${String(Math.min(Number(tag), tageIm(e.target.value))).padStart(2, '0')}`)}
      >
        {MONATE.map(([w, name]) => <option key={w} value={w}>{name}</option>)}
      </SelectField>
    </>
  );
}

/** Was die Umstellung bewirkt — gesagt, bevor jemand sie bestätigt. */
function folgeText(folge: UmstellungsFolge, e: Entwurf): string {
  if (folge === 'von_anfang') return 'In deinem Betrieb ist noch kein Urlaub genehmigt. Die Regel gilt deshalb von Anfang an.';
  if (folge === 'zurueckgenommen') return 'Unter der letzten Umstellung hat noch niemand ein Urlaubsjahr begonnen. Sie wird zurückgenommen, als hätte es sie nicht gegeben.';
  return e.art === 'arbeitsjahr'
    ? 'Jede Person bekommt ihren nächsten vollen Jahresurlaub am Jahrestag ihres Eintritts. Bis dahin läuft das bisherige Urlaubsjahr weiter. Kein Anspruch wird gekürzt; überschneiden sich zwei, kommt das der Person zugute.'
    : 'Bis zum neuen Beginn laufen die Arbeitsjahre weiter. Danach entsteht der Anspruch für alle am selben Tag. Gekürzt wird nichts von selbst: für das verkürzte Arbeitsjahr zeigt die Akte jeder Person unter „Urlaubsanspruch“ einen Vorschlag.';
}

/**
 * URLAUBSJAHR, VERJÄHRUNG UND HINWEIS — womit der Betrieb den Resturlaub
 * rechnet. Seit Z-11 mit dem Arbeitsjahr je Person; der frühere „Vereinbarte
 * Verfallstag“ zieht nichts mehr ab, sondern erinnert nur noch.
 */
export default function UrlaubsjahrKarte({ company, personen, onGespeichert }: {
  company: Company | null | undefined;
  personen: readonly AppUser[];
  onGespeichert: () => Promise<unknown> | unknown;
}) {
  const toast = useToast();
  const gespeichert = entwurfAus(company);
  const [e, setE] = useState<Entwurf>(gespeichert);
  useInhaltUebernehmen(gespeichert, setE);
  const setze = (teil: Partial<Entwurf>) => setE((v) => ({ ...v, ...teil }));
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [folge, setFolge] = useState<UmstellungsFolge | null>(null);

  const fest = e.art === 'fest';
  // Was gerade nicht gilt, steht im Formular, wird aber nicht gespeichert — und zählt nicht als Änderung.
  const gilt = (x: Entwurf) => ({
    art: x.art, vorlauf: x.vorlauf,
    ...(x.art === 'fest' ? {
      tag: x.tag, grundlage: x.grundlage, vereinbartAm: x.vereinbartAm, aliquot: x.aliquot,
      erinnerungstag: x.erinnern ? x.erinnerungstag : null,
    } : {}),
  });
  const geaendert = JSON.stringify(gilt(e)) !== JSON.stringify(gilt(gespeichert));
  const jahrGeaendert = e.art !== gespeichert.art
    || (fest && (e.tag !== gespeichert.tag || e.grundlage !== gespeichert.grundlage || e.vereinbartAm !== gespeichert.vereinbartAm));
  const ohneEintritt = personen.filter((u) => u.active !== false && fuehrtZeitkonto(u) && !u.eintritt);

  async function speichern(bestaetigt = false) {
    if (!company) return;
    if (fest && jahrGeaendert && !e.grundlage) {
      setFehler('Bitte angeben, worauf der feste Tag beruht.');
      return;
    }
    if (fest && jahrGeaendert && e.grundlage !== 'kollektivvertrag' && !e.vereinbartAm) {
      setFehler('Bitte das Datum der Vereinbarung angeben.');
      return;
    }
    const jahr = {
      art: e.art, tag: fest ? e.tag : null, grundlage: fest ? e.grundlage : null, vereinbartAm: fest ? e.vereinbartAm : null,
    };
    setSpeichert(true);
    setFehler(null);
    try {
      if (!bestaetigt && e.art !== gespeichert.art) {
        setFolge(await urlaubsjahrUmstellen({ ...jahr, nurPruefen: true }));
        return;
      }
      if (jahrGeaendert) await urlaubsjahrUmstellen(jahr);
      await updateCompany(company.id, {
        urlaubUebertrag: fest && e.erinnern ? 'stichtag' : 'verjaehrung',
        // `null` und nicht weglassen: sonst bliebe das alte Datum stehen, und die Datenbank wiese den Zustand ab.
        urlaubStichtag: fest && e.erinnern ? e.erinnerungstag : null,
        urlaubEintrittAliquot: e.aliquot,
        urlaubHinweisVorlauf: e.vorlauf,
      });
      await onGespeichert();
      toast.success('Urlaubsjahr gespeichert');
    } catch (x) {
      const text = grundAus(x, 'Das Urlaubsjahr konnte nicht gespeichert werden.');
      if (bestaetigt) throw new Error(text);
      setFehler(text);
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Card
      title="Urlaubsjahr und Verjährung"
      hint={
        <>
          Nicht verbrauchter Urlaub wird übertragen und verjährt zwei Jahre nach Ende des
          Urlaubsjahres, in dem er entstanden ist (§ 4 Abs 5 UrlG) — aber nur, wenn die Person
          rechtzeitig aufgefordert und auf die Verjährung hingewiesen wurde (EuGH C-120/21, OGH
          8 ObA 23/23z). Senklot gibt diesen Hinweis zu Beginn jedes Urlaubsjahres und noch einmal
          vor der Verjährung. Ohne festgehaltenen Hinweis zieht es keine Tage ab. Hinweise per
          Brief oder E-Mail lassen sich in der Akte der Person eintragen.
          <br />
          <br />
          <strong>Kein früherer Verfall:</strong> ein vereinbarter Verfallstag, der kürzer ist als
          das Gesetz, ist nicht wirksam (§ 12 UrlG). Der Tag, der früher Urlaub verfallen ließ,
          erinnert deshalb nur noch. Lässt dein Kollektivvertrag eine kürzere Frist wirksam zu,
          trägst du sie bei der Person als Anpassung mit Grund ein.
        </>
      }
    >
      <div className="formular">
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">Wann das Urlaubsjahr beginnt</legend>
          {/* KEIN `min-h-touch` AM PUNKT: der Fingerbereich ist das ganze `label`, und ein 48 px hoher Punkt säße neben der zweiten Zeile. */}
          <label className="flex min-h-touch items-start gap-3 py-1">
            <input
              type="radio" name="urlaubsjahr" id="urlaubsjahr-arbeitsjahr"
              className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
              checked={!fest} onChange={() => setze({ art: 'arbeitsjahr' })}
            />
            <span className="text-fliess">
              <strong className="text-ink">Arbeitsjahr je Person</strong>
              <span className="mt-1 block text-ink-muted">Beginnt am Jahrestag des Eintritts. Die gesetzliche Regel (§ 2 Abs 2 UrlG).</span>
            </span>
          </label>
          <label className="flex min-h-touch items-start gap-3 py-1">
            <input
              type="radio" name="urlaubsjahr" id="urlaubsjahr-fest"
              className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
              checked={fest} onChange={() => setze({ art: 'fest' })}
            />
            <span className="text-fliess">
              <strong className="text-ink">Fester Tag für alle</strong>
              <span className="mt-1 block text-ink-muted">Etwa das Kalenderjahr. Braucht eine Umstellung nach § 2 Abs 4 UrlG.</span>
            </span>
          </label>
        </fieldset>

        {fest ? (
          <div className="mt-4 border-t border-line pt-4">
            {gespeichert.art === 'fest' && !gespeichert.grundlage && (
              <Hinweiszeile>
                <p><b>Bitte ergänzen, worauf der feste Tag beruht.</b> Der Betrieb muss es aufzeichnen (§ 8 UrlG).</p>
              </Hinweiszeile>
            )}
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <TagImJahr id="urlaubsjahr" label="Urlaubsjahr beginnt am" wert={e.tag} onWert={(tag) => setze({ tag })} />
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <SelectField id="urlaubsjahr-grundlage" label="Beruht auf" value={e.grundlage} onChange={(x) => setze({ grundlage: x.target.value as Grundlage | '' })}>
                <option value="" disabled>Bitte wählen</option>
                {GRUNDLAGEN.map(([w, name]) => <option key={w} value={w}>{name}</option>)}
              </SelectField>
              <InputField
                id="urlaubsjahr-vereinbart" type="date" label={e.grundlage === 'kollektivvertrag' ? 'Gültig seit (wenn bekannt)' : 'Vereinbart am'}
                max={todayStr()} value={e.vereinbartAm} onChange={(x) => setze({ vereinbartAm: x.target.value })}
              />
            </div>
            <div className="mt-4">
              <SelectField
                id="urlaub-eintritt-aliquot" label="Anspruch im Eintrittsjahr" value={e.aliquot}
                onChange={(x) => setze({ aliquot: x.target.value === 'zwoelftel' ? 'zwoelftel' : 'taggenau' })}
              >
                <option value="taggenau">taggenau nach Kalendertagen</option>
                <option value="zwoelftel">je begonnenem Monat ein Zwölftel (§ 2 Abs 4 Z 1 UrlG)</option>
              </SelectField>
              <p className="mt-1 text-meta text-ink-muted">So rechnet der Vorschlag, wenn jemand mitten im Urlaubsjahr eintritt.</p>
            </div>
          </div>
        ) : ohneEintritt.length > 0 && (
          <div className="mt-4">
            <Hinweiszeile>
              <p>
                <b>{ohneEintritt.length === 1 ? 'Bei einer Person fehlt' : `Bei ${ohneEintritt.length} Personen fehlt`} der Eintritt:</b>{' '}
                {ohneEintritt.map((u) => u.name).join(', ')}. Bis er in der Akte steht, gilt dort weiter der feste Tag.
              </p>
            </Hinweiszeile>
          </div>
        )}

        <div className="mt-4 border-t border-line pt-4">
          <SelectField
            id="urlaub-vorlauf" label="Hinweis vor der Verjährung" value={String(e.vorlauf)}
            onChange={(x) => setze({ vorlauf: Number(x.target.value) })}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{n === 1 ? '1 Monat davor' : `${n} Monate davor`}</option>
            ))}
          </SelectField>
          <p className="mt-1 text-meta text-ink-muted">Wer später hingewiesen wird, behält den Urlaub.</p>
        </div>

        {fest && (
          <div className="mt-4 border-t border-line pt-4">
            <Schalter
              id="urlaub-erinnern"
              label="An einen Tag zum Verbrauch erinnern"
              beschreibung="Sechs Wochen davor bittet die Startseite, alten Urlaub zu verbrauchen. Verfallen lässt ihn der Tag nicht."
              an={e.erinnern}
              gespeichert={gespeichert.art === 'fest' ? gespeichert.erinnern : undefined}
              onChange={(erinnern) => setze({ erinnern })}
            />
            {e.erinnern && (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <TagImJahr id="stichtag" label="Verbrauchen bis" wert={e.erinnerungstag} onWert={(erinnerungstag) => setze({ erinnerungstag })} />
              </div>
            )}
          </div>
        )}

        {fehler && <div className="mt-3"><ErrorState message={fehler} /></div>}
        <Speicherleiste
          geaendert={geaendert} speichert={speichert} speichernText="Urlaubsjahr speichern"
          onVerwerfen={() => { setE(gespeichert); setFehler(null); }} onSpeichern={() => void speichern()}
        />
      </div>

      <ConfirmDialog
        open={folge !== null}
        title={fest ? `Urlaubsjahr für alle ab ${datumAT(`2001-${e.tag}`).slice(0, 6)}?` : 'Auf das Arbeitsjahr je Person umstellen?'}
        message={folge ? folgeText(folge, e) : undefined}
        confirmLabel="Umstellen"
        confirmTone="primary"
        onCancel={() => setFolge(null)}
        onConfirm={async () => { await speichern(true); setFolge(null); }}
      />
    </Card>
  );
}
