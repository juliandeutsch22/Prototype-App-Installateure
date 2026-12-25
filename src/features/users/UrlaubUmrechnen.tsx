import { useEffect, useState } from 'react';
import type { AppUser } from '@/types';
import ConfirmDialog from '@/components/ConfirmDialog';
import { SkeletonList, TeilFehler } from '@/components/States';
import { useToast } from '@/components/Toast';
import ZahlFeld from '@/components/ZahlFeld';
import { Nummer } from '@/components/Angaben';
import { anspruchAnpassen } from '@/lib/db/urlaubsanspruch';
import { urlaubsanspruchAendern } from '@/lib/db/zeitkonto';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { antragNachUrlaubsjahr, tageWort, urlaubsanspruchIm, urlaubsJahrVon, urlaubsStand, type UebertragRegel } from '@/lib/time';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import { plusTage } from '@shared/freistellung';
import { umrechnungsVorschlag } from '@shared/urlaubAliquot';
import { urlaubsGrundlage } from '@/features/vacations/urlaubsGrundlage';
import { anspruchVorWechsel, umrechnungsAnfang, umrechnungsGrund, wechselAm } from './arbeitstageWechsel';

interface Zeile {
  /** Kennung und Ziel: ein Urlaubsjahr zum Anpassen, oder die Urlaubstage pro Jahr ab einem Urlaubsjahr. */
  art: 'anpassung' | 'jahresanspruch';
  jahr: number;
  tage: string;
}

/**
 * DER VORSCHLAG ZUR UMRECHNUNG DES URLAUBS, wenn sich die Zahl der
 * Arbeitstage ändert (Z-10). Bisher blieb der Anspruch in Tagen stehen: 25
 * Tage sind zu fünf Arbeitstagen fünf Wochen, zu dreien mehr als acht.
 *
 * Nichts geschieht von selbst: ohne „Übernehmen“ bleibt jede Zahl, wie sie
 * ist. Übernommen wird über dieselben Wege wie von Hand — Anpassungen des
 * Anspruchs mit Grund und ein Eintrag im Verlauf des Jahresanspruchs.
 */
export default function UrlaubUmrechnen({ person, ab, regel, halbeTage, onSchliessen, onUebernommen }: {
  person: AppUser;
  /** Der Tag, ab dem die neue Arbeitszeit gilt. */
  ab: string | null;
  regel: UebertragRegel;
  halbeTage: boolean;
  onSchliessen: () => void;
  onUebernommen: () => void;
}) {
  const toast = useToast();
  const wechsel = ab ? wechselAm(person, ab) : null;
  const [stand, setStand] = useState<{ offen: number; genehmigtDanach: number } | 'laedt' | 'fehler'>('laedt');
  const [zeilen, setZeilen] = useState<Zeile[]>([]);
  const [versuch, setVersuch] = useState(0);
  const alt = wechsel?.alt;
  const neu = wechsel?.neu;

  useEffect(() => {
    if (!ab || !alt || !neu) return;
    let weg = false;
    setStand('laedt');
    urlaubsGrundlage(person, regel)
      .then(({ genehmigt, anpassungen }) => {
        if (weg) return;
        const beginn = regel.jahresbeginn ?? '01-01';
        // Ein Urlaub über den Stichtag hinweg zählt auf beiden Seiten mit seinen Tagen.
        const posten = genehmigt.flatMap((v) => antragNachUrlaubsjahr(v, person, halbeTage, beginn, plusTage(ab, -1).slice(5)));
        const jahr = urlaubsJahrVon(ab, beginn);
        const s = urlaubsStand(person, jahr, posten.filter((p) => p.von < ab), regel, anpassungen, ab);
        const v = umrechnungsVorschlag({
          ab, beginn, tageAlt: alt, tageNeu: neu, offen: s.jahrgaenge,
          jahresanspruch: anspruchVorWechsel(person, jahr, { alt, neu }).tage,
          folgeanspruch: anspruchVorWechsel(person, jahr + 1, { alt, neu }).tage,
        })!;
        // Was schon übernommen ist, steht nicht noch einmal im Vorschlag — auch nach einem Abbruch auf halbem Weg.
        const angepasst = anpassungen.some((a) => a.grund.startsWith(umrechnungsAnfang(ab)));
        setZeilen([
          ...(angepasst ? [] : v.anpassungen.map((a) => ({ art: 'anpassung' as const, jahr: a.urlaubsjahr, tage: zahlAlsText(a.tage) }))),
          ...(anspruchVorWechsel(person, v.jahresanspruch.ab, { alt, neu }).schonNeu ? []
            : [{ art: 'jahresanspruch' as const, jahr: v.jahresanspruch.ab, tage: zahlAlsText(v.jahresanspruch.tage) }]),
        ]);
        setStand({ offen: s.rest, genehmigtDanach: posten.filter((p) => p.von >= ab).reduce((n, p) => n + p.tage, 0) });
      })
      .catch(() => { if (!weg) setStand('fehler'); });
    return () => { weg = true; };
  }, [person, ab, alt, neu, regel, halbeTage, versuch]);

  if (!ab || !wechsel) return null;

  const gelesen = zeilen.map((z) => ({ ...z, zahl: leseZahl(z.tage, { negativ: z.art === 'anpassung' }) }));
  const falsch = gelesen.some((z) => !!z.zahl.fehler || (z.art === 'jahresanspruch' && !Number.isInteger(z.zahl.wert ?? 0.5)));
  const danach = typeof stand === 'object'
    ? stand.offen + gelesen.filter((z) => z.art === 'anpassung').reduce((n, z) => n + (z.zahl.wert ?? 0), 0)
      // Gilt der neue Jahresanspruch schon im Jahr des Stichtags, ändert auch er, was offen ist.
      + gelesen.filter((z) => z.art === 'jahresanspruch' && z.jahr === urlaubsJahrVon(ab, regel.jahresbeginn))
        .reduce((n, z) => n + (z.zahl.wert ?? 0) - urlaubsanspruchIm(person, z.jahr), 0)
    : 0;

  return (
    <ConfirmDialog
      open
      title={`Urlaub auf ${neu} Arbeitstage umrechnen?`}
      message={`${person.name} arbeitet ab ${datumAT(ab)} an ${neu} statt ${alt} Tagen je Woche. Ein Vorschlag — ohne „Übernehmen“ bleibt der Urlaub, wie er ist.`}
      confirmLabel="Übernehmen"
      confirmTone="primary"
      nurSchliessen={typeof stand === 'object' && zeilen.length === 0}
      gesperrt={typeof stand !== 'object' || falsch}
      onCancel={onSchliessen}
      onConfirm={async () => {
        let rest = zeilen;
        try {
          for (const [i, z] of zeilen.entries()) {
            const wert = gelesen[i].zahl.wert ?? 0;
            if (z.art === 'jahresanspruch') await urlaubsanspruchAendern(person.uid, z.jahr, wert);
            else if (wert !== 0) {
              await anspruchAnpassen({ userId: person.uid, urlaubsjahr: z.jahr, tage: Math.round(wert * 100) / 100, grund: umrechnungsGrund(ab, wechsel) });
            }
            rest = rest.filter((x) => x !== z);
          }
        } catch (e) {
          // Was gespeichert ist, fällt aus der Liste: ein zweiter Versuch passt nicht doppelt an.
          setZeilen(rest);
          throw new Error(grundAus(e, 'Die Umrechnung konnte nicht gespeichert werden.'));
        }
        toast.success('Urlaub umgerechnet');
        onUebernommen();
      }}
    >
      {stand === 'laedt' ? <SkeletonList rows={2} /> : stand === 'fehler' ? (
        <TeilFehler was="Der offene Urlaub" onRetry={() => setVersuch((v) => v + 1)} />
      ) : zeilen.length === 0 ? (
        <p className="text-fliess text-ink">Der Urlaub ist schon umgerechnet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-meta text-ink-muted">
            Offener Urlaub aus der Zeit vor dem Wechsel wird nicht gekürzt; bei mehr Arbeitstagen wird er aufgewertet (OGH 9 ObA 20/14b).
          </p>
          {zeilen.map((z) => (
            <ZahlFeld
              key={`${z.art}-${z.jahr}`} id={`uu-${z.art}-${z.jahr}`} negativ={z.art === 'anpassung'}
              label={z.art === 'anpassung' ? `Urlaubsjahr ${z.jahr}: Tage dazu, mit Minus weniger` : `Urlaubstage pro Jahr ab dem Urlaubsjahr ${z.jahr}`}
              value={z.tage} onChange={(tage) => setZeilen(zeilen.map((x) => (x === z ? { ...x, tage } : x)))}
            />
          ))}
          <p className="text-meta text-ink-muted" data-testid="uu-danach">
            Offen am {datumAT(ab)}: {tageWort(stand.offen)}, danach <span className="text-ink"><Nummer>{tageWort(danach)}</Nummer></span>.
            {stand.genehmigtDanach > 0 && ` Ab dann sind schon ${tageWort(stand.genehmigtDanach)} Urlaub genehmigt; sie zählen, wie sie genehmigt sind.`}
          </p>
        </div>
      )}
    </ConfirmDialog>
  );
}
