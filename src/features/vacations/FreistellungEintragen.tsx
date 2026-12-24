import { useEffect, useState, type FormEvent } from 'react';
import type { AppUser, Company, Freistellung } from '@/types';
import { freistellungEintragen, listFreistellungenVon } from '@/lib/db/freistellungen';
import {
  ARZTBESUCH,
  BEZAHLTE_FREISTELLUNG,
  KUERZUNG_AB_VORGABE,
  anlaesseDesBetriebs,
  anlassVon,
  istTeilung,
  kalendertage,
  pflegeStand,
  tageUeberKontingent,
  warnungen,
  type FreistellungArt,
  type FreistellungFuerRegeln,
} from '@shared/freistellung';
import { darfUnbezahltEntscheiden, darfUrlaubEntscheiden } from '@/lib/permissions';
import { arbeitszeitAm, fmtDauer, todayStr, uebertragsRegel, urlaubsTage } from '@/lib/time';
import { useFormularEntwurf } from '@/lib/formularEntwurf';
import { grundAus } from '@/lib/fehlerGrund';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import InfoHint from '@/components/InfoHint';
import Schalter from '@/components/Schalter';
import { CheckboxField, FormGrid, InputField, SelectField } from '@/components/Field';
import { ErrorState } from '@/components/States';
import { Warnung } from '@/components/Badge';
import { useToast } from '@/components/Toast';
import { leseDauer } from './freistellungText';
import { KuerzungTeil, UeberKontingentWahl } from './FreistellungTeile';
import { ergebnis, kuerzungLesen, kuerzungVorschlag, type Kuerzungszeile } from './freistellungKuerzung';

type Art = FreistellungArt | 'arztbesuch';

interface Eingabe {
  wer: string;
  art: Art;
  anlass: string;
  ereignis: string;
  von: string;
  bis: string;
  stundenweise: boolean;
  zeitVon: string;
  zeitBis: string;
  kind: boolean;
  zusatz: boolean;
  notiz: string;
  geprueft: boolean;
  angerechnet: string;
  anrechnungGrund: string;
  ueberWahl?: 'urlaub' | 'sonderurlaub';
  ueberGrund: string;
  /** Geänderte Kürzung samt dem Zeitraum, für den sie galt: ein anderer Zeitraum rechnet neu. */
  kuerzung?: { fuer: string; zeilen: Kuerzungszeile[] };
}

const leer = (): Eingabe => ({
  wer: '', art: 'dienstverhinderung', anlass: '', ereignis: todayStr(), von: todayStr(), bis: todayStr(),
  stundenweise: false, zeitVon: '08:00', zeitBis: '10:00', kind: false, zusatz: false, notiz: '',
  geprueft: false, angerechnet: '', anrechnungGrund: '', ueberGrund: '',
});

/**
 * SONDERURLAUB FÜR JEMANDEN EINTRAGEN (Durchsicht 23.11.2026, Z-9).
 *
 * Wer nach einem Todesfall anruft, stellt keinen Antrag in der App. Das Büro
 * trägt ein, und der Eintrag gilt sofort: Anlegen und Bestätigen sind ein
 * Schritt. Deshalb stehen hier auch die Entscheidungen des Bestätigens
 * (Nachweis, Kontingent, Kürzung), mit denselben Bausteinen wie in der
 * Liste. Für sich selbst geht es nicht; das lehnt auch die Datenbank ab.
 */
export default function FreistellungEintragen({ user, company, leute, onEingetragen }: {
  user: { uid: string; companyId: string; role: AppUser['role'] };
  company: Company | null | undefined;
  leute: AppUser[];
  onEingetragen: () => void;
}) {
  const toast = useToast();
  const [offen, setOffen] = useState(false);
  const { wert: w, setzen, geaendert, verwerfen } = useFormularEntwurf<Eingabe>('freistellung-eintragen', leer());
  const setze = (neu: Partial<Eingabe>) => setzen((alt) => ({ ...alt, ...neu }));
  const [bisher, setBisher] = useState<Freistellung[] | 'laedt' | 'fehler'>([]);
  const [versuch, setVersuch] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);

  // Kontingent, Teilung und Pflegewoche zählen, was die Person schon hatte.
  useEffect(() => {
    if (!offen || !w.wer) { setBisher([]); return; }
    let weg = false;
    setBisher('laedt');
    listFreistellungenVon(user.companyId, [w.wer])
      .then((f) => { if (!weg) setBisher(f); })
      .catch(() => { if (!weg) setBisher('fehler'); });
    return () => { weg = true; };
  }, [offen, w.wer, user.companyId, versuch]);

  // Auch deaktivierte Konten: bezahlt freigestellt in der Kündigungsfrist meldet sich niemand mehr an.
  const wahl = leute
    .filter((u) => u.uid !== user.uid)
    .sort((a, b) => Number(a.active === false) - Number(b.active === false) || a.name.localeCompare(b.name, 'de'));
  const person = leute.find((u) => u.uid === w.wer);
  const anlaesse = [...anlaesseDesBetriebs(company?.freistellungAnlaesse), BEZAHLTE_FREISTELLUNG];

  const arzt = w.art === 'arztbesuch';
  const sonder = w.art === 'dienstverhinderung';
  const pflege = w.art === 'pflegefreistellung';
  const unbezahlt = w.art === 'unbezahlt';
  const gewaehlt = sonder ? anlassVon(w.anlass, anlaesse) : undefined;
  const gewaehrt = gewaehlt?.regel === 'gewaehrt';
  const stundenErlaubt = pflege || gewaehrt || gewaehlt?.regel === 'notwendigeZeit';
  const mitStunden = arzt || (stundenErlaubt && w.stundenweise);
  const bis = mitStunden ? w.von : w.bis;
  const nachweisVerlangt = company?.arztbesuchNachweis !== false;

  const andere = Array.isArray(bisher) ? bisher : [];
  const alsAntrag: FreistellungFuerRegeln = {
    id: '', userId: w.wer, art: arzt ? 'dienstverhinderung' : w.art as FreistellungArt,
    anlass: arzt ? ARZTBESUCH : sonder ? w.anlass || null : null,
    ereignisDatum: arzt || gewaehrt ? w.von : sonder ? w.ereignis : null,
    von: w.von, bis, zeitVon: mitStunden ? w.zeitVon : null, zeitBis: mitStunden ? w.zeitBis : null, status: 'Beantragt',
  };
  const tageVon = (f: FreistellungFuerRegeln) => (person ? urlaubsTage(person, f.von, f.bis).length : 0);
  const hinweise = person && sonder && w.anlass ? warnungen(alsAntrag, andere, anlaesse, tageVon) : [];
  const ueber = person && sonder ? tageUeberKontingent(alsAntrag, andere, anlaesse, tageVon) : 0;
  const begruendungNoetig = sonder && !!w.anlass && istTeilung(alsAntrag, andere) && !gewaehlt?.todesfall;
  const pflegeRest = pflege && person
    ? pflegeStand(andere, arbeitszeitAm(person, w.von).weeklyTargetHours, person.eintritt ?? person.appStartDate, w.von)
    : null;

  const kuerzungFuer = `${w.wer}|${w.von}|${bis}`;
  const kuerzung = unbezahlt && person && bis >= w.von && kalendertage(w.von, bis) >= (company?.kuerzungAbTagen ?? KUERZUNG_AB_VORGABE)
    ? (w.kuerzung?.fuer === kuerzungFuer
      ? w.kuerzung.zeilen
      : kuerzungVorschlag(person, w.von, bis, uebertragsRegel(company).jahresbeginn))
    : [];

  /** Was vor dem Absenden fehlt — die Datenbank prüft dasselbe noch einmal. */
  function fehlt(): string | null {
    if (!person) return 'Bitte einen Mitarbeiter wählen.';
    if (sonder && !gewaehlt) return 'Bitte den Anlass wählen.';
    if (bis < w.von) return 'Das Ende liegt vor dem Beginn.';
    if (mitStunden && !(w.zeitBis > w.zeitVon)) return 'Das Ende liegt vor dem Beginn.';
    if (begruendungNoetig && w.notiz.trim().length < 3) return 'Zu diesem Anlass gibt es schon einen Eintrag. Bitte begründen, warum geteilt wird.';
    if (arzt && nachweisVerlangt && !w.geprueft) return 'Der Betrieb verlangt für Arztbesuche eine Bestätigung — bitte „Arztbestätigung geprüft“ anhaken.';
    if (arzt && w.angerechnet.trim() && leseDauer(w.angerechnet) === null) return 'Die angerechnete Zeit bitte als Stunden:Minuten angeben, etwa 1:30.';
    if (ueber > 0 && !w.ueberWahl) return 'Bitte wählen, wie die Tage über dem Kontingent gebucht werden.';
    if (ueber > 0 && w.ueberWahl === 'sonderurlaub' && w.ueberGrund.trim().length < 3) {
      return 'Bitte begründen, warum die Tage über dem Kontingent als Sonderurlaub gelten.';
    }
    return null;
  }

  async function eintragen(e: FormEvent) {
    e.preventDefault();
    const k = kuerzungLesen(kuerzung);
    const grund = fehlt() ?? (typeof k === 'string' ? k : null);
    setFehler(grund);
    if (grund || typeof k === 'string' || !person) return;
    setSendet(true);
    try {
      const r = await freistellungEintragen({
        userId: person.uid,
        art: alsAntrag.art,
        anlass: alsAntrag.anlass,
        ereignisDatum: alsAntrag.ereignisDatum,
        von: w.von,
        bis,
        zeitVon: alsAntrag.zeitVon,
        zeitBis: alsAntrag.zeitBis,
        kindUnter12: pflege && w.kind,
        zusatzwoche: pflege && w.kind && w.zusatz,
        notiz: w.notiz.trim() || undefined,
        nachweisGeprueft: !unbezahlt && !gewaehrt && w.geprueft,
        kuerzung: k,
        ueberKontingent: ueber > 0 ? w.ueberWahl : null,
        ueberGrund: ueber > 0 && w.ueberWahl === 'sonderurlaub' ? w.ueberGrund.trim() : undefined,
        angerechnetMin: arzt && w.angerechnet.trim() ? leseDauer(w.angerechnet) : null,
        anrechnungGrund: arzt && w.angerechnet.trim() ? w.anrechnungGrund.trim() : undefined,
      });
      toast.success(`${person.name}: ${arzt ? `${fmtDauer(Number(r.angerechnet ?? 0))} angerechnet` : ergebnis(r)}`);
      verwerfen();
      setOffen(false);
      onEingetragen();
    } catch (err) {
      setFehler(grundAus(err, 'Der Eintrag konnte nicht gespeichert werden.'));
    } finally {
      setSendet(false);
    }
  }

  return (
    <>
      <Button variant="secondary" onClick={() => { setFehler(null); setOffen(true); }}>Für jemanden eintragen</Button>
      <FormularFenster
        open={offen} titel="Für jemanden eintragen" art="neu" geaendert={geaendert} speichert={sendet}
        onSchliessen={() => setOffen(false)} onVerwerfen={() => { verwerfen(); setFehler(null); }}
      >
        {(abbrechen) => (
          <form onSubmit={eintragen} className="formular space-y-4" aria-label="Für jemanden eintragen">
            <FormGrid>
              <SelectField
                id="fuer-wer" label="Mitarbeiter" value={w.wer} pflicht
                onChange={(e) => setze({ wer: e.target.value, ueberWahl: undefined })}
              >
                <option value="">— wählen —</option>
                {wahl.map((u) => <option key={u.uid} value={u.uid}>{u.name}{u.active === false ? ' (deaktiviert)' : ''}</option>)}
              </SelectField>
              <SelectField
                id="fuer-art" label="Art" value={w.art}
                onChange={(e) => setze({ art: e.target.value as Art, stundenweise: false, geprueft: false, ueberWahl: undefined })}
              >
                <option value="dienstverhinderung">Sonderurlaub (Hochzeit, Todesfall, Umzug …)</option>
                <option value="arztbesuch">Arztbesuch</option>
                <option value="pflegefreistellung">Pflegefreistellung</option>
                {darfUnbezahltEntscheiden(user.role) && <option value="unbezahlt">Unbezahlter Urlaub</option>}
              </SelectField>
            </FormGrid>

            {sonder && (
              <FormGrid>
                <SelectField
                  id="fuer-anlass" label="Anlass" value={w.anlass} pflicht
                  onChange={(e) => setze({ anlass: e.target.value, stundenweise: false, ueberWahl: undefined })}
                >
                  <option value="">— bitte wählen —</option>
                  {anlaesse.map((a) => (
                    <option key={a.schluessel} value={a.schluessel}>
                      {a.name}{a.tage !== null ? ` (${a.tage} ${a.tage === 1 ? 'Arbeitstag' : 'Arbeitstage'})` : a.regel === 'gewaehrt' ? '' : ' (die notwendige Zeit)'}
                    </option>
                  ))}
                </SelectField>
                {!gewaehrt && (
                  <InputField
                    id="fuer-ereignis" label="Tag des Ereignisses" type="date" pflicht required
                    value={w.ereignis} onChange={(e) => setze({ ereignis: e.target.value })}
                  />
                )}
              </FormGrid>
            )}

            {stundenErlaubt && (
              <Schalter
                id="fuer-stunden" label="Nur einige Stunden (an einem Tag)"
                an={w.stundenweise} onChange={(an) => setze({ stundenweise: an })}
              />
            )}

            <FormGrid>
              <InputField
                id="fuer-von" label={mitStunden ? 'Tag' : 'Von'} type="date" pflicht required value={w.von}
                onChange={(e) => setze({ von: e.target.value, ...(w.bis < e.target.value ? { bis: e.target.value } : {}) })}
              />
              {!mitStunden && (
                <InputField
                  id="fuer-bis" label="Bis (einschließlich)" type="date" pflicht required min={w.von}
                  value={w.bis} onChange={(e) => setze({ bis: e.target.value })}
                />
              )}
            </FormGrid>
            {mitStunden && (
              <FormGrid>
                <InputField
                  id="fuer-zvon" label={arzt ? 'Weg vom Arbeitsort um' : 'Frei von'} type="time" pflicht required
                  value={w.zeitVon} onChange={(e) => setze({ zeitVon: e.target.value })}
                />
                <InputField
                  id="fuer-zbis" label={arzt ? 'Zurück um' : 'Frei bis'} type="time" pflicht required
                  value={w.zeitBis} onChange={(e) => setze({ zeitBis: e.target.value })}
                />
              </FormGrid>
            )}

            {pflege && (
              <>
                <Schalter
                  id="fuer-kind" label="Für ein erkranktes Kind unter 12 Jahren"
                  an={w.kind} onChange={(an) => setze({ kind: an, ...(an ? {} : { zusatz: false }) })}
                />
                {w.kind && pflegeRest?.zusatzwocheMoeglich && (
                  <Schalter
                    id="fuer-zusatz" label="Zweite Woche (die erste ist in diesem Arbeitsjahr verbraucht)"
                    an={w.zusatz} onChange={(an) => setze({ zusatz: an })}
                  />
                )}
                {pflegeRest && Array.isArray(bisher) && (
                  <p className="text-meta text-ink-muted">
                    In diesem Arbeitsjahr noch {fmtDauer(pflegeRest.ersteWocheRestMin)} Pflegefreistellung.
                  </p>
                )}
              </>
            )}

            {arzt && (
              <FormGrid>
                <InputField
                  id="fuer-angerechnet" label="Angerechnet (Std:Min)" tastatur="vorzeichen"
                  hint="Leer: was an diesem Tag zur Sollzeit fehlt."
                  value={w.angerechnet} onChange={(e) => setze({ angerechnet: e.target.value })}
                />
                {w.angerechnet.trim() !== '' && (
                  <InputField
                    id="fuer-angerechnet-grund" label="Grund für die andere Zeit" pflicht
                    value={w.anrechnungGrund} onChange={(e) => setze({ anrechnungGrund: e.target.value })}
                  />
                )}
              </FormGrid>
            )}

            {hinweise.map((h) => (
              <p key={h} className="flex flex-wrap items-center gap-2 text-meta text-ink-muted"><Warnung>Hinweis</Warnung>{h}</p>
            ))}

            {kuerzung.length > 0 && (
              <KuerzungTeil
                id="fuer" von={w.von} bis={bis} zeilen={kuerzung}
                onZeilen={(zeilen) => setze({ kuerzung: { fuer: kuerzungFuer, zeilen } })}
              />
            )}
            {ueber > 0 && (
              <UeberKontingentWahl
                id="fuer" ueber={ueber} wahl={w.ueberWahl} onWahl={(ueberWahl) => setze({ ueberWahl })}
                grund={w.ueberGrund} onGrund={(ueberGrund) => setze({ ueberGrund })}
                urlaubEntscheiden={darfUrlaubEntscheiden(user.role, user.uid, company?.vacationApprovers)}
              />
            )}

            <InputField
              id="fuer-notiz"
              label={begruendungNoetig ? 'Begründung (zweiter Eintrag zum selben Anlass)' : 'Anmerkung (freiwillig, sieht auch die Person)'}
              pflicht={begruendungNoetig}
              value={w.notiz} onChange={(e) => setze({ notiz: e.target.value })}
            />

            {!unbezahlt && !gewaehrt && (
              <div className="flex flex-wrap items-center gap-2">
                <CheckboxField
                  id="fuer-geprueft" label={arzt ? 'Arztbestätigung geprüft' : 'Nachweis geprüft'}
                  checked={w.geprueft} onChange={(e) => setze({ geprueft: e.target.checked })}
                />
                <InfoHint about="Nachweis">
                  Auf Papier oder als Bild gesehen. Es bleibt nur der Vermerk, wer ihn wann geprüft hat
                  {arzt && nachweisVerlangt ? '; für Arztbesuche verlangt der Betrieb die Bestätigung.' : '.'}
                </InfoHint>
              </div>
            )}

            {bisher === 'fehler' && (
              <ErrorState message="Die bisherigen Einträge der Person konnten nicht geladen werden." onRetry={() => setVersuch((v) => v + 1)} />
            )}
            {fehler && <ErrorState message={fehler} />}

            <Fensteraktionen
              fest
              about="Für jemanden eintragen"
              zweit={<Button type="button" variant="secondary" onClick={abbrechen}>Abbrechen</Button>}
              // Ohne die bisherigen Einträge ist das Kontingent nicht bekannt; die Wahl dazu fehlte dann im Formular.
              haupt={<Button type="submit" loading={sendet} disabled={!Array.isArray(bisher)}>Eintragen</Button>}
            />
          </form>
        )}
      </FormularFenster>
    </>
  );
}
