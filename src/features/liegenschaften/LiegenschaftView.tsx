import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { canAccess, zusatzrechte } from '@/app/navigation';
import {
  beteiligterAendern,
  beteiligterEntfernen,
  beteiligterZuKunde,
  getLiegenschaft,
  liegenschaftLoeschen,
  listBaustellenDerLiegenschaft,
  listBeteiligte,
  listTops,
  listWartungenDerLiegenschaft,
  topLoeschen,
  zaehleBaustellenDerLiegenschaft,
  zaehleWartungenDerLiegenschaft,
} from '@/lib/db/liegenschaften';
import { listCustomersByIds } from '@/lib/db/customers';
import { darfKundenPflegen } from '@/lib/permissions';
import { useModul } from '@/lib/useModule';
import { todayStr } from '@/lib/time';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import type { Customer, Liegenschaft, LiegenschaftBeteiligter, LiegenschaftTop } from '@/types';
import type { WithId } from '@/lib/db/core';
import PageHeader from '@/components/PageHeader';
import Abschnitt from '@/components/Abschnitt';
import Angaben from '@/components/Angaben';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Nachladen from '@/components/Nachladen';
import ConfirmDialog from '@/components/ConfirmDialog';
import { type RowMenuItem } from '@/components/RowMenu';
import LeerMitSchritt from '@/features/customers/LeerMitSchritt';
import { naechsterSchritt, neuFuerMenue } from '@/features/customers/neuFuer';
import AktenHandgriffe from '@/features/customers/AktenHandgriffe';
import AktenKopf from '@/components/AktenKopf';
import AktenBereiche, { AktenAngaben, AktenAngabe } from '@/components/AktenBereiche';
import { List, ListRow } from '@/components/ListRow';
import { SelectField } from '@/components/Field';
import { Zustand } from '@/components/Badge';
import StatusBadge from '@/components/StatusBadge';
import { AdresseLink, MailLink, TelefonLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, SkeletonList, TeilFehler } from '@/components/States';
import ObjektVerlauf from '@/features/verlauf/ObjektVerlauf';
import { verlaufSichtbar } from '@/features/verlauf/verlaufSichtbar';
import { gleichnamigeKunden, rueckfrageText } from '@/features/customers/gleichnamig';
import LiegenschaftFormular from './LiegenschaftFormular';
import TopFormular from './TopFormular';
import BeteiligterFormular from './BeteiligterFormular';
import { ROLLE_TEXT, beteiligterName, giltAm, topText, zeitraumText } from './liegenschaftText';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import { useNachladbar, type Nachladbar } from './useNachladbar';

type Teil<T> = { zustand: 'laedt' } | { zustand: 'fehler' } | { zustand: 'bereit'; daten: T };
const LAEDT = { zustand: 'laedt' } as const;

type Fenster =
  | { art: 'liegenschaft' }
  | { art: 'top'; top?: LiegenschaftTop }
  | { art: 'beteiligter'; beteiligter?: LiegenschaftBeteiligter; vorgabeTopId?: string };

/** Die Zeile öffnet ihr Bearbeiten — der Stift sagt es (D2-A8, E74); getippt wird die ganze Zeile. */
const STIFT = <Icon name="pencil" size={16} className="zeile-pfeil" />;

/** Unter einer Liste: die Zahl der geladenen und „Weitere … laden“, bis alle da sind. */
function Rest({ liste, einheit }: { liste: Nachladbar<unknown>; einheit: string }) {
  return (
    <div className="blatt-einzug px-4 empty:hidden">
      {liste.mehrFehler && <TeilFehler was={`Weitere ${einheit}`} mehrzahl />}
      <Nachladen geladen={liste.daten.length} grenze={liste.grenze} gesamt={liste.gesamt} laeuft={liste.laedtMehr}
        einheit={einheit} onMehr={liste.mehr} sucheImBrowser={false} />
    </div>
  );
}

/**
 * DIE AKTE EINER LIEGENSCHAFT (M02c, A09).
 *
 * - „Tops und Beteiligte“: die Wohnungen bzw. Einheiten und wer beteiligt
 *   ist, je mit Rolle — aktuelle oben, ausgezogene unter „Früher“, mit
 *   „Entfernen“ (eine echte Löschung samt der Werte im Journal; von selbst
 *   wird nichts gelöscht).
 * - „Baustellen und Wartungen“: was in diesem Haus gemacht wurde, je Top
 *   filterbar (das Top steht in der Adresse, `?top=`); sie laden nach, bis alle da sind.
 * - „Stammdaten“: Bezeichnung, Anschrift, Notiz und der Änderungsverlauf —
 *   samt dem der Tops und Beteiligten.
 *
 * Pflegen darf, wer Kunden pflegen darf (wie der Server); im
 * Supporteinblick nur lesen. Eine ganze Zeile öffnet ihr Bearbeiten.
 */
export default function LiegenschaftView() {
  const { id } = useParams<{ id: string }>();
  const { user, company, einblick } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const wartungAn = useModul('wartung');
  const [adresse, setAdresse] = useSearchParams();
  const topFilter = adresse.get('top') ?? '';

  const [liegenschaft, setLiegenschaft] = useState<Teil<Liegenschaft | null>>(LAEDT);
  const [tops, setTops] = useState<Teil<LiegenschaftTop[]>>(LAEDT);
  const [beteiligte, setBeteiligte] = useState<Teil<LiegenschaftBeteiligter[]>>(LAEDT);
  const [kunden, setKunden] = useState<Map<string, WithId<Customer>>>(new Map());
  const [versuch, setVersuch] = useState(0);
  /*
    WELCHES FENSTER, UND DAS WIEVIELTE. Beim Schließen bleibt der Gegenstand
    stehen (das Fenster fährt mit ihm hinaus); jedes Öffnen ist ein neues
    (`nr` als Schlüssel) und beginnt beim gespeicherten Stand.
  */
  const [gezeigt, setGezeigt] = useState<{ f: Fenster; nr: number; offen: boolean } | null>(null);
  const fenster = gezeigt?.offen ? gezeigt.f : null;
  const setFenster = (f: Fenster | null) => setGezeigt((alt) => (f ? { f, nr: (alt?.nr ?? 0) + 1, offen: true } : alt && { ...alt, offen: false }));
  const schliessen = () => setFenster(null);
  const [frage, setFrage] = useState<
    | { art: 'liegenschaft' }
    | { art: 'top'; top: LiegenschaftTop }
    | { art: 'beteiligter'; beteiligter: LiegenschaftBeteiligter }
    | null
  >(null);
  const [dublette, setDublette] = useState<{ beteiligter: LiegenschaftBeteiligter; gleiche: WithId<Customer>[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const companyId = user?.companyId;
  const heute = todayStr();
  const neuLaden = () => setVersuch((v) => v + 1);

  useEffect(() => {
    if (!companyId || !id) return;
    let weg = false;
    setLiegenschaft(LAEDT);
    setTops(LAEDT);
    setBeteiligte(LAEDT);
    getLiegenschaft(companyId, id)
      .then((l) => { if (!weg) setLiegenschaft({ zustand: 'bereit', daten: l }); })
      .catch(() => { if (!weg) setLiegenschaft({ zustand: 'fehler' }); });
    listTops(companyId, id)
      .then((t) => { if (!weg) setTops({ zustand: 'bereit', daten: t }); })
      .catch(() => { if (!weg) setTops({ zustand: 'fehler' }); });
    void (async () => {
      try {
        const b = await listBeteiligte(companyId, id);
        const ids = [...new Set(b.map((x) => x.customerId).filter((x): x is string => !!x))];
        const k = ids.length > 0 ? await listCustomersByIds(companyId, ids) : [];
        if (weg) return;
        setKunden(new Map(k.map((x) => [x.id, x])));
        setBeteiligte({ zustand: 'bereit', daten: b });
      } catch {
        if (!weg) setBeteiligte({ zustand: 'fehler' });
      }
    })();
    return () => { weg = true; };
  }, [companyId, id, versuch]);

  // Baustellen und Wartungen hängen am Filter — sie laden für sich.
  const wovon = companyId && id ? `${id}|${topFilter}|${versuch}` : null;
  const baustellen = useNachladbar(wovon,
    (max) => listBaustellenDerLiegenschaft(companyId!, id!, topFilter || null, max),
    () => zaehleBaustellenDerLiegenschaft(companyId!, id!, topFilter || null));
  const wartungen = useNachladbar(wartungAn ? wovon : null,
    (max) => listWartungenDerLiegenschaft(companyId!, id!, topFilter || null, max),
    () => zaehleWartungenDerLiegenschaft(companyId!, id!, topFilter || null));

  const topNamen = useMemo(
    () => new Map((tops.zustand === 'bereit' ? tops.daten : []).map((t) => [t.id, t.bezeichnung])),
    [tops],
  );

  if (!user || !companyId) return null;
  const zurueck = { to: '/liegenschaften', text: 'Zu den Liegenschaften' };

  if (liegenschaft.zustand === 'laedt') {
    return (
      <div className="space-y-6">
        <PageHeader title="Liegenschaft" zurueck={zurueck} />
        <SkeletonList rows={4} />
      </div>
    );
  }
  if (liegenschaft.zustand === 'fehler') {
    return (
      <div className="space-y-6">
        <PageHeader title="Liegenschaft" zurueck={zurueck} />
        <ErrorState message="Die Liegenschaft konnte nicht geladen werden." onRetry={neuLaden} />
      </div>
    );
  }
  const l = liegenschaft.daten;
  if (!l) {
    return (
      <div className="space-y-6">
        <PageHeader title="Liegenschaft" zurueck={zurueck} />
        <Card>
          <EmptyState titel="Nicht gefunden">Diese Liegenschaft gibt es nicht (mehr).</EmptyState>
        </Card>
      </div>
    );
  }

  const pflegen = darfKundenPflegen(user) && !einblick;
  const kundenOeffnen = canAccess(user.role, '/customers', company?.modules);
  const baustellenOeffnen = canAccess(user.role, '/admin-projects', company?.modules);
  const topListe = tops.zustand === 'bereit' ? tops.daten : [];
  const alleBeteiligten = beteiligte.zustand === 'bereit' ? beteiligte.daten : [];
  /*
    DREI GRUPPEN, NICHT ZWEI. Wer erst ab einem späteren Tag gilt (der neue
    Mieter ab nächstem Monat), stand unter „Früher“ — als wäre er schon
    ausgezogen. Früher ist nur, wessen „gültig bis“ vorbei ist; alles andere,
    was heute nicht gilt, beginnt erst.
  */
  const aktuelle = alleBeteiligten.filter((b) => giltAm(b, heute));
  const frueher = alleBeteiligten.filter((b) => !!b.gueltigBis && b.gueltigBis < heute);
  const kuenftige = alleBeteiligten.filter((b) => !giltAm(b, heute) && !frueher.includes(b));

  /*
    WEN ANRUFEN: die Beteiligten der ganzen Liegenschaft mit Nummer, nicht
    jeder Mieter — in einem Haus mit vierzig Tops wäre das kein Kontext mehr.
    Mit gewähltem Top kommen seine Beteiligten dazu, zuerst.
  */
  const erreichbar = aktuelle
    .filter((b) => !b.topId || b.topId === topFilter)
    .map((b) => ({ b, name: beteiligterName(b, kunden), telefon: (b.customerId ? kunden.get(b.customerId)?.contactPhone : b.telefon)?.trim() ?? '' }))
    .filter((x) => !!x.telefon)
    .sort((x, y) => Number(!!y.b.topId) - Number(!!x.b.topId))
    .slice(0, 4);

  async function schritt(lauf: () => Promise<void>) {
    setBusy(true);
    setFehler(null);
    try {
      await lauf();
    } catch (err) {
      setFehler(grundAus(err, 'Das ging gerade nicht.'));
    } finally {
      setBusy(false);
    }
  }

  function filtern(top: string) {
    const neu = new URLSearchParams(adresse);
    if (top) neu.set('top', top);
    else neu.delete('top');
    setAdresse(neu, { replace: true, preventScrollReset: true });
  }

  /*
    AUS FREIEN ANGABEN WIRD EIN KUNDE — mit derselben Rückfrage wie in der
    Kundenliste, wenn es den Namen schon gibt: einen vorhandenen übernehmen
    (der Beteiligte zeigt dann auf ihn, die freien Angaben gehen) oder
    trotzdem anlegen.
  */
  const zuKunde = (b: LiegenschaftBeteiligter) => schritt(async () => {
    const gleiche = await gleichnamigeKunden(companyId, b.name ?? '');
    if (gleiche.length > 0) {
      setDublette({ beteiligter: b, gleiche });
      return;
    }
    await beteiligterZuKunde(b.id);
    setFenster(null);
    toast.success(`${b.name ?? 'Der Beteiligte'} ist jetzt Kunde`);
    neuLaden();
  });

  const zeileBeteiligter = (b: LiegenschaftBeteiligter) => {
    const name = beteiligterName(b, kunden);
    const zeitraum = zeitraumText(b, datumAT);
    const unter = <Angaben teile={[
      ROLLE_TEXT[b.rolle],
      b.topId ? topNamen.get(b.topId) ?? 'Top' : 'ganze Liegenschaft',
      ...(b.customerId ? ['Kunde'] : [b.telefon, b.email]),
      zeitraum,
      b.hinweis,
    ]} />;
    if (pflegen) {
      return (
        <ListRow key={b.id} title={name} subtitle={unter} ausgewaehlt={fenster?.art === 'beteiligter' && fenster.beteiligter?.id === b.id}
          onOeffnen={() => setFenster({ art: 'beteiligter', beteiligter: b })}>{STIFT}</ListRow>
      );
    }
    return (
      <ListRow key={b.id} title={name} subtitle={unter}
        {...(b.customerId && kundenOeffnen ? { to: `/customers/${b.customerId}`, pfeil: true } : {})} />
    );
  };

  const topsKarte = (
    <Card id="l-tops" title="Tops" anzahl={tops.zustand === 'bereit' ? tops.daten.length : null}
      action={pflegen ? <NeuKnopf label="Top anlegen" onClick={() => setFenster({ art: 'top' })} /> : undefined}
      buendig>
      {tops.zustand === 'laedt' ? <SkeletonList rows={2} />
        : tops.zustand === 'fehler' ? <TeilFehler was="die Tops" mehrzahl onRetry={neuLaden} />
          : tops.daten.length === 0 ? <EmptyState>Noch kein Top — eine Liegenschaft ohne Wohnungen braucht keine.</EmptyState>
            : (
              <List>
                {tops.daten.map((t) => (
                  <ListRow key={t.id} title={t.bezeichnung}
                    subtitle={(t.lage || t.notiz) && <Angaben teile={[t.lage, t.notiz]} />}
                    zustand={t.aktiv === false ? <Zustand stand="storniert">Inaktiv</Zustand> : undefined}
                    ausgewaehlt={fenster?.art === 'top' && fenster.top?.id === t.id}
                    {...(pflegen ? { onOeffnen: () => setFenster({ art: 'top', top: t }), children: STIFT } : {})} />
                ))}
              </List>
            )}
    </Card>
  );

  const beteiligteKarte = (
    <Card id="l-beteiligte" title="Beteiligte" anzahl={alleBeteiligten.length || undefined}
      action={pflegen ? <NeuKnopf label="Beteiligten eintragen" onClick={() => setFenster({ art: 'beteiligter' })} /> : undefined}
      hint={
        <>
          Jeder Beteiligte hat eine Rolle — Eigentümer, Hausverwaltung, Betreiber, Nutzer bzw. Mieter,
          Auftraggeber, Rechnungsempfänger, Versicherung, Lieferadresse — und ist ein Kunde oder steht
          mit freien Angaben da. Beim Anlegen einer Baustelle werden Rechnungsempfänger, Auftraggeber
          bzw. Hausverwaltung als Kunde vorgeschlagen, wenn sie Kunden sind, und der Nutzer des Tops als
          Ansprechpartner. Wer erst später gilt (gültig ab in der Zukunft), steht unter „Künftig“, wer nicht mehr
          gilt (gültig bis vorbei), unter „Früher“; „Entfernen“
          löscht ihn samt seinen Angaben im Änderungsverlauf. Von selbst wird nichts gelöscht.
        </>
      }
      buendig>
      {beteiligte.zustand === 'laedt' ? <SkeletonList rows={2} />
        : beteiligte.zustand === 'fehler' ? <TeilFehler was="die Beteiligten" mehrzahl onRetry={neuLaden} />
          : alleBeteiligten.length === 0 ? <EmptyState>Noch niemand eingetragen.</EmptyState>
            : (
              <>
                {aktuelle.length > 0 && <List>{aktuelle.map(zeileBeteiligter)}</List>}
                {kuenftige.length > 0 && (
                  <section aria-label="Künftig">
                    <Abschnitt titel="Künftig" anzahl={kuenftige.length}><List>{kuenftige.map(zeileBeteiligter)}</List></Abschnitt>
                  </section>
                )}
                {frueher.length > 0 && (
                  <section aria-label="Früher">
                    <Abschnitt titel="Früher" anzahl={frueher.length}><List>{frueher.map(zeileBeteiligter)}</List></Abschnitt>
                  </section>
                )}
              </>
            )}
    </Card>
  );

  const filterFeld = topListe.length > 0 ? (
    <div className="blatt-einzug px-4 pb-2 pt-3">
      <SelectField id="l-top-filter" label="Top" value={topFilter} onChange={(e) => filtern(e.target.value)}>
        <option value="">Alle Tops</option>
        {topListe.map((t) => <option key={t.id} value={t.id}>{topText(t)}</option>)}
      </SelectField>
    </div>
  ) : null;

  const baustellenKarte = (
    <Card id="l-baustellen" title="Baustellen" anzahl={baustellen.gesamt || undefined} buendig>
      {filterFeld}
      {baustellen.zustand === 'laedt' ? <SkeletonList rows={2} />
        : baustellen.zustand === 'fehler' ? <TeilFehler was="die Baustellen" mehrzahl onRetry={neuLaden} />
          : baustellen.daten.length === 0 ? <EmptyState>{topFilter ? 'Für dieses Top noch keine Baustelle.' : 'Noch keine Baustelle in dieser Liegenschaft.'}</EmptyState>
            : (
              <>
                <List>
                  {baustellen.daten.map((p) => (
                    <ListRow key={p.id} title={p.customerName} nummer={p.projectNumber}
                      subtitle={<Angaben teile={[p.topBezeichnung ?? 'ganze Liegenschaft', p.bezeichnung]} />}
                      zustand={<StatusBadge status={p.status} />}
                      {...(baustellenOeffnen ? { to: `/admin-projects/${p.id}`, pfeil: true } : {})} />
                  ))}
                </List>
                <Rest liste={baustellen} einheit="Baustellen" />
              </>
            )}
    </Card>
  );

  const { haupt, rest } = naechsterSchritt(einblick ? [] : neuFuerMenue(user.role, company?.modules, { liegenschaft: l.id }, navigate, zusatzrechte(user, company)));
  const wartungenKarte = wartungAn ? (
    <Card id="l-wartungen" title="Wartungen" anzahl={wartungen.gesamt || undefined} buendig>
      {wartungen.zustand === 'laedt' ? <SkeletonList rows={1} />
        : wartungen.zustand === 'fehler' ? <TeilFehler was="die Wartungen" mehrzahl onRetry={neuLaden} />
          : wartungen.daten.length === 0 ? <LeerMitSchritt schritte={rest} schritt="Neue Wartung">{topFilter ? 'Für dieses Top keine Wartung.' : 'Keine Wartung in dieser Liegenschaft.'}</LeerMitSchritt>
            : (
              <>
                <List>
                  {wartungen.daten.map((w) => (
                    <ListRow key={w.id} title={w.anlage}
                      subtitle={<Angaben teile={[w.customerName, w.topBezeichnung ?? 'ganze Liegenschaft', `Termin ${datumAT(w.faelligAm)}`]} />}
                      zustand={w.aktiv === false ? <Zustand stand="storniert">Ruht</Zustand> : undefined} />
                  ))}
                </List>
                <Rest liste={wartungen} einheit="Wartungen" />
              </>
            )}
    </Card>
  ) : null;

  const stammdaten = (
    <Card id="l-daten" title="Stammdaten">
      <AktenAngaben>
        <AktenAngabe wort="Bezeichnung">{l.bezeichnung}</AktenAngabe>
        <AktenAngabe wort="Anschrift" breit>{l.anschrift?.trim() ? <AdresseLink adresse={l.anschrift} /> : null}</AktenAngabe>
        <AktenAngabe wort="Notiz" breit>{l.notiz?.trim() ? <span className="whitespace-pre-line">{l.notiz}</span> : null}</AktenAngabe>
      </AktenAngaben>
      {/* Wer was wann geändert hat — an der Liegenschaft, ihren Tops und Beteiligten (M01b). */}
      {verlaufSichtbar(user.role, 'liegenschaft', !!einblick) && (
        <ObjektVerlauf companyId={companyId} objektart="liegenschaft" objektId={l.id}
          top={(t) => topNamen.get(t)} kunde={(k) => kunden.get(k)?.name} />
      )}
    </Card>
  );

  // V3: Baustelle, Angebot, Eingang, Wartung für diese Liegenschaft — Ort und Zuordnung vorbelegt.
  const bearbeiten: RowMenuItem = { label: 'Bearbeiten', onSelect: () => setFenster({ art: 'liegenschaft' }) };
  const menue: RowMenuItem[] = [
    ...rest,
    ...(pflegen ? [{ label: 'Liegenschaft löschen', danger: true, onSelect: () => setFrage({ art: 'liegenschaft' }) }] : []),
  ];

  /** Was das Fenster zeigt oder beim Hinausfahren noch zeigt. */
  const inhalt = gezeigt?.f;
  const offenerBeteiligter = inhalt?.art === 'beteiligter' ? inhalt.beteiligter : undefined;
  const offenesTop = inhalt?.art === 'top' ? inhalt.top : undefined;

  return (
    <div className="akten-seite">
      {/* Der Kopf jeder Akte (V11): der nächste Schritt gefüllt, „Bearbeiten“ daneben, Seltenes im ⋯. */}
      <AktenKopf
        hilfeZu="Liegenschaftsakte"
        zurueck={zurueck.to}
        zurueckText={zurueck.text}
        title={l.bezeichnung}
        ueber={`Liegenschaft ${l.bezeichnung}`}
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{l.anschrift || 'ohne Anschrift'}</span>
            <Zustand stand={l.aktiv === false ? 'storniert' : 'gut'}>{l.aktiv === false ? 'Inaktiv' : 'Aktiv'}</Zustand>
          </span>
        }
        // Wen anrufen, steht bei den Beteiligten: eine Liegenschaft hat selbst keine Nummer, nur ihren Ort.
        kontakt={l.anschrift?.trim() ? <AktenHandgriffe adresse={l.anschrift} /> : undefined}
        action={haupt ? <Button onClick={haupt.onSelect}>{haupt.label}</Button>
          : pflegen && <Button onClick={bearbeiten.onSelect}>{bearbeiten.label}</Button>}
        zweit={pflegen && haupt ? bearbeiten : null}
        weitere={menue}
      />
      {fehler && <ErrorState message={fehler} />}

      <AktenBereiche kennung="liegenschaft" kontext={<>
        {/* Wie in Kunden- und Baustellenakte (D2-B1): was man in jedem Bereich braucht — wohin, wen anrufen, was zu wissen ist. */}
        <Card title="Anschrift">{l.anschrift?.trim() ? <p><AdresseLink adresse={l.anschrift} /></p>
          : <p className="text-meta text-ink-muted">nicht hinterlegt</p>}</Card>
        {erreichbar.length > 0 && <Card title="Erreichbar"><AktenAngaben>
          {erreichbar.map(({ b, name, telefon }) => <AktenAngabe key={b.id} wort={b.topId ? `${ROLLE_TEXT[b.rolle]}, ${topNamen.get(b.topId) ?? 'Top'}` : ROLLE_TEXT[b.rolle]}>
            <span className="block">{name}</span><TelefonLink nummer={telefon} name={name} />
          </AktenAngabe>)}
        </AktenAngaben></Card>}
        {l.notiz?.trim() && <Card title="Notiz"><p className="akten-notiz whitespace-pre-line">{l.notiz}</p></Card>}
      </>} bereiche={[
        { id: 'tops', titel: 'Tops und Beteiligte', sprungziele: ['l-tops', 'l-beteiligte'],
          inhalt: <div className="akten-spalte">{topsKarte}{beteiligteKarte}</div> },
        { id: 'arbeiten', titel: wartungenKarte ? 'Baustellen und Wartungen' : 'Baustellen', sprungziele: ['l-baustellen', 'l-wartungen'],
          inhalt: <div className="akten-spalte">{baustellenKarte}{wartungenKarte}</div> },
        { id: 'daten', titel: 'Stammdaten', sprungziele: ['l-daten'], inhalt: stammdaten },
      ]} />

      {inhalt?.art === 'liegenschaft' && (
        <LiegenschaftFormular key={gezeigt?.nr} offen={!!fenster} companyId={companyId} liegenschaft={l}
          onSchliessen={schliessen} onGespeichert={neuLaden} />
      )}
      {inhalt?.art === 'top' && (
        <TopFormular key={gezeigt?.nr} offen={!!fenster} companyId={companyId} liegenschaftId={l.id} top={offenesTop}
          onSchliessen={schliessen} onGespeichert={neuLaden}
          onBeteiligter={() => setFenster({ art: 'beteiligter', vorgabeTopId: offenesTop?.id })}
          onLoeschen={() => offenesTop && setFrage({ art: 'top', top: offenesTop })} />
      )}
      {inhalt?.art === 'beteiligter' && (
        <BeteiligterFormular key={gezeigt?.nr} offen={!!fenster} companyId={companyId} liegenschaftId={l.id} tops={topListe}
          titel={offenerBeteiligter ? beteiligterName(offenerBeteiligter, kunden) : 'Beteiligten eintragen'}
          kontakt={offenerBeteiligter && <BeteiligterKontakt b={offenerBeteiligter} kunden={kunden} kundenOeffnen={kundenOeffnen} />}
          beteiligter={offenerBeteiligter} vorgabeTopId={inhalt.vorgabeTopId} macht={busy}
          onSchliessen={schliessen} onGespeichert={neuLaden}
          onZuKunde={() => offenerBeteiligter && void zuKunde(offenerBeteiligter)}
          onEntfernen={() => offenerBeteiligter && setFrage({ art: 'beteiligter', beteiligter: offenerBeteiligter })} />
      )}

      <ConfirmDialog
        open={frage?.art === 'beteiligter'}
        title="Beteiligten entfernen?"
        message={frage?.art === 'beteiligter'
          ? `${beteiligterName(frage.beteiligter, kunden)} (${ROLLE_TEXT[frage.beteiligter.rolle]}) wird aus dieser Liegenschaft gelöscht.${frage.beteiligter.customerId ? ' Der Kunde selbst bleibt.' : ' Name, Telefon und E-Mail gehen auch aus dem Änderungsverlauf — dort bleibt nur, wer wann eingetragen und entfernt hat.'}`
          : ''}
        confirmLabel="Entfernen"
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          if (frage?.art !== 'beteiligter') return;
          await beteiligterEntfernen(frage.beteiligter.id);
          setFrage(null);
          setFenster(null);
          toast.success('Beteiligter entfernt');
          neuLaden();
        }}
      />

      <ConfirmDialog
        open={frage?.art === 'top'}
        title="Top löschen?"
        message={frage?.art === 'top'
          ? `${frage.top.bezeichnung} wird gelöscht, mit den Beteiligten dieses Tops. Ist ihm eine Baustelle, Wartung, ein Eingang oder ein Angebot zugeordnet, bleibt es — dann auf inaktiv setzen.`
          : ''}
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          if (frage?.art !== 'top') return;
          await topLoeschen(frage.top.id);
          setFrage(null);
          setFenster(null);
          toast.success(`${frage.top.bezeichnung} gelöscht`);
          neuLaden();
        }}
      />

      <ConfirmDialog
        open={frage?.art === 'liegenschaft'}
        title="Liegenschaft löschen?"
        message={`${l.bezeichnung} wird gelöscht, mit allen Tops und Beteiligten. Sind ihr Baustellen, Wartungen, Eingänge oder Angebote zugeordnet, bleibt sie — dann auf inaktiv setzen.`}
        onCancel={() => setFrage(null)}
        onConfirm={async () => {
          await liegenschaftLoeschen(l.id);
          setFrage(null);
          toast.success(`${l.bezeichnung} gelöscht`);
          navigate('/liegenschaften');
        }}
      />

      <ConfirmDialog
        open={dublette !== null}
        title="Gleicher Name — trotzdem anlegen?"
        message={dublette ? rueckfrageText(dublette.beteiligter.name?.trim() ?? '', dublette.gleiche, 'sonst unten den vorhandenen für diesen Beteiligten übernehmen') : ''}
        confirmLabel="Trotzdem anlegen"
        confirmTone="primary"
        onCancel={() => setDublette(null)}
        onConfirm={async () => {
          if (!dublette) return;
          const b = dublette.beteiligter;
          await beteiligterZuKunde(b.id);
          setDublette(null);
          setFenster(null);
          toast.success(`${b.name ?? 'Der Beteiligte'} ist jetzt Kunde`);
          neuLaden();
        }}
      >
        <ul className="flex flex-col gap-2">
          {(dublette?.gleiche ?? []).slice(0, 10).map((k) => (
            <li key={k.id}>
              <Button
                variant="secondary"
                onClick={() => void schritt(async () => {
                  if (!dublette) return;
                  // Der vorhandene Kunde trägt seine Daten selbst — die freien Angaben gehen.
                  await beteiligterAendern(dublette.beteiligter.id, { customerId: k.id, name: null, telefon: null, email: null });
                  setDublette(null);
                  setFenster(null);
                  toast.success(`Beteiligt ist jetzt ${k.name}`);
                  neuLaden();
                })}
                aria-label={`${k.name} (${k.address?.trim() || 'ohne Adresse'}) übernehmen`}
              >
                {k.name} ({k.address?.trim() || 'ohne Adresse'}) übernehmen
              </Button>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}

/** Wie man den Beteiligten erreicht — über dem Formular, damit „anrufen“ nicht erst ein Bearbeiten ist. */
function BeteiligterKontakt({ b, kunden, kundenOeffnen }: {
  b: LiegenschaftBeteiligter; kunden: ReadonlyMap<string, Customer>; kundenOeffnen: boolean;
}) {
  if (b.customerId) {
    const k = kunden.get(b.customerId);
    return (
      <p className="flex flex-wrap items-center gap-x-3 text-fliess">
        {kundenOeffnen ? <Link to={`/customers/${b.customerId}`} className="link">Kundenakte {k?.name ?? ''}</Link> : k?.name}
        <TelefonLink nummer={k?.contactPhone} name={k?.contactName} />
      </p>
    );
  }
  if (!b.telefon && !b.email) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-fliess">
      <TelefonLink nummer={b.telefon ?? undefined} name={b.name ?? undefined} />
      <MailLink adresse={b.email ?? undefined} />
    </p>
  );
}
