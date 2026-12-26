import { useState } from 'react';
import Fensteraktionen from '@/components/Fensteraktionen';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { InputField, SelectField } from '@/components/Field';
import { Zustand, type Stand } from '@/components/Badge';
import { useToast } from '@/components/Toast';
import { ABRECHNUNGSARTEN, abrechnungHinweis, abrechnungText } from '@/lib/abrechnung';
import { angebotLinkErzeugen, type AngebotLink, type AngebotLinkZustand } from '@/lib/db/angebotLinks';
import { updateQuote } from '@/lib/db/quotes';
import { datumAufHeute } from './statusFrage';
import { praefixFehler } from '@/lib/praefixe';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT } from '@/lib/datum';
import type { Abrechnungsart } from '@/types';
import Schalter from '@/components/Schalter';
import {
  annahmeAdresse, annahmeMail, bestaetigungText, linkZustandText, oeffnenText, rechtText, spaetestensGueltigBis,
  vorgabeGueltigBis, zeitpunkt,
} from './annahmeLink';

/**
 * DER ANNAHME-LINK IM ANGEBOT (M02a, A06): der Dialog zum Erzeugen und der
 * Abschnitt, der zeigt, was aus dem Link wurde.
 *
 * Abrechnungsart und Vorsatz stehen beim Erzeugen fest (E51, V4) — der
 * Kunde nimmt an, das Büro ist nicht dabei. Deshalb gibt es hier keine
 * Vorgabe für die Abrechnungsart: ohne eine Wahl kein Link.
 */

const STAND_JE_ZUSTAND: Record<AngebotLinkZustand, Stand> = {
  offen: 'laeuft',
  angenommen: 'erledigt',
  abgelehnt: 'storniert',
  widerrufen: 'storniert',
  abgelaufen: 'storniert',
  gegenstandslos: 'storniert',
  // Jemand hat das versendete Angebot an der App vorbei geändert — ansehen.
  geaendert: 'achtung',
  neuere_fassung: 'storniert',
  zurueckgenommen: 'storniert',
  // Der Kunde hat widerrufen — bis die Annahme zurückgenommen ist, ist etwas zu tun.
  vertrag_widerrufen: 'achtung',
};

const ZUSTAND_WORT: Record<AngebotLinkZustand, string> = {
  offen: 'Offen',
  angenommen: 'Angenommen',
  abgelehnt: 'Abgelehnt',
  widerrufen: 'Widerrufen',
  abgelaufen: 'Abgelaufen',
  gegenstandslos: 'Gilt nicht mehr',
  geaendert: 'Gilt nicht mehr',
  neuere_fassung: 'Gilt nicht mehr',
  zurueckgenommen: 'Zurückgenommen',
  vertrag_widerrufen: 'Vom Kunden widerrufen',
};

/** Zustände, in denen die Annahme des Kunden als Nachweis steht. */
const MIT_ANNAHME: readonly AngebotLinkZustand[] = ['angenommen', 'zurueckgenommen', 'vertrag_widerrufen'];

export function AnnahmeLinkDialog({
  open,
  onClose,
  angebot,
  firma,
  kundenEmail,
  vorsatz,
  heute,
  ersetztOffenenLink,
  onMailSenden,
}: {
  open: boolean;
  /** `erzeugt`: ein Link ist entstanden — die Seite lädt danach neu. */
  onClose: (erzeugt: boolean) => void;
  angebot: { id: string; quoteNumber: string; status: string; validUntil: string; projectNumber?: string; quoteDate?: string };
  firma: string;
  kundenEmail?: string;
  /** Der Vorsatz des Betriebs für Baustellen — vorbelegt, änderbar. */
  vorsatz: string;
  /** `JJJJ-MM-TT` in Wien. */
  heute: string;
  /** Steht noch ein offener Link? Dann sagt der Dialog, dass er aufhört. */
  ersetztOffenenLink: boolean;
  /** F16: den Link mit dem PDF aus der App senden — fehlt, wenn es (noch) nicht geht. */
  onMailSenden?: (adresse: string) => void;
}) {
  const toast = useToast();
  const [abrechnung, setAbrechnung] = useState<Abrechnungsart | ''>('');
  const [praefix, setPraefix] = useState(vorsatz);
  /*
    A12: ein Entwurf, der mit dem Link hinausgeht, trug das Datum seines
    Anlegens. Liegt es zurück, wird es vorher auf heute gesetzt (wie beim
    „Als versendet markieren“) — der Kunde sieht es so im Schnappschuss.
  */
  const neuesDatum = angebot.status === 'Entwurf' && angebot.quoteDate
    ? datumAufHeute({ quoteDate: angebot.quoteDate, validUntil: angebot.validUntil }, heute)
    : null;
  const [datumHeute, setDatumHeute] = useState(true);
  const [gueltigBis, setGueltigBis] = useState(() => vorgabeGueltigBis(neuesDatum?.validUntil ?? angebot.validUntil, heute));
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [link, setLink] = useState<{ adresse: string; gueltigBis: string } | null>(null);

  const spaetestens = spaetestensGueltigBis(heute);
  const praefixGrund = praefixFehler(praefix);
  const datumGrund = !gueltigBis
    ? 'Bitte einen Tag angeben.'
    : gueltigBis < heute || gueltigBis > spaetestens
      ? `Ab heute, höchstens bis ${datumAT(spaetestens)}.`
      : null;
  const bereit = !!abrechnung && !praefixGrund && !datumGrund;

  function schliessen() {
    onClose(!!link);
  }

  async function erzeugen() {
    if (!abrechnung) return;
    setLaeuft(true);
    setFehler(null);
    try {
      if (neuesDatum && datumHeute) await updateQuote(angebot.id, neuesDatum);
      const neu = await angebotLinkErzeugen(angebot.id, { abrechnung, praefix, gueltigBis });
      setLink({ adresse: annahmeAdresse(window.location.origin, neu.schluessel), gueltigBis: neu.gueltigBis });
    } catch (e) {
      setFehler(grundAus(e, 'Der Link konnte nicht erzeugt werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  async function kopieren() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.adresse);
      toast.success('Link kopiert');
    } catch {
      // Ohne Zugriff auf die Zwischenablage: markieren, dann kopiert man von Hand.
      (document.getElementById('annahme-link-adresse') as HTMLInputElement | null)?.select();
    }
  }

  return (
    <BottomSheet open={open} onClose={schliessen} label="Annahme-Link" auchBreit titel="Annahme-Link" stempel={angebot.quoteNumber}>
      {link ? (
        <div className="formular space-y-4">
          <div className="space-y-2">
            <label htmlFor="annahme-link-adresse" className="text-meta text-ink-muted">Link für den Kunden — nur jetzt sichtbar</label>
            <input
              id="annahme-link-adresse"
              readOnly
              value={link.adresse}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded border border-line bg-surface-2 px-3 py-2 font-mono text-xs text-ink"
            />
          </div>
          <p className="text-meta text-ink-muted">
            Gilt bis {datumAT(link.gueltigBis)}. Wer den Link hat, kann das Angebot ansehen und annehmen — bitte nur an
            den Kunden schicken. Ist er verloren, gibt es im Angebot einen neuen.
          </p>
          {/*
            U4: „Kopieren“ ist der häufigste Weg zum Kunden, „Fertig“ schließt;
            die beiden Mailwege stehen im ⋯ (F16: mit dem PDF aus der App).
          */}
          <Fensteraktionen
            about="Annahme-Link"
            haupt={<Button onClick={schliessen}>Fertig</Button>}
            zweit={<Button variant="secondary" onClick={() => void kopieren()}>Kopieren</Button>}
            weitere={[
              {
                label: 'Per Mail-Programm senden',
                // Ein Verweis wie vorher: das Mailprogramm öffnet der Browser.
                href: annahmeMail({
                  an: kundenEmail, angebotsnummer: angebot.quoteNumber, firma, adresse: link.adresse, gueltigBis: link.gueltigBis,
                }),
                onSelect: () => undefined,
              },
              ...(onMailSenden ? [{ label: 'Mit PDF aus der App senden', onSelect: () => onMailSenden(link.adresse) }] : []),
            ]}
          />
        </div>
      ) : (
        <form
          className="formular space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (bereit) void erzeugen();
          }}
        >
          {/*
            OFFEN STEHT, WAS MAN ENTSCHEIDET (D2-T14, U9): mit dem Link gibt der
            Betrieb die Annahme aus der Hand. Was der Kunde dort sieht, kennt man
            ab dem zweiten Mal — das steht hinter dem „i“.
          */}
          <div className="flex flex-wrap items-center gap-x-2">
            <p className="text-fliess text-ink">
              {angebot.projectNumber ? 'Nimmt der Kunde an, gilt das sofort — ohne Rückfrage.' : 'Nimmt der Kunde an, entsteht die Baustelle — ohne Rückfrage.'}
            </p>
            <InfoHint about="Annahme-Link">
              Der Kunde sieht das Angebot unter dem Link, kann es als PDF speichern und mit seiner Unterschrift annehmen
              oder ablehnen.
            </InfoHint>
          </div>
          {angebot.status === 'Entwurf' && (
            <Hinweiszeile>
              <p>Der Entwurf gilt damit als versendet und lässt sich nicht mehr bearbeiten.</p>
            </Hinweiszeile>
          )}
          {neuesDatum && angebot.quoteDate && (
            <Schalter
              id="annahme-link-datum-heute"
              label={<>Angebotsdatum auf heute setzen (statt {datumAT(angebot.quoteDate)}) — die Bindefrist rückt mit</>}
              an={datumHeute}
              onChange={setDatumHeute}
            />
          )}
          {/*
            A3: ein Nachtrag kommt auch über den Link an seine Baustelle. Abrechnung
            und Vorsatz greifen dann nur, falls es die Baustelle bis dahin nicht
            mehr gibt — das sagt der Dialog, statt die Felder still wirkungslos
            stehen zu lassen.
          */}
          {angebot.projectNumber && (
            <Hinweiszeile>
              <p>
                Nachtrag zu Baustelle {angebot.projectNumber}: nimmt der Kunde an, kommt das Angebot dorthin, und ihr
                Stundenbudget wächst. Abrechnung und Vorsatz gelten nur, falls es die Baustelle dann nicht mehr gibt.
              </p>
            </Hinweiszeile>
          )}
          {ersetztOffenenLink && (
            <Hinweiszeile>
              <p>Der bisherige Link hört damit auf.</p>
            </Hinweiszeile>
          )}
          <div>
            <SelectField
              id="annahme-link-abrechnung"
              label="Abrechnung der Baustelle"
              pflicht
              required
              value={abrechnung}
              onChange={(e) => setAbrechnung(e.target.value as Abrechnungsart | '')}
            >
              <option value="">Bitte wählen</option>
              {ABRECHNUNGSARTEN.map((a) => (
                <option key={a.wert} value={a.wert}>
                  {a.text}
                </option>
              ))}
            </SelectField>
            <p className="mt-1 text-meta text-ink-muted">
              {abrechnung ? abrechnungHinweis(abrechnung) : 'Ohne Abrechnungsart gibt es keinen Link — der Kunde nimmt an, ohne dass jemand nachfragen kann.'}
            </p>
          </div>
          <div>
            <InputField
              id="annahme-link-vorsatz"
              label="Vorsatz der Baustellennummer"
              value={praefix}
              autoCapitalize="characters"
              onChange={(e) => setPraefix(e.target.value.toUpperCase())}
              aria-invalid={!!praefixGrund || undefined}
              aria-describedby="annahme-link-vorsatz-hinweis"
            />
            <p id="annahme-link-vorsatz-hinweis" className={`mt-1 text-meta ${praefixGrund ? 'text-danger' : 'text-ink-muted'}`}>
              {praefixGrund ?? (praefix ? `Die Baustelle bekommt eine Nummer wie ${praefix}-2026-0001.` : 'Ohne Vorsatz: eine Nummer wie 2026-0001.')}
            </p>
          </div>
          <div>
            <InputField
              id="annahme-link-gueltig"
              type="date"
              label="Gültig bis"
              pflicht
              required
              min={heute}
              max={spaetestens}
              value={gueltigBis}
              onChange={(e) => setGueltigBis(e.target.value)}
              aria-invalid={!!datumGrund || undefined}
              aria-describedby="annahme-link-gueltig-hinweis"
            />
            <p id="annahme-link-gueltig-hinweis" className={`mt-1 text-meta ${datumGrund ? 'text-danger' : 'text-ink-muted'}`}>
              {datumGrund ?? 'Vorgabe: die Bindefrist des Angebots, liegt sie zurück 30 Tage. Höchstens ein Jahr.'}
            </p>
          </div>
          {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}
          <div className="fuss-aktionen">
            <Button type="button" variant="secondary" onClick={schliessen}>Abbrechen</Button>
            <Button type="submit" loading={laeuft} disabled={!bereit}>Link erzeugen</Button>
          </div>
        </form>
      )}
    </BottomSheet>
  );
}

export function AnnahmeLinkAbschnitt({
  links,
  darfAendern,
  modulAn,
  neuMoeglich,
  onNeu,
  onWiderrufen,
  onBestaetigungErneut,
}: {
  /** Der jüngste zuerst. */
  links: AngebotLink[];
  darfAendern: boolean;
  modulAn: boolean;
  /** Lässt das Angebot einen neuen Link zu (Entwurf oder versendet, keine andere Fassung angenommen)? */
  neuMoeglich: boolean;
  onNeu: () => void;
  onWiderrufen: (link: AngebotLink) => Promise<void>;
  /** K-4: eine gescheiterte Bestätigung noch einmal senden — fehlt, wo es nicht geht. */
  onBestaetigungErneut?: (link: AngebotLink, art: 'annahme' | 'widerruf') => Promise<void>;
}) {
  const [frage, setFrage] = useState<AngebotLink | null>(null);
  const [sendet, setSendet] = useState<'annahme' | 'widerruf' | null>(null);
  const [sendeFehler, setSendeFehler] = useState<string | null>(null);
  const [jetzt, ...frueher] = links;
  if (!jetzt) return null;

  async function erneut(art: 'annahme' | 'widerruf') {
    if (!onBestaetigungErneut) return;
    setSendet(art);
    setSendeFehler(null);
    try {
      await onBestaetigungErneut(jetzt, art);
    } catch (e) {
      setSendeFehler(grundAus(e, 'Die Bestätigung ließ sich nicht senden.'));
    } finally {
      setSendet(null);
    }
  }

  return (
    <Card
      title="Annahme per Link"
      id="angebot-annahmelink"
      hint={
        <>
          Der Kunde öffnet den Link ohne Konto, sieht das Angebot so, wie es beim Erzeugen war, und nimmt mit Name und
          Unterschrift an — oder lehnt ab. Nimmt er an, entsteht die Baustelle mit der Abrechnungsart und dem Vorsatz
          dieses Links. Jedes Öffnen zählt, auch ein eigenes zum Ausprobieren; festgehalten wird nur der Zeitpunkt,
          keine Adresse und kein Gerät.
        </>
      }
    >
      <div className="space-y-4">
        {!modulAn && (
          <Hinweiszeile stufe="warn">
            <p>
              Die Annahme per Link ist ausgeschaltet (Einstellungen › Module). Solange sieht der Kunde dieselbe Meldung
              wie bei einem ungültigen Link.
            </p>
          </Hinweiszeile>
        )}
        {/*
          ALTE LINKS OHNE RECHTSTEXTE (29.11.2026, K-4). Ein Link aus der Zeit vor
          den Rechtstexten (`fassung` 1) zeigt dem Kunden weder Geschäftsbedingungen
          noch Rücktrittsbelehrung noch „Vertrag widerrufen“ — sein Stand ist von der
          Prüfsumme gedeckt und wird nicht umgeschrieben. Nimmt ein Privatkunde so an,
          verlängert sich die Rücktrittsfrist um zwölf Monate (FAGG). Ob der Kunde
          Verbraucher ist, steht im alten Stand nicht; deshalb der Hinweis an jedem
          offenen alten Link, mit dem Weg, den es schon gibt: widerrufen, neu erzeugen.
        */}
        {jetzt.zustand === 'offen' && (jetzt.fassung ?? 1) < 2 && (
          <Hinweiszeile stufe="warn">
            <p>
              Dieser Link ist vor den Rechtstexten entstanden: der Kunde sieht dort weder Geschäftsbedingungen noch
              Rücktrittsbelehrung. Für einen Privatkunden den Link widerrufen und einen neuen erzeugen.
            </p>
          </Hinweiszeile>
        )}
        {/* Das Muster gilt seit 1.10.2026 in neuer Fassung; der Link trägt den Text vom Tag, an dem er entstand. */}
        {jetzt.zustand === 'offen' && jetzt.belehrungVeraltet && (
          <Hinweiszeile stufe="warn">
            <p>
              Die Rücktrittsbelehrung in diesem Link entspricht nicht der Fassung, die seit 1.10.2026 gilt. Den Link
              widerrufen und einen neuen erzeugen. Trägt auch der neue Link diesen Hinweis, ist der eigene Text unter
              Einstellungen › Rechnungsvorgaben anzupassen.
            </p>
          </Hinweiszeile>
        )}
        <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Zustand stand={STAND_JE_ZUSTAND[jetzt.zustand]}>{ZUSTAND_WORT[jetzt.zustand]}</Zustand>
            <span className="text-fliess text-ink">{linkZustandText(jetzt)}</span>
          </p>
          <p className="text-meta text-ink-muted">
            Baustelle: {abrechnungText(jetzt.abrechnung)}, {jetzt.praefix ? `Vorsatz ${jetzt.praefix}` : 'ohne Vorsatz'}
          </p>
          <p className="text-meta text-ink-muted">
            Erzeugt{jetzt.erzeugtVonName ? ` von ${jetzt.erzeugtVonName}` : ''} am {zeitpunkt(jetzt.erzeugtAm)} · {oeffnenText(jetzt)}
          </p>
        </div>

        {/* K-4: was der Kunde zu den Rechtstexten angab, und ob die Bestätigungen hinausgingen. */}
        {rechtText(jetzt) && <p className="text-meta text-ink-muted">{rechtText(jetzt)}</p>}
        {MIT_ANNAHME.includes(jetzt.zustand) && (jetzt.fassung ?? 1) >= 2 && jetzt.verbraucher && (
          <BestaetigungZeile
            text={bestaetigungText(jetzt.bestaetigung, jetzt.angenommenEmail, 'Bestätigung der Annahme')}
            nochmal={!!jetzt.angenommenEmail && jetzt.bestaetigung?.zustand !== 'versendet' && !!onBestaetigungErneut}
            laeuft={sendet === 'annahme'}
            onNochmal={() => void erneut('annahme')}
          />
        )}
        {jetzt.zustand === 'vertrag_widerrufen' && (
          <BestaetigungZeile
            text={bestaetigungText(jetzt.widerrufBestaetigung, jetzt.widerrufEmail, 'Eingangsbestätigung des Widerrufs')}
            nochmal={!!jetzt.widerrufEmail && jetzt.widerrufBestaetigung?.zustand !== 'versendet' && !!onBestaetigungErneut}
            laeuft={sendet === 'widerruf'}
            onNochmal={() => void erneut('widerruf')}
          />
        )}
        {sendeFehler && <p role="alert" className="text-meta text-danger">{sendeFehler}</p>}

        {MIT_ANNAHME.includes(jetzt.zustand) && jetzt.angenommenUnterschrift && (
          <figure className="space-y-1">
            <img
              src={jetzt.angenommenUnterschrift}
              alt={`Unterschrift von ${jetzt.angenommenName ?? 'Kunde'}`}
              className="h-24 max-w-full border border-line bg-surface"
            />
            <figcaption className="text-meta text-ink-muted">
              {jetzt.angenommenName} — verbindlich angenommen über den Link
            </figcaption>
          </figure>
        )}
        {jetzt.zustand === 'abgelehnt' && (
          <p className="whitespace-pre-line text-fliess text-ink">
            {jetzt.abgelehntGrund ? `Grund: ${jetzt.abgelehntGrund}` : 'Ohne Angabe eines Grundes.'}
          </p>
        )}
        <p className="text-meta text-ink-muted">
          Prüfsumme des Stands: <span className="break-all font-mono">{jetzt.schnappschussHash}</span>
        </p>

        {darfAendern && (jetzt.zustand === 'offen' || (neuMoeglich && modulAn)) && (
          <div className="fuss-aktionen">
            {jetzt.zustand === 'offen' && (
              <Button variant="ghost" onClick={() => setFrage(jetzt)}>Widerrufen</Button>
            )}
            {neuMoeglich && modulAn && (
              <Button variant="secondary" onClick={onNeu}>Neuer Link</Button>
            )}
          </div>
        )}

        {frueher.length > 0 && (
          <div>
            <p className="teil-titel">Frühere Links</p>
            <ul className="mt-1 space-y-1 text-meta text-ink-muted">
              {frueher.map((l) => (
                <li key={l.id}>
                  Vom {zeitpunkt(l.erzeugtAm)}: {linkZustandText(l)} · {oeffnenText(l)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!frage}
        title="Annahme-Link widerrufen?"
        message="Danach antwortet der Link wie ein ungültiger; der Kunde kann nicht mehr annehmen. Ein neuer Link geht jederzeit."
        confirmLabel="Widerrufen"
        confirmTone="danger"
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          if (!frage) return;
          // Scheitert es, bleibt der Dialog offen und sagt den Grund (ConfirmDialog).
          await onWiderrufen(frage);
          setFrage(null);
        }}
      />
    </Card>
  );
}

/** Eine Zeile „Bestätigung … versendet / nicht hinausgegangen“ — mit „Erneut senden“, wo es geht. */
function BestaetigungZeile({ text, nochmal, laeuft, onNochmal }: { text: string; nochmal: boolean; laeuft: boolean; onNochmal: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-meta text-ink-muted">{text}</p>
      {nochmal && (
        <Button variant="ghost" loading={laeuft} onClick={onNochmal}>Erneut senden</Button>
      )}
    </div>
  );
}
