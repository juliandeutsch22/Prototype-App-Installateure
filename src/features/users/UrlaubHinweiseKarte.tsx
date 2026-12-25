import { useEffect, useRef, useState } from 'react';
import type { AppUser, UrlaubHinweis } from '@/types';
import Angaben from '@/components/Angaben';
import Button from '@/components/Button';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import { FormGrid, InputField, SelectField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { ErrorState, SkeletonList } from '@/components/States';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import { useToast } from '@/components/Toast';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { urlaubHinweisEntfernen, urlaubHinweisNachtragen } from '@/lib/db/urlaubsanspruch';
import { datumAT } from '@/lib/datum';
import { localDateStr, tageWort, todayStr, urlaubsJahrVon, urlaubsStand, urlaubsjahrZeitraum,
  VERJAEHRUNG_JAHRE, type UebertragRegel,
} from '@/lib/time';
import { antragNachUrlaubsjahr } from '@/lib/urlaubsregeln';
import { urlaubsGrundlage } from '@/features/vacations/urlaubsGrundlage';

interface Stand {
  jahr: number;
  jahrgaenge: ReadonlyArray<{ jahr: number; offen: number }>;
  hinweise: UrlaubHinweis[];
}

/** Was zu einem Hinweis festgehalten ist — der Nachweis, falls der Verlust einmal strittig ist. */
function hinweisStand(h: UrlaubHinweis): string {
  const wie = h.anlass === 'ausserhalb' ? 'außerhalb der App erteilt' : 'von Senklot erteilt';
  const gelesen = h.anlass === 'ausserhalb' ? null : h.gelesenAm ? `gelesen am ${datumAT(localDateStr(new Date(h.gelesenAm)))}` : 'noch nicht gelesen';
  return [`am ${datumAT(h.erteiltAm)} ${wie}`, gelesen, h.rechtzeitig ? null : 'zu spät'].filter(Boolean).join(', ');
}

/**
 * OFFENER URLAUB JE URLAUBSJAHR UND DIE HINWEISE DAZU (Z-12) — in der Akte,
 * weil die Beweislast beim Betrieb liegt: wann wurde hingewiesen, und hat
 * die Person es gelesen? Ein Hinweis per Brief oder E-Mail lässt sich
 * nachtragen; sonst verjährte Urlaub nur, wenn Senklot ihn erteilt hat.
 */
export default function UrlaubHinweiseKarte({ person, regel, halbeTage, eintrittFehlt }: {
  person: AppUser;
  regel: UebertragRegel;
  halbeTage: boolean;
  /** Der Betrieb rechnet mit dem Arbeitsjahr, und der Eintritt dieser Person fehlt. */
  eintrittFehlt: boolean;
}) {
  const toast = useToast();
  const heute = todayStr();
  const [stand, setStand] = useState<Stand | 'laedt' | 'fehler'>('laedt');
  const [versuch, setVersuch] = useState(0);
  useBeiAktualisieren(() => setVersuch((v) => v + 1));
  const [nachtrag, setNachtrag] = useState<{ jahr: string; am: string; vermerk: string } | null>(null);
  const [entfernen, setEntfernen] = useState<UrlaubHinweis | null>(null);
  const [grund, setGrund] = useState('');
  // Eine Kennung je Nachtrag: ein zweiter Versuch nach abgerissener Verbindung trägt nicht doppelt ein.
  const kennung = useRef('');

  useEffect(() => {
    let weg = false;
    setStand('laedt');
    urlaubsGrundlage(person, regel)
      .then(({ genehmigt, anpassungen, hinweise, regel: genau }) => {
        if (weg) return;
        const jahr = urlaubsJahrVon(heute, genau.jahresbeginn);
        const posten = genehmigt.flatMap((v) => antragNachUrlaubsjahr(v, person, halbeTage, genau.jahresbeginn));
        setStand({ jahr, hinweise, jahrgaenge: urlaubsStand(person, jahr, posten, genau, anpassungen, heute).jahrgaenge });
      })
      .catch(() => { if (!weg) setStand('fehler'); });
    return () => { weg = true; };
  }, [person, regel, halbeTage, heute, versuch]);

  const zeitraum = typeof stand === 'object' ? urlaubsjahrZeitraum(stand.jahr, regel.jahresbeginn) : null;
  const verjaehrtNach = (jahr: number) => urlaubsjahrZeitraum(jahr + VERJAEHRUNG_JAHRE, regel.jahresbeginn).bis;

  return (
    <Card
      title="Offener Urlaub und Hinweise"
      hint="Offener Urlaub verjährt zwei Jahre nach Ende seines Urlaubsjahres (§ 4 Abs 5 UrlG), aber nur mit rechtzeitigem Hinweis. Senklot weist zu Beginn jedes Urlaubsjahres und noch einmal vor der Verjährung hin; die Person bestätigt mit „Gelesen“. Wer schriftlich oder per E-Mail hingewiesen hat, trägt es hier ein — mit dem Tag, an dem die Person den Hinweis bekommen hat."
    >
      {stand === 'laedt' ? (
        <SkeletonList rows={2} />
      ) : stand === 'fehler' ? (
        <ErrorState message="Der offene Urlaub konnte nicht geladen werden." onRetry={() => setVersuch((v) => v + 1)} />
      ) : (
        <>
          <p className="text-fliess text-ink">
            Laufendes Urlaubsjahr: {datumAT(zeitraum!.von)} bis {datumAT(zeitraum!.bis)}.
            {eintrittFehlt && ' Der Eintritt fehlt — deshalb gilt hier der feste Tag, nicht das Arbeitsjahr.'}
          </p>
          <List>
            {stand.jahrgaenge.filter((g) => g.offen !== 0).map((g) => {
              const h = stand.hinweise.filter((x) => x.urlaubsjahr === g.jahr);
              const bis = verjaehrtNach(g.jahr);
              return (
                <ListRow
                  key={g.jahr}
                  title={`Aus ${g.jahr}: ${tageWort(g.offen)}`}
                  subtitle={
                    <>
                      <Angaben teile={[
                        bis < heute ? 'nicht verjährt, weil kein rechtzeitiger Hinweis festgehalten ist'
                          // Mit einem Hinweis, der zu spät kam, bleibt der Urlaub — dann darf hier kein Ablauf stehen.
                          : g.offen > 0 && (h.length > 0 && h.every((x) => !x.rechtzeitig)
                            ? 'verjährt nicht, der Hinweis kam zu spät'
                            : `verjährt mit Ablauf des ${datumAT(bis)}`),
                        g.jahr < stand.jahr && h.length === 0 && bis >= heute && 'noch kein Hinweis',
                      ]} />
                      {h.map((x) => <span key={x.id} className="mt-1 block text-meta text-ink-muted">Hinweis {hinweisStand(x)}{x.vermerk ? ` — ${x.vermerk}` : ''}</span>)}
                    </>
                  }
                >
                  {h.filter((x) => x.anlass === 'ausserhalb').map((x) => (
                    <LoeschenKnopf key={x.id} label={`Nachgetragenen Hinweis vom ${datumAT(x.erteiltAm)} entfernen`} onClick={() => { setGrund(''); setEntfernen(x); }} />
                  ))}
                </ListRow>
              );
            })}
          </List>
          {stand.jahrgaenge.every((g) => g.offen === 0) && <p className="text-fliess text-ink-muted">Kein offener Urlaub.</p>}
          {stand.jahrgaenge.some((g) => g.offen > 0) && (
            <div className="mt-4">
              <Button
                variant="secondary"
                onClick={() => {
                  kennung.current = crypto.randomUUID();
                  setNachtrag({ jahr: String(stand.jahrgaenge.find((g) => g.offen > 0)!.jahr), am: heute, vermerk: '' });
                }}
              >
                Hinweis eintragen
              </Button>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!nachtrag}
        title="Hinweis eintragen"
        message="Für einen Hinweis außerhalb der App, etwa per Brief oder E-Mail. Er muss zum Verbrauch auffordern und sagen, wann der Urlaub verjährt."
        confirmLabel="Eintragen"
        confirmTone="primary"
        gesperrt={!nachtrag?.am}
        onCancel={() => setNachtrag(null)}
        onConfirm={async () => {
          if (!nachtrag) return;
          const rechtzeitig = await urlaubHinweisNachtragen({
            id: kennung.current, userId: person.uid, urlaubsjahr: Number(nachtrag.jahr), erteiltAm: nachtrag.am, vermerk: nachtrag.vermerk.trim(),
          });
          setNachtrag(null);
          setVersuch((v) => v + 1);
          if (rechtzeitig) toast.success('Hinweis eingetragen');
          else toast.info('Eingetragen. Der Hinweis kam zu spät für die Frist — der Urlaub verjährt damit nicht.');
        }}
      >
        <div className="flex flex-col gap-3">
          <FormGrid>
            <SelectField id="hinweis-jahr" label="Urlaub aus" value={nachtrag?.jahr ?? ''} onChange={(e) => setNachtrag((n) => n && { ...n, jahr: e.target.value })}>
              {typeof stand === 'object' && stand.jahrgaenge.filter((g) => g.offen > 0).map((g) => <option key={g.jahr} value={g.jahr}>{g.jahr}</option>)}
            </SelectField>
            <InputField id="hinweis-am" type="date" label="Erhalten am" pflicht max={heute} value={nachtrag?.am ?? ''} onChange={(e) => setNachtrag((n) => n && { ...n, am: e.target.value })} />
          </FormGrid>
          <InputField id="hinweis-vermerk" label="Vermerk" placeholder="etwa: Brief, übergeben durch das Büro" maxLength={500} value={nachtrag?.vermerk ?? ''} onChange={(e) => setNachtrag((n) => n && { ...n, vermerk: e.target.value })} />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!entfernen}
        title="Nachgetragenen Hinweis entfernen?"
        message={entfernen ? `Hinweis vom ${datumAT(entfernen.erteiltAm)} zum Urlaub aus ${entfernen.urlaubsjahr}. Ohne ihn verjährt der Urlaub nur, wenn ein anderer rechtzeitig war. Er bleibt mit dem Grund in der Datenauskunft.` : undefined}
        confirmLabel="Entfernen"
        onCancel={() => setEntfernen(null)}
        onConfirm={async () => {
          if (!entfernen) return;
          if (grund.trim().length < 3) throw new Error('Bitte einen Grund angeben — mindestens drei Zeichen.');
          await urlaubHinweisEntfernen(entfernen.id, grund.trim());
          setEntfernen(null);
          setVersuch((v) => v + 1);
          toast.success('Hinweis entfernt');
        }}
      >
        <InputField id="hinweis-entfernen-grund" label="Grund" pflicht value={grund} onChange={(e) => setGrund(e.target.value)} />
      </ConfirmDialog>
    </Card>
  );
}
