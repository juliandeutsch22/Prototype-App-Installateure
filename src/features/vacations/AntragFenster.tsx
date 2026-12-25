import type { ReactNode } from 'react';
import type { Freistellung, Vacation } from '@/types';
import BottomSheet from '@/components/BottomSheet';
import { LotVerlauf, type LotPunkt } from '@/components/LotBausteine';
import { datumAT, datumAusMs } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import { ART_NAME, istArztbesuch, type AnlassEinstellung } from '@shared/freistellung';
import { ablehnungVermerk, anrechnungVermerk, freistellungWas, freistellungZeitraum, nachweisVermerk, ueberVermerk } from './freistellungText';
import { tageText, zeitraumText } from './abwesenheitText';

/**
 * EIN ANTRAG MIT SEINEM VERLAUF (Protokoll E8: „Urlaub und Anträge — Antrag
 * mit Lot“). Die Zeile in „Meine Anträge“ sagt den Stand; das Seitenfenster
 * sagt, wie es dazu kam: wann beantragt, wann und von wem entschieden, und
 * ob der Urlaub gerade läuft.
 *
 * NUR, WAS SCHON GELADEN IST. Ein Antrag trägt den Zeitpunkt des Antrags und
 * den der letzten Entscheidung — samt wer und warum. Seit 12.10.2026 (17 G)
 * hält die Datenbank zusätzlich fest, WANN genehmigt bzw. bestätigt wurde;
 * nimmt jemand den Urlaub danach zurück, steht die Genehmigung mit ihrem
 * Tag weiter im Verlauf (wer genehmigt hatte, nennt nur die letzte
 * Entscheidung). Ältere Anträge haben diesen Tag nicht — dann fehlt der
 * Punkt, statt erfunden zu werden.
 *
 * Die Handgriffe im Fenster sind dieselben wie in der Zeile (Zurückziehen,
 * Zurücknehmen, Nachweis) — der Aufrufer reicht sie als `children` herein.
 */

/** Seitenfenster mit Kopf (Zeitraum, Umfang, Stand), Lot und Handgriffen. */
function AntragFenster({
  offen,
  titel,
  zeitraum,
  umfang,
  stand,
  punkte,
  onClose,
  children,
}: {
  offen: boolean;
  titel: string;
  zeitraum: string;
  umfang: ReactNode;
  stand: ReactNode;
  punkte: LotPunkt[];
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <BottomSheet open={offen} onClose={onClose} label={titel} auchBreit titel={titel}>
      <div className="antrag-kopf">
        <p className="antrag-zeitraum">{zeitraum}</p>
        <p className="antrag-umfang">{umfang}</p>
        <div>{stand}</div>
      </div>
      <LotVerlauf name="Verlauf des Antrags" punkte={punkte} />
      {children && <div className="antrag-aktionen">{children}</div>}
    </BottomSheet>
  );
}

/** „am 03.10.2026“ aus einem Zeitpunkt — leer, wo ältere Anträge keinen tragen. */
const am = (ms?: number | null) => (ms ? datumAusMs(ms) : undefined);

/** Entschieden von wem, mit welchem Grund — in einer Zeile. */
const vonUndGrund = (name?: string | null, grund?: string | null) =>
  [name ? `von ${name}` : '', grund ? `„${grund}“` : ''].filter(Boolean).join(' — ') || undefined;

/** Mehrere Angaben zu einem Punkt des Verlaufs: jede ist ein eigener Satzteil und steht in ihrer Zeile. */
function zeilen(...teile: (string | number | false | null | undefined)[]): ReactNode {
  const da = teile.filter(Boolean);
  return da.length ? da.map((t) => <span key={t as string} className="block">{t}</span>) : undefined;
}

/** Urlaub oder Zeitausgleich: Antrag, Entscheidung, die freie Zeit selbst. */
export function UrlaubsantragFenster({
  antrag,
  umfang,
  stand,
  onClose,
  children,
}: {
  antrag: Vacation | null;
  /** Wie in der Zeile („10 Urlaubstage“, „ZA – 04:00 Std (13:00–17:00)“). */
  umfang: ReactNode;
  stand: ReactNode;
  onClose: () => void;
  children?: ReactNode;
}) {
  const v = antrag;
  const punkte: LotPunkt[] = [];
  if (v) {
    const za = v.art === 'Zeitausgleich';
    const heute = todayStr();
    if (v.betriebsurlaubId) {
      // Einen Betriebsurlaub beantragt niemand: er wird für alle eingetragen.
      punkte.push({
        titel: 'Betriebsurlaub eingetragen',
        zeit: am(v.entschiedenAm ?? v.createdAt),
        text: vonUndGrund(v.entschiedenVonName),
      });
    } else {
      punkte.push({ titel: 'Beantragt', zeit: am(v.createdAt), text: v.notiz || undefined });
      if (v.status === 'Beantragt') {
        punkte.push({
          titel: 'Entscheidung offen',
          text: 'Noch nicht entschieden — bitte noch nichts fix buchen.',
          jetzt: true,
        });
      } else {
        /*
          GEKÜRZT (Z1): jede Kürzung nach der Genehmigung als eigener Punkt —
          wann, von wem, warum, und was vorher galt. Eine Rücknahme danach
          steht wie bisher zuletzt.
        */
        const kuerzungen: LotPunkt[] = (v.aenderungen ?? []).map((x) => ({
          titel: 'Gekürzt',
          zeit: am(Date.parse(x.am)),
          text: zeilen(
            vonUndGrund(x.von, x.grund),
            x.vorher && `vorher ${zeitraumText(x.vorher.von, x.vorher.bis)}`,
            x.gestrichen?.length && `gestrichen ${x.gestrichen.map(datumAT).join(', ')}`,
            (x.nachher?.length ?? 0) > 1 && `geteilt in ${x.nachher!.map((t) => zeitraumText(t.von, t.bis)).join(' und ')}`,
          ),
        }));
        if (v.status === 'Storniert' && v.genehmigtAm) {
          punkte.push({ titel: 'Genehmigt', zeit: am(v.genehmigtAm), text: vonUndGrund(v.genehmigtVonName) });
        }
        if (v.status === 'Storniert') punkte.push(...kuerzungen);
        punkte.push({
          titel: v.status,
          zeit: am(v.entschiedenAm),
          text: vonUndGrund(v.entschiedenVonName, v.grund),
        });
        if (v.status !== 'Storniert') punkte.push(...kuerzungen);
      }
    }
    /*
      KRANK IM URLAUB (§ 5 UrlG): welche Tage nicht als Urlaub zählen — am
      Antrag, damit der kürzere Urlaub nicht wie ein Rechenfehler aussieht.
    */
    if (v.krankTage && v.krankTage.length > 0) {
      const zuletzt = v.krankTage.map((k) => k.am ?? '').filter(Boolean).sort().slice(-1)[0];
      punkte.push({
        titel: 'Krankenstand im Urlaub',
        zeit: zuletzt ? am(Date.parse(zuletzt)) : undefined,
        text: `${tageText(v.krankTage.reduce((n, k) => n + (Number(k.anteil) || 0), 0))} nicht als Urlaub gezählt (§ 5 UrlG): ${v.krankTage.map((k) => datumAT(k.tag)).join(', ')}`,
      });
    }
    if (v.status === 'Genehmigt') {
      punkte.push({
        titel: za ? 'Zeitausgleich' : 'Urlaub',
        zeit: zeitraumText(v.von, v.bis),
        text: v.bis < heute ? 'vorbei' : v.von <= heute ? 'läuft' : undefined,
        jetzt: v.von <= heute && v.bis >= heute,
      });
    }
  }
  return (
    <AntragFenster
      offen={!!v}
      titel={v?.art === 'Zeitausgleich' ? 'Antrag auf Zeitausgleich' : 'Urlaubsantrag'}
      zeitraum={v ? zeitraumText(v.von, v.bis) : ''}
      umfang={umfang}
      stand={stand}
      punkte={punkte}
      onClose={onClose}
    >
      {children}
    </AntragFenster>
  );
}

/** Sonderurlaub, Pflegefreistellung, unbezahlter Urlaub: Antrag, Nachweis, Bestätigung. */
export function SonderurlaubFenster({
  antrag,
  anlaesse,
  stand,
  onClose,
  children,
}: {
  antrag: Freistellung | null;
  anlaesse?: AnlassEinstellung | null;
  stand: ReactNode;
  onClose: () => void;
  children?: ReactNode;
}) {
  const f = antrag;
  const punkte: LotPunkt[] = [];
  if (f) {
    const heute = todayStr();
    const ueber = f.status === 'Bestätigt' ? ueberVermerk(f) : null;
    // Beim Arztbesuch: was angerechnet wurde bzw. was aus der Ablehnung wurde (E35).
    const arzt = anrechnungVermerk(f) ?? ablehnungVermerk(f);
    // Vom Büro eingetragen (Z-9): Antrag und Bestätigung sind ein Schritt, beantragt hat die Person nichts.
    punkte.push(f.vomBuero
      ? {
        titel: 'Vom Büro eingetragen', zeit: am(f.createdAt),
        text: zeilen(vonUndGrund(f.bestaetigtVonName), f.notiz, ueber, f.status === 'Bestätigt' && arzt),
      }
      : { titel: 'Beantragt', zeit: am(f.createdAt), text: f.notiz || undefined });
    const vermerk = nachweisVermerk(f);
    if (vermerk) punkte.push({ titel: 'Nachweis geprüft', zeit: am(f.nachweisGeprueftAm), text: vermerk });
    if (f.status === 'Beantragt') {
      punkte.push({
        titel: 'Bestätigung offen',
        text: f.nachweisPfad ? 'Nachweis liegt bei — wird nach der Entscheidung gelöscht.' : undefined,
        jetzt: true,
      });
    } else if (!f.vomBuero || f.status !== 'Bestätigt') {
      if (f.status === 'Storniert' && f.bestaetigtAm && !f.vomBuero) {
        punkte.push({ titel: 'Bestätigt', zeit: am(f.bestaetigtAm), text: vonUndGrund(f.bestaetigtVonName) });
      }
      punkte.push({
        titel: f.status,
        zeit: am(f.entschiedenAm),
        text: zeilen(vonUndGrund(f.entschiedenVonName, f.grund), ueber, arzt),
      });
    }
    if (f.status === 'Bestätigt') {
      punkte.push({
        titel: istArztbesuch(f) ? 'Arztbesuch' : ART_NAME[f.art],
        zeit: freistellungZeitraum(f),
        text: f.bis < heute ? 'vorbei' : f.von <= heute ? 'läuft' : undefined,
        jetzt: f.von <= heute && f.bis >= heute,
      });
    }
  }
  return (
    <AntragFenster
      offen={!!f}
      titel={f && istArztbesuch(f) ? 'Arztbesuch' : 'Antrag auf Sonderurlaub'}
      zeitraum={f ? freistellungZeitraum(f) : ''}
      umfang={f ? freistellungWas(f, anlaesse) : ''}
      stand={stand}
      punkte={punkte}
      onClose={onClose}
    >
      {children}
    </AntragFenster>
  );
}
