import { useEffect, useRef, useState } from 'react';
import type { Company } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { Grosshaendler } from '@/lib/db/einkauf';
import { alsBestelltMarkieren, lagerPostenBestellt, lieferterminSetzen } from '@/lib/db/einkauf';
import { bestellungAnlegen, letzteLageranschrift, type Lieferort } from '@/lib/db/bestellungen';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { datumAT, datumAusMs } from '@/lib/datum';
import { localDateStr, todayStr } from '@/lib/time';
import { grundAus } from '@/lib/fehlerGrund';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import { FormGrid, InputField } from '@/components/Field';
import { Segmente } from '@/components/LotBausteine';
import { useToast } from '@/components/Toast';
import { bestellMail, bestellText, LAGER_KOMMISSION, nichtAlleGetroffen, type EinkaufsGruppe } from './einkauf';
import { downloadBestellungPdf } from './bestellungPdf';
import { LIEFERORTE } from './bestellung';

/**
 * BESTELLEN (M-9, D3-C6): die eine Hauptaktion je Großhändler.
 *
 * Vorher standen PDF, „E-Mail an …“ und „Als bestellt markieren“ gleich laut
 * nebeneinander, und keiner sagte, was zuerst kommt. Jetzt: wohin, bis wann —
 * „Bestellt“ legt den Beleg mit Nummer an, und danach geht er hinaus.
 *
 * OHNE ZU BESTELLEN bleiben PDF und E-Mail im ⋯: für eine Anfrage beim
 * Vertreter, bevor etwas bestellt ist.
 */
export default function BestellenFenster({ open, company, meinName, gruppe, haendler, onSchliessen, onBestellt, onHinweis }: {
  open: boolean;
  company: Company;
  meinName: string;
  gruppe: EinkaufsGruppe;
  haendler: WithId<Grosshaendler>;
  onSchliessen: () => void;
  /** Bestellt — mit der Kennung des Belegs, sonst (ältere Datenbank) ohne. */
  onBestellt: (id?: string) => void;
  /** Die Liste ist überholt: sagen und neu laden. */
  onHinweis: (text: string) => void;
}) {
  const toast = useToast();
  const [ort, setOrt] = useState<Lieferort>('lager');
  /** Je Lieferort die Angabe — ein Wechsel hin und zurück verliert nichts. `undefined`: noch der Vorschlag. */
  const [angaben, setAngaben] = useState<Partial<Record<Lieferort, string>>>({});
  const [vorschlag, setVorschlag] = useState<Partial<Record<Lieferort, string>>>({});
  const [wunsch, setWunsch] = useState('');
  const [termin, setTermin] = useState('');
  const [laeuft, setLaeuft] = useState<'bestellen' | 'pdf' | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  /** Dieselbe Bestellung noch einmal (verlorene Antwort) trägt dieselbe Kennung, eine geänderte eine neue. */
  const vorgang = useRef<{ inhalt: string; id: string } | null>(null);

  const zeilen = gruppe.zuBestellen;
  const baustellen = [...new Set(zeilen.flatMap((z) => z.kommissionen))].filter((k) => k !== LAGER_KOMMISSION);
  const einzige = baustellen.length === 1 ? baustellen[0] : '';

  useEffect(() => {
    if (!open) return;
    let weg = false;
    /*
      NUR VORSCHLÄGE, beide änderbar: das Lager dort, wohin zuletzt geliefert
      wurde (es muss nicht an der Firmenanschrift liegen), die Baustelle, wenn
      alles für dieselbe ist.
    */
    void letzteLageranschrift(company.id).catch(() => null).then((a) => {
      if (!weg) setVorschlag((v) => ({ ...v, lager: a ?? company.addressLine ?? '' }));
    });
    if (einzige) {
      void listProjectsByNumbers(company.id, [einzige]).catch(() => []).then((p) => {
        if (!weg) setVorschlag((v) => ({ ...v, baustelle: [einzige, p[0]?.address?.trim()].filter(Boolean).join(', ') }));
      });
    }
    return () => { weg = true; };
  }, [open, company.id, company.addressLine, einzige]);

  const text = angaben[ort] ?? vorschlag[ort] ?? '';
  const geaendert = ort !== 'lager' || Object.keys(angaben).length > 0 || !!wunsch || !!termin;
  function verwerfen() {
    setOrt('lager');
    setAngaben({});
    setWunsch('');
    setTermin('');
    setFehler(null);
  }

  /** Eine Datenbank ohne Bestellungen (die App kann kurz vor ihr draußen sein): markieren wie bisher. */
  async function wieBisher() {
    const anforderungen = zeilen.flatMap((z) => z.anforderungen);
    const posten = zeilen.flatMap((z) => z.posten);
    const a = await alsBestelltMarkieren(anforderungen);
    const p = await lagerPostenBestellt(posten);
    /*
      Erst bestellt, dann der Termin: die Datenbank nimmt ihn nur an einer
      bestellten Zeile an. Und nur an den Zeilen, die DIESER Aufruf bestellt
      hat — was inzwischen jemand anderes bestellt hat, behält seinen (R7-M3).
    */
    if (termin && a.length + p.length > 0) await lieferterminSetzen(a, p, termin);
    const hinweis = nichtAlleGetroffen(a.length + p.length, anforderungen.length + posten.length,
      'Inzwischen von jemand anderem bestellt',
      (rest) => `${a.length + p.length} als bestellt markiert — ${rest} hatte inzwischen jemand anderes bestellt.`);
    if (hinweis) onHinweis(hinweis);
    else toast.success(termin ? `Als bestellt markiert — Liefertermin ${datumAT(termin)}` : 'Als bestellt markiert');
    verwerfen();
    onBestellt();
  }

  async function bestellen() {
    if (ort === 'baustelle' && !text.trim()) {
      setFehler('An welche Baustelle soll geliefert werden?');
      return;
    }
    setLaeuft('bestellen');
    setFehler(null);
    const angabe = { supplierId: haendler.id, zeilen, lieferort: ort, lieferortText: text, wunschtermin: wunsch, liefertermin: termin };
    const inhalt = JSON.stringify(angabe);
    if (vorgang.current?.inhalt !== inhalt) vorgang.current = { inhalt, id: crypto.randomUUID() };
    try {
      const r = await bestellungAnlegen({ vorgang: vorgang.current.id, ...angabe });
      vorgang.current = null;
      if (r.art === 'ohneBeleg') {
        await wieBisher();
      } else if (r.art === 'veraltet') {
        onHinweis('Inzwischen hat jemand an dieser Liste etwas geändert — bestellt ist nichts, die Liste zeigt jetzt den neuen Stand.');
      } else {
        toast.success(`Bestellung ${r.nummer} angelegt`);
        verwerfen();
        onBestellt(r.id);
      }
    } catch (e) {
      setFehler(grundAus(e, 'Die Bestellung konnte nicht angelegt werden.'));
    } finally {
      setLaeuft(null);
    }
  }

  async function pdfLaden() {
    setLaeuft('pdf');
    setFehler(null);
    try {
      await downloadBestellungPdf({
        company,
        grosshaendler: { name: haendler.name, customerNumber: haendler.customerNumber, contactLine: haendler.contactLine },
        zeilen,
        datum: datumAusMs(Date.now()),
        besteller: meinName,
        isoDatum: localDateStr(new Date()),
      });
      toast.success('PDF erstellt');
    } catch (e) {
      setFehler(grundAus(e, 'Das PDF konnte nicht erstellt werden.'));
    } finally {
      setLaeuft(null);
    }
  }

  const mail = haendler.bestellEmail
    ? bestellMail({
        an: haendler.bestellEmail,
        betreff: `Bestellung ${company.name}${haendler.customerNumber ? ` · Kd.-Nr. ${haendler.customerNumber}` : ''}`,
        text: bestellText({
          company, kundennummer: haendler.customerNumber, zeilen, datum: datumAusMs(Date.now()), besteller: meinName,
        }),
      })
    : null;

  return (
    <FormularFenster
      open={open}
      titel="Bestellen"
      art="neu"
      geaendert={geaendert}
      speichert={laeuft === 'bestellen'}
      onSchliessen={onSchliessen}
      onVerwerfen={verwerfen}
    >
      {(abbrechen) => (
        <form className="formular space-y-4" onSubmit={(e) => { e.preventDefault(); if (!laeuft) void bestellen(); }}>
          <p className="text-fliess text-ink">
            {zeilen.length === 1 ? '1 Position' : `${zeilen.length} Positionen`} bei {haendler.name}. „Bestellt“ legt die
            Bestellung mit Nummer an; danach lässt sie sich senden.
          </p>
          <div className="space-y-2">
            <p className="section-label">Lieferung</p>
            <Segmente name="Lieferung" werte={LIEFERORTE} wert={ort} onChange={(o) => { setOrt(o); setFehler(null); }} />
          </div>
          <InputField
            id="bestellen-ort"
            label={ort === 'lager' ? 'Anschrift des Lagers' : ort === 'baustelle' ? 'Baustelle' : 'Wo (freiwillig)'}
            pflicht={ort === 'baustelle'}
            maxLength={300}
            value={text}
            onChange={(e) => setAngaben({ ...angaben, [ort]: e.target.value })}
          />
          <FormGrid>
            <InputField
              id="bestellen-wunsch"
              label="Wunschtermin (freiwillig)"
              type="date"
              min={todayStr()}
              value={wunsch}
              onChange={(e) => setWunsch(e.target.value)}
            />
            <InputField
              id="einkauf-liefertermin"
              label="Erwarteter Liefertermin (freiwillig)"
              type="date"
              min={todayStr()}
              value={termin}
              onChange={(e) => setTermin(e.target.value)}
            />
          </FormGrid>
          <p className="text-meta text-ink-muted">
            Der Wunschtermin steht auf der Bestellung, der erwartete Termin an den Zeilen der Einkaufsliste.
          </p>
          {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}
          <Fensteraktionen
            fest
            about={`Bestellung bei ${haendler.name}`}
            haupt={<Button type="submit" loading={laeuft === 'bestellen'} disabled={zeilen.length === 0}>Bestellt</Button>}
            zweit={<Button variant="secondary" disabled={laeuft === 'bestellen'} onClick={abbrechen}>Abbrechen</Button>}
            weitere={[
              { label: 'PDF ohne Bestellung laden', onSelect: () => void pdfLaden() },
              ...(mail ? [{ label: 'Ohne Bestellung im Mailprogramm öffnen', href: mail.href, onSelect: () => {
                if (mail.gekuerzt) toast.info('Die Liste ist für eine E-Mail zu lang — bitte das PDF anhängen.');
              } }] : []),
            ]}
          />
        </form>
      )}
    </FormularFenster>
  );
}
