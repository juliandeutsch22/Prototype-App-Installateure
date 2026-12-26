import { Link } from 'react-router-dom';
import type { WithId } from '@/lib/db/core';
import type { Company, Customer, Invoice, Mahnung, Zahlungseingang } from '@/types';
import Button from '@/components/Button';
import Angaben, { Nummer } from '@/components/Angaben';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import Hinweiszeile from '@/components/Hinweiszeile';
import { ListRow } from '@/components/ListRow';
import { Warnung } from '@/components/Badge';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { tageWort, todayStr } from '@/lib/time';
import type { MahnkostenOffen } from '@/lib/db/invoices';
import { GekuerzteListe } from './RechnungsListe';
import { MahnkostenAbschnitt } from './MahnungFolgen';
import { kundenartFehlt, type Zustellung } from './empfaenger';
import type { Mahnlauf } from './mahnlauf';
import {
  mahnforderungRechnen, mahnkosten, naechsteStufe, TEXTE, zinssatzText, type Mahnstufe, type Verzugszinsen,
} from './mahnung';

/*
  MAHNLAUF UND MAHNEN, AUS DER RECHNUNGSANSICHT HERAUSGELÖST (Durchsicht
  23.11.2026, L-12). Nur die Darstellung: der Zustand und das Schreiben
  (`mahnen`) bleiben in `InvoicesView`, weil Liste, Kennzahlen und
  Seitenfenster dieselben Rechnungen lesen.

  Die Datei heißt nicht `Mahnlauf.tsx`: daneben liegt `mahnlauf.ts`, und auf
  Dateisystemen ohne Groß- und Kleinschreibung wäre `./mahnlauf` nicht mehr
  eindeutig.
*/

/** Die Karte „Zu mahnen“ über der Rechnungsliste. */
export function MahnlaufKarte({
  lauf,
  arbeitOffen,
  arbeitUmschalten,
  kundeDerRechnung,
  setDetailFuer,
  mahnenOeffnen,
  mahnkosten,
  zahlungOeffnen,
  verzichten,
}: {
  lauf: Mahnlauf;
  arbeitOffen: { mahnlauf: boolean };
  arbeitUmschalten: (karte: 'mahnlauf') => void;
  kundeDerRechnung: (inv: Invoice) => WithId<Customer> | undefined;
  setDetailFuer: (inv: WithId<Invoice>) => void;
  mahnenOeffnen: (inv: WithId<Invoice>) => void;
  /** Bezahlte Rechnungen, auf denen nur Mahnkosten offen sind (G-8) — eigener Abschnitt, nie im Lauf mitgezählt. */
  mahnkosten: MahnkostenOffen[];
  zahlungOeffnen: (inv: WithId<Invoice>, mahnkosten: number) => void;
  /** Fehlt im Supporteinblick: auf Geld verzichtet nur der Betrieb. */
  verzichten?: (inv: WithId<Invoice>, offen: number) => void;
}) {
  return (
    <Card
      id="mahnlauf"
      className={arbeitOffen.mahnlauf ? undefined : 'arbeit-zu'}
      title="Zu mahnen" anzahl={lauf.zeilen.length}
      hint={
        'Was heute gemahnt werden kann — die weit fortgeschrittenen Forderungen oben, denn ' +
        'eine Rechnung vor der letzten Mahnung ist dringender als eine, die gerade erst die ' +
        'Frist überschritten hat. Verschickt wird einzeln: jede Mahnung erzeugt ihren Beleg ' +
        'und wird an der Rechnung festgehalten. Ab der ersten Mahnung nach der Erinnerung ' +
        'stehen Verzugszinsen und Spesen je Kundenart auf dem Beleg; an Unternehmer nur mit ' +
        'dem Basiszinssatz des laufenden Halbjahres — fehlt er, sagt es der Dialog. ' +
        'Hat der Kunde nur die Rechnung bezahlt und nicht die Mahnspesen und Zinsen, steht sie ' +
        'in einem eigenen Abschnitt: eintragen, was noch kommt, oder mit Grund verzichten. ' +
        'Gemahnt wird darauf nicht mehr, und „Offen“ und „Überfällig“ zählen es nicht mit.'
      }
      buendig
      klappe={{
        offen: arbeitOffen.mahnlauf,
        onUmschalten: () => arbeitUmschalten('mahnlauf'),
        /*
          Zugeklappt bleibt stehen, was zählt: wie viel offen ist — und
          dass Forderungen nach der dritten Mahnung eine Entscheidung
          brauchen. Die dürfen nicht unsichtbar werden (siehe unten).
        */
        kurz: (
          <p className={arbeitOffen.mahnlauf ? 'rechnungen-summe' : 'rechnungen-summe rechnungen-summe-allein'}>
            {lauf.zeilen.length > 0 ? (
              <>
                <strong>{euro(lauf.summeOffen)}</strong> offen
                {lauf.summeSpesen > 0 ? ` · ${euro(lauf.summeSpesen)} Mahnspesen` : ''}
              </>
            ) : 'Heute ist nichts zu mahnen.'}
            {!arbeitOffen.mahnlauf && mahnkosten.length > 0 && (
              <>
                {' '}{mahnkosten.length === 1 ? 'Bei 1 bezahlten Rechnung sind' : `Bei ${mahnkosten.length} bezahlten Rechnungen sind`}{' '}
                noch Mahnkosten offen.
              </>
            )}
            {!arbeitOffen.mahnlauf && lauf.ausgereizt.length > 0 && (
              <>
                {/* Abstand statt Punkt: eine Warnung ist kein Glied der grauen Zeile (Punktregel). */}
                <span className="angaben-abstand"> </span>
                <Warnung stufe="achtung">
                  {lauf.ausgereizt.length}{' '}
                  {lauf.ausgereizt.length === 1 ? 'Forderung braucht' : 'Forderungen brauchen'} eine Entscheidung
                </Warnung>
              </>
            )}
          </p>
        ),
      }}
    >
      {lauf.zeilen.length > 0 && (
        <>
          <GekuerzteListe
            eintraege={lauf.zeilen}
            zeile={(z) => (
              <ListRow
                key={z.rechnung.id}
                title={
                  <>
                    {/* Das Leerzeichen trennt Name und Stufe: im Knopf der
                        antippbaren Zeile greift der Abstand der Titelzeile nicht. */}
                    <span>{z.rechnung.customerName}</span>{' '}
                    {/* Die dritte Mahnung ist die letzte, die die App
                        schreibt — danach braucht es eine Entscheidung. */}
                    <Warnung stufe={z.stufe === 3 ? 'dringend' : 'achtung'}>
                      {TEXTE[z.stufe].titel}
                    </Warnung>
                    {/* Runde 3, M10: schon im Lauf sichtbar, was das Mahnen aufhält — als Zustand, nicht am Ende der grauen Zeile (D3-T8). */}
                    {kundenartFehlt(kundeDerRechnung(z.rechnung), z.rechnung.customerVatId) && (
                      <>{' '}<Warnung>Kundenart fehlt</Warnung></>
                    )}
                  </>
                }
                subtitle={
                  <Angaben teile={[
                    <Nummer>{z.rechnung.invoiceNumber}</Nummer>,
                    /* Teilzahlungen sichtbar machen: „600 von 1.000" sagt,
                       warum hier eine andere Zahl steht als in der Liste. */
                    <Nummer>{euro(z.offen)}{z.offen !== z.rechnung.totalBrutto ? ` von ${euro(z.rechnung.totalBrutto)}` : ''}</Nummer>,
                    `${tageWort(z.tageUeberfaellig)} überfällig`,
                    z.spesen > 0 && `${euro(z.spesen)} Spesen`,
                  ]} />
                }
                /* Die Zeile öffnet die Rechnung wie in der Liste — wer mahnt, will oft vorher sehen, was drauf steht. */
                onOeffnen={() => setDetailFuer(z.rechnung as WithId<Invoice>)}
              >
                <Button variant="secondary" onClick={() => mahnenOeffnen(z.rechnung as WithId<Invoice>)}>
                  Mahnen
                </Button>
              </ListRow>
            )}
          />
        </>
      )}

      <MahnkostenAbschnitt zeilen={mahnkosten} oeffnen={setDetailFuer} zahlung={zahlungOeffnen} verzichten={verzichten} />

      {/*
        NACH DER DRITTEN MAHNUNG HÖRT DIE APP AUF. Was folgt — Anwalt,
        Inkasso oder abschreiben — entscheidet ein Mensch. Fielen diese
        Rechnungen stillschweigend aus dem Lauf, wären ausgerechnet die
        ältesten Forderungen die unsichtbarsten.
      */}
      {lauf.ausgereizt.length > 0 && (
        <div className="rechnungen-fuss">
          <Hinweiszeile stufe="warn">
            <p>
              <strong>
                {lauf.ausgereizt.length}{' '}
                {lauf.ausgereizt.length === 1 ? 'Forderung braucht' : 'Forderungen brauchen'} eine
                Entscheidung:
              </strong>{' '}
              {lauf.ausgereizt.map((i) => `${i.invoiceNumber} (${i.customerName})`).join(', ')}. Die
              dritte Mahnung ist verschickt — was jetzt folgt, entscheidet der Betrieb.
            </p>
          </Hinweiszeile>
        </div>
      )}
    </Card>
  );
}

/** Das Fenster „Mahnen“: Frist, Verzugszinsen und Mahnkosten der nächsten Stufe. */
export function MahnenFenster({
  mahnFuer,
  setMahnFuer,
  mahnFrist,
  setMahnFrist,
  mahnGrundlage,
  mahnen,
  kundeDerRechnung,
  zustellung,
  istUnternehmer,
  zinsenFuer,
  company,
}: {
  mahnFuer: WithId<Invoice> | null;
  setMahnFuer: (inv: null) => void;
  mahnFrist: string;
  setMahnFrist: (frist: string) => void;
  mahnGrundlage: { fuer: string; zahlungen: Zahlungseingang[]; frueher: Mahnung[] } | null;
  mahnen: (gezeigt: WithId<Invoice>, frist: string) => Promise<void>;
  kundeDerRechnung: (inv: Invoice) => WithId<Customer> | undefined;
  /** Über wen das Schreiben geht (E-B9) — die Anschrift von heute. */
  zustellung: Zustellung | null;
  istUnternehmer: (inv: Invoice) => boolean;
  zinsenFuer: (inv: Invoice, stufe: Mahnstufe, datum: string, zahlungen?: Zahlungseingang[]) => Verzugszinsen;
  company: Company | null;
}) {
  return (
    <>
      {/*
        DIE MAHNUNG MIT ÄNDERBARER FRIST.

        Eine Woche ist der Vorschlag, nicht die Regel: bei einem Stammkunden
        vor dem Urlaub sind zwei angemessen, bei der dritten Stufe vielleicht
        drei Tage. Wer die Frist nicht setzen kann, schreibt sie danach von
        Hand ins Begleitmail — und dann steht auf dem Beleg etwas anderes als
        im Text.

        NICHT ROT: eine Zahlungserinnerung ist ein normaler Arbeitsschritt und
        kein Löschen. Wer sich an Rot dafür gewöhnt, übersieht es beim Storno.
      */}
      <ConfirmDialog
        open={!!mahnFuer}
        title={
          mahnFuer && naechsteStufe(mahnFuer)
            ? `${TEXTE[naechsteStufe(mahnFuer)!].titel} — ${mahnFuer.customerName}`
            : 'Mahnen'
        }
        message={
          mahnFuer
            ? `${mahnFuer.invoiceNumber} über ${euro(mahnFuer.totalBrutto)}, fällig war ` +
              `${datumAT(mahnFuer.dueDate)}. ${zustellung ? `Das Schreiben geht p. A. ${zustellung.name}. ` : ''}Versendet wird der Beleg von dir.`
            : undefined
        }
        confirmLabel="Mahnung erzeugen"
        confirmTone="primary"
        onCancel={() => setMahnFuer(null)}
        onConfirm={async () => {
          if (mahnFuer) await mahnen(mahnFuer, mahnFrist);
        }}
      >
        {mahnFuer && kundenartFehlt(kundeDerRechnung(mahnFuer), mahnFuer.customerVatId) && (
          <p className="mb-3 text-meta text-danger" role="alert">
            Für {kundeDerRechnung(mahnFuer)!.name} ist keine Kundenart hinterlegt. Sie entscheidet über
            Verzugszinsen und Mahnspesen — bitte zuerst{' '}
            <Link to={`/customers/${kundeDerRechnung(mahnFuer)!.id}`} className="link-hinweis-weiter">
              in der Kundenakte festlegen
            </Link>
            .
          </p>
        )}
        <InputField
          id="mahnfrist"
          label="Neue Frist"
          type="date"
          value={mahnFrist}
          onChange={(e) => setMahnFrist(e.target.value)}
        />
        {mahnFuer && naechsteStufe(mahnFuer) && (() => {
          const grundlage = mahnGrundlage?.fuer === mahnFuer.id ? mahnGrundlage : null;
          const stufe = naechsteStufe(mahnFuer)!;
          const z = zinsenFuer(mahnFuer, stufe, todayStr(), grundlage?.zahlungen);
          /*
            DIE MAHNKOSTEN WIE AUF DEM SCHREIBEN (G3): frühere Schreiben, diese
            Stufe, Zinsen — und was davon schon bezahlt ist.
          */
          const k = mahnkosten(stufe, company?.rates, istUnternehmer(mahnFuer));
          const mk = grundlage ? mahnforderungRechnen({
            kosten: k.spesen + k.pauschale,
            frueher: grundlage.frueher,
            zinsen: z.art === 'berechnet' ? z.betrag : 0,
            bezahlt: grundlage.zahlungen.filter((x) => x.art === 'Mahnkosten').reduce((s, x) => s + x.betrag, 0),
          }) : null;
          const kostenZeile = mk && (mk.kostenFrueher > 0 || mk.bezahlt > 0) && (
            <p className="mt-3 text-meta text-ink-muted">
              Mahnkosten bis heute {euro(mk.forderung)}
              {mk.kostenFrueher > 0 ? `, davon ${euro(mk.kostenFrueher)} aus früheren Schreiben` : ''}
              {mk.bezahlt > 0 ? `; bezahlt sind ${euro(mk.bezahlt)}` : ''} — das Schreiben fordert
              noch {euro(mk.offen)}.
            </p>
          );
          if (z.art === 'berechnet') {
            return (
              <>
                <p className="mt-3 text-meta text-ink-muted">
                  Verzugszinsen {euro(z.betrag)} ({zinssatzText(z, datumAT)}, {z.tage} Tage
                  {z.ab ? ` ab ${datumAT(z.ab)}` : ''}, {z.grundlage}) stehen auf dem
                  Beleg.{z.ab ? ' Für die Zeit davor ist kein Basiszinssatz eingetragen.' : ''}
                </p>
                {kostenZeile}
              </>
            );
          }
          if (z.art === 'fehlt') {
            // Kein stiller Wegfall: wer mahnt, soll wissen, dass die Zinsen fehlen und warum.
            return (
              <p className="mt-3 text-meta text-warning">
                Der Kunde ist Unternehmer — für Verzugszinsen unter Unternehmern fehlt der
                Basiszinssatz des laufenden Halbjahres (Einstellungen › Rechnungsvorgaben, für die Leitung unter Sätze und Kosten). Die Mahnung
                geht ohne Zinsen hinaus.
              </p>
            );
          }
          return kostenZeile || null;
        })()}
      </ConfirmDialog>
    </>
  );
}
