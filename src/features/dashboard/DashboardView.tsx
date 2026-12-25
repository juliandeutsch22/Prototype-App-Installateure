import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { useModul } from '@/lib/useModule';
import ArbeitstagKarte from '@/features/time/ArbeitstagKarte';
import { localDateStr, todayStr, getISOWeek } from '@/lib/time';
import { tagOrtszeile } from '@/lib/datum';
import { getAustrianHolidayName } from '@shared/feiertage';
import Angaben from '@/components/Angaben';
import {
  fuehrtZeitkonto,
  canProcessOrders,
  isGF,
  isTopLevel,
  canInvoice,
  canEditTime,
  isMitarbeiter,
  einplanbar,
  canWriteWorkSheet,
  darfUrlaubEntscheiden,
  darfEinkaufSehen,
  darfEingangErfassen,
} from '@/lib/permissions';
import { canAccess, zusatzrechte } from '@/app/navigation';
import Card from '@/components/Card';
import Hinweiszeile from '@/components/Hinweiszeile';
import LotZeichnung from '@/components/LotZeichnung';
import PageHeader from '@/components/PageHeader';
import RowMenu from '@/components/RowMenu';
import { SkeletonList, SkeletonMetrics } from '@/components/States';
import { rolleAnzeige } from '@/lib/rolleAnzeige';
import LaufWarnung from './LaufWarnung';
import UrlaubHinweise from '@/features/vacations/UrlaubHinweise';
import WartungHinweis from './WartungHinweis';
import Handlungsbedarf from './start/Handlungsbedarf';
import Kennzahlen, { StandBlatt } from './start/Kennzahlen';
import HeuteEigene from './start/HeuteEigene';
import HeuteLeitung from './start/HeuteLeitung';
import HeuteListe from './start/HeuteListe';
import TermineHeute from './start/TermineHeute';
import { startseite } from './start/aufbau';
import StartseiteAnpassen from './start/StartseiteAnpassen';
import { useStartWahl } from './start/useStartWahl';
import { angeboteneThemen, geltendeKennzahlen, waehlbareKennzahlen } from './start/einrichtung';
import { BEREICH_ARBEITSTAG, BEREICH_TAG, ausgeblendet } from './start/bereiche';
import { grundpfad, ZIEL } from './start/ziele';
import {
  angeboteNachfassen,
  annahmenUeberLink,
  widerrufeUeberLink,
  buchhaltung,
  einsaetzeOhneNetz,
  eingaenge,
  nachrichtenStart,
  einstellungen,
  lager,
  leitung,
  neueScheine,
  persoenlich,
  startRolle,
  team,
  termineHeute,
  type Kontext,
  type StartDaten,
  type StartRolle,
} from './start/laden';
import { listUsers } from '@/lib/db/users';
import { schluessel, useZwischengespeichert } from '@/lib/zwischenspeicher';

/**
 * Zuoberst, was jemanden braucht (V11): beim Monteur der eigene Einsatz, dann
 * „Braucht dich heute“. Daneben — am Schreibtisch rechts, sonst darunter —
 * der Stand und wer wo ist. Diese Spalte entfällt, wenn sie nichts enthält.
 */
const KEINE_DATEN: StartDaten = {};
const KEINE_NAMEN: string[] = [];
const EIGENE_TAGE = 'Deine Tage und Einsätze';

export default function DashboardView() {
  const { user, company, einblick } = useAuth();
  const zeitAn = useModul('zeiterfassung');
  const scheineAn = useModul('scheine');
  const angeboteAn = useModul('angebote');
  // Die Annahme per Link (M02a): ihr Hinweis auf der Startseite der Führung.
  const onlineAnnahmeAn = useModul('angebote.online_annahme');
  // Der Auftragseingang (M02b): die offenen Eingänge für das Büro.
  const eingangAn = useModul('baustellen.auftragseingang');
  const materialAn = useModul('material');
  const rechnungenAn = useModul('rechnungen');
  const wartungAn = useModul('wartung');
  const urlaubAn = useModul('urlaub');
  const einsatzAn = useModul('einsatzplanung');
  const bereitschaftAn = useModul('material.materialbereitschaft');
  // Die Nachrichten (M10/B09): die eigene ungelesene Zahl, für die Führung die Meldungen.
  const nachrichtenAn = useModul('nachrichten');
  // Die Karte „Arbeitstag“ steht nur mit Start/Stopp da — nur dann gibt es sie im Bogen.
  // Mit Start/Stopp ist der Timer am Handy auch der Weg zur Zeit (D7, E90).
  const timerAn = useModul('zeiterfassung.timer');
  // Die Korrekturanträge (M06c): das Büro prüft sie — sie stehen unter „Braucht dich heute“.
  const korrekturAn = useModul('zeiterfassung.korrekturantraege');
  const rolle: StartRolle = user ? startRolle(user.role) : 'monteur';
  const mitZeitkonto = user ? fuehrtZeitkonto(user) : false;
  const heute = todayStr();

  const darf = useMemo(() => {
    const zusatz = zusatzrechte(user, company);
    return (ziel: string) => !!user && canAccess(user.role, grundpfad(ziel), company?.modules, zusatz);
  }, [user, company]);

  /*
    DIE EIGENE EINRICHTUNG (E68). Gewählt wird nur unter dem, was die Rolle
    sehen darf; eine Wahl, die nicht mehr passt (etwa nach einem Rollenwechsel),
    fällt still heraus. Ohne Wahl: die Vorgabe der Rolle, wie bisher.
  */
  const { wahl, laedt: wahlLaedt } = useStartWahl();
  const [anpassen, setAnpassen] = useState(false);
  const waehlbar = useMemo(() => (user ? waehlbareKennzahlen({
    zeitkonto: mitZeitkonto,
    lager: materialAn && canProcessOrders(user.role),
    geld: rechnungenAn && canInvoice(user.role),
    baustellen: isGF(user.role),
    darf,
  }) : []), [user, mitZeitkonto, materialAn, rechnungenAn, darf]);
  const eigeneKennzahlen = useMemo(
    () => (wahl?.kennzahlen ? geltendeKennzahlen(rolle, wahl).filter((k) => waehlbar.includes(k)) : undefined),
    [wahl, rolle, waehlbar],
  );
  const aus = useMemo(() => new Set(wahl?.aus ?? []), [wahl]);
  // Was die gewählten Zahlen an Daten brauchen, das die Rolle sonst nicht lädt.
  const kennzahlenBrauchen = (k: string) => !!eigeneKennzahlen?.includes(k);
  const urlaubEntscheiden = !!user && urlaubAn && darfUrlaubEntscheiden(user.role, user.uid, company?.vacationApprovers);
  /*
    Sonderurlaub bestätigen Büro und Spitze (Plan 10.3) — seit A15
    (24.10.2026) auch ohne das Modul Urlaub: die Pflegefreistellung ist ein
    gesetzlicher Anspruch. Dann führt der Abschnitt auf die eigene Seite.
  */
  const freistellungBestaetigen = !!user && canEditTime(user.role);
  const sonderurlaubZiel = urlaubAn ? undefined : ZIEL.sonderurlaub;
  // Korrekturanträge entscheidet das Büro (`zeit_korrektur_entscheiden`).
  const korrekturenPruefen = !!user && korrekturAn && canEditTime(user.role);

  /*
    ALLE LADEBLÖCKE IN EINER ABFRAGE, ZWISCHENGESPEICHERT (Stufe 3,
    `lib/zwischenspeicher.ts`). Erscheinen tun sie seit Stufe 2 ohnehin
    zusammen; so steht beim zweiten Besuch sofort der letzte Stand da, und im
    Hintergrund wird frisch geholt. Der Schlüssel enthält alles, wovon die
    Blöcke abhängen — ändert sich etwas davon, wird neu geladen wie bisher.

    WELCHER TEIL NICHT KAM — und dass es jemand erfährt. Jeder Block für
    sich: fällt die Buchhaltung aus, sieht der Monteur trotzdem, wo er heute
    hin muss, und die Seite sagt, was fehlt. Eine Startseite, die weniger
    zeigt als sonst, sähe sonst aus wie ein ruhiger Tag.
  */
  const abfrage = useZwischengespeichert<{ data: StartDaten; nichtGeladen: string[] }>({
    queryKey: user
      ? schluessel('startseite', user, heute, { user, company, einblick: !!einblick, mitZeitkonto, materialAn, bereitschaftAn, scheineAn, angeboteAn, onlineAnnahmeAn, eingangAn, rechnungenAn, wartungAn, einsatzAn, urlaubEntscheiden, freistellungBestaetigen, korrekturenPruefen, nachrichtenAn, eigeneKennzahlen })
      : ['startseite'],
    // Erst mit der eigenen Wahl (E68): sonst liefe die Abfrage einmal für die Vorgabe und gleich noch einmal.
    // Ohne Netz kommt die Wahl nicht; auf ihr Scheitern zu warten, verdoppelte die Zeit bis zum gemerkten Einsatz (P-8).
    enabled: !!user && (!wahlLaedt || !navigator.onLine),
    queryFn: async () => {
      if (!user) return { data: {}, nichtGeladen: [] };
      // Die Belegschaft einmal für alle Blöcke dieses Aufbaus.
      let belegschaft: ReturnType<typeof listUsers> | null = null;
      const k: Kontext = {
        user, company, heute: todayStr(),
        belegschaft: () => (belegschaft ??= listUsers(user.companyId)),
      };
      const r = startRolle(user.role);
      const bloecke: [string, () => Promise<Partial<StartDaten>>][] = [];
      // Wer eingeplant wird, bekommt sein „Heute“ — auch der Chef ohne Zeitkonto, wenn der Betrieb ihn einplant (V12).
      if (mitZeitkonto || isMitarbeiter(user.role) || einplanbar(user, company)) {
        bloecke.push([EIGENE_TAGE, () => persoenlich(k, {
          material: materialAn,
          scheine: scheineAn && r === 'monteur',
          // Saldo und Resturlaub: beim Monteur die Vorgabe, sonst nur, wer sie selbst gewählt hat (E68).
          kennzahlen: r === 'monteur' || kennzahlenBrauchen('saldo') || kennzahlenBrauchen('urlaub'),
          // Nach dem Alter, nicht nach der Rolle (A8, 24.10.2026): auch ein Bürolehrling ist jugendlich.
          jugendschutz: true,
        })]);
      }
      if (materialAn && canProcessOrders(user.role)) {
        const lagerSelbst = r === 'verwaltung' || r === 'leitung';
        bloecke.push(['Anforderungen und Lager', () => lager(k, {
          posten: lagerSelbst && darfEinkaufSehen(user),
          // Die knappen Artikel auch für die Projektleitung, wenn sie sie oben haben will (E68).
          bestand: lagerSelbst || kennzahlenBrauchen('knapp'),
        })]);
      }
      if (canInvoice(user.role) && (rechnungenAn || scheineAn)) {
        bloecke.push(['Rechnungen und Scheine', () => buchhaltung(k, {
          rechnungen: rechnungenAn, scheine: scheineAn,
          // Zeitbuchungen sind dem Support verschlossen — im Einblick wird nicht gefragt (P-9).
          ohneBuchung: scheineAn && canEditTime(user.role) && !einblick,
        })]);
      }
      if (canEditTime(user.role) || urlaubEntscheiden) {
        bloecke.push(['Die Mannschaft', () => team(k, {
          luecken: canEditTime(user.role), urlaub: urlaubEntscheiden, freistellungen: freistellungBestaetigen,
          korrekturen: korrekturenPruefen,
        })]);
      }
      if (isGF(user.role) && onlineAnnahmeAn) {
        bloecke.push(['Angebote über den Annahme-Link', () => annahmenUeberLink()]);
      } else if (user.role === 'Buchhaltung' && onlineAnnahmeAn) {
        // K-4: Widerrufe sieht auch, wer Angebote liest und abrechnet.
        bloecke.push(['Widerrufe über den Annahme-Link', () => widerrufeUeberLink()]);
      }
      // A-16: abgelaufene und ablaufende Bindefristen, liegen gebliebene Entwürfe. Dem Support sind Angebote verschlossen.
      if (isGF(user.role) && angeboteAn && !einblick) {
        bloecke.push(['Angebote zum Nachfassen', () => angeboteNachfassen(k)]);
      }
      /*
        V9: wer keine Rechnungen schreibt, aber Scheine prüft und ablegt
        (Projektleitung, Verwaltung), erfährt, was neu unterschrieben wurde.
      */
      if (scheineAn && !canInvoice(user.role) && (user.role === 'Projektleiter' || user.role === 'Verwaltung')) {
        bloecke.push(['Neue Scheine', () => neueScheine()]);
      }
      if (eingangAn && darfEingangErfassen(user.role)) {
        bloecke.push(['Auftragseingang', () => eingaenge(k)]);
      }
      // Nicht im Einblick des Supports: private Gespräche und Meldungen bleiben ihm verschlossen.
      if (nachrichtenAn && !einblick) {
        bloecke.push(['Nachrichten', () => nachrichtenStart(k, { meldungen: isTopLevel(user.role) })]);
      }
      if (isGF(user.role)) {
        bloecke.push(['Baustellen und Einsätze', () => leitung(k, {
          einsatzplanung: einsatzAn, wartung: wartungAn, budget: true,
          // Die Materialbereitschaft (M04b) sieht nur der Betrieb selbst, nicht der Support.
          material: materialAn && bereitschaftAn && !einblick,
        })]);
      }
      // Termine gehören zur Einsatzplanung (Plan 10.4) — jede Rolle kann Teilnehmer sein.
      if (einsatzAn) {
        bloecke.push(['Deine Termine', () => termineHeute(k)]);
      }
      if (isTopLevel(user.role)) {
        bloecke.push(['Einstellungen', () => einstellungen(k, {
          rechnungen: rechnungenAn, konten: true, personen: true, firma: true,
          // Der Papierkorb über der Frist (M01d) — nur die Spitze leert ihn.
          papierkorb: { angebote: angeboteAn, scheine: scheineAn },
        })]);
      } else if (r === 'buchhaltung' && rechnungenAn) {
        // Den Basiszinssatz pflegt die Buchhaltung selbst (Paket 2, 03.10.2026).
        bloecke.push(['Einstellungen', () => einstellungen(k, { rechnungen: true, konten: false, personen: false })]);
      }

      const data: StartDaten = {};
      const nichtGeladen: string[] = [];
      const ergebnisse = await Promise.allSettled(bloecke.map(([, lauf]) => Promise.resolve().then(lauf)));
      for (const [i, e] of ergebnisse.entries()) {
        const name = bloecke[i][0];
        if (e.status === 'fulfilled') {
          Object.assign(data, e.value);
          continue;
        }
        const gemerkt = name === EIGENE_TAGE ? await einsaetzeOhneNetz(k, e.reason) : {};
        Object.assign(data, gemerkt);
        nichtGeladen.push(gemerkt.heuteEigene ? 'Deine Tage' : name);
      }
      return { data, nichtGeladen };
    },
  });
  // Feste leere Werte: ein neues `{}` je Zeichnen rechnete die Seite jedes Mal neu.
  const data = abfrage.data?.data ?? KEINE_DATEN;
  const nichtGeladen = abfrage.data?.nichtGeladen ?? KEINE_NAMEN;

  const seite = useMemo(
    () => startseite(data, { rolle, heute, jetzt: Date.now(), darf, urlaubEntscheiden, freistellungBestaetigen, sonderurlaubZiel, ich: user?.uid, kennzahlen: eigeneKennzahlen, aus }),
    [data, rolle, heute, darf, urlaubEntscheiden, freistellungBestaetigen, sonderurlaubZiel, user?.uid, eigeneKennzahlen, aus],
  );

  if (!user) return null;

  const kopf = (() => {
    const d = new Date();
    return {
      datum: tagOrtszeile(localDateStr(d)),
      kw: getISOWeek(d).week,
      feiertag: getAustrianHolidayName(d),
    };
  })();

  /*
    Bis zum ersten Stand — beim zweiten Besuch steht der letzte sofort da. Beim
    ersten Aufbau wartet die Seite auch auf die eigene Wahl (E68), sonst stünden
    kurz die Zahlen der Vorgabe da und sprängen um. Steht schon ein Stand da,
    wartet sie nie darauf: ohne Netz hinge sonst die ganze Startseite an ihrer
    Einrichtung.
  */
  const nochAmLaden = abfrage.isPending || (wahlLaedt && !abfrage.data);
  const tagZeigen = !ausgeblendet(wahl, BEREICH_TAG);
  const eigene = data.heuteEigene ?? [];
  const termine = data.termineHeute ?? [];
  const planVerweis = darf('/my-schedule');
  const scheinVerweis = scheineAn && canWriteWorkSheet(user.role);

  const vorname = user.name.trim().split(/\s+/)[0];
  const monteurMitEinsatz = rolle === 'monteur' && eigene.length > 0 && tagZeigen;
  const eigenerEinsatz = (
    <>
      {eigene.length > 0 && (
        <HeuteEigene
          einsaetze={eigene}
          letzteBuchung={data.letzteBuchung}
          materialAn={materialAn}
          scheinVerweis={scheinVerweis}
          planVerweis={planVerweis}
          titel="Dein Einsatz heute"
          standOhneNetz={data.standOhneNetz}
          // Läuft gerade ein Versuch, wird er nicht abgebrochen: ohne Netz dauert er, und es käme nie einer zu Ende.
          onErneut={() => void abfrage.refetch({ cancelRefetch: false })}
          // Wer vor allem plant, hat seine Einsätze als Zeilen daneben.
          kompakt={rolle !== 'monteur'}
          zeitAn={zeitAn}
          // Mit Start/Stopp trägt am Handy die Karte „Arbeitstag“ den Weg zur Zeit — nur wenn sie auch dasteht (E68).
          timerAn={timerAn && !ausgeblendet(wahl, BEREICH_ARBEITSTAG)}
          // Im Einblick des Supports kein Thread: er schriebe sonst im Namen des Betriebs (wie in der Akte).
          wege={{ material: darf('/material'), nachricht: !einblick && darf('/nachrichten') }}
        />
      )}
    </>
  );
  const stand = seite.kennzahlen.some((k) => !k.leer) ? <Kennzahlen werte={seite.kennzahlen} /> : null;
  // Die Zahlen nach dem, was heute eine Uhrzeit hat, und vor den langen Blättern (eigener Einsatz).
  const tagesKontext = (
    <>
      {tagZeigen && termine.length > 0 && (
        <TermineHeute termine={termine} planVerweis={planVerweis} />
      )}
      {stand}
      {tagZeigen && !monteurMitEinsatz && eigenerEinsatz}
      {tagZeigen && seite.heute?.art === 'liste' && (
        <HeuteListe zusatz={seite.heute.zusatz} zeilen={seite.heute.zeilen} verweis={seite.heute.verweis} />
      )}
    </>
  );
  /*
    „WER IST WO“ ÜBER DIE GANZE BREITE (V11), unter Aufgaben und Stand: eine
    Tagesleiste braucht Platz für zehn Stunden, und in der rechten Spalte
    stand sie als Letztes unter allem anderen.
  */
  const werIstWo = tagZeigen && seite.heute?.art === 'leitung' && (
    <HeuteLeitung
      heute={heute}
      abwesend={data.abwesendHeute ?? []}
      tag={data.heuteBetrieb ?? []}
      plan={data.tagesplan ?? []}
      abwesenheitUnklar={!!data.abwesenheitUnklar}
      onErneut={() => void abfrage.refetch()}
      vorschau={user ? {
        betrieb: user.companyId,
        projekte: data.projekte ?? [],
        namen: data.belegschaftNamen ?? [],
        materialAn,
        baustelleSichtbar: darf('/admin-projects'),
        // Im Einblick des Supports nur lesen — wie in der Planung selbst.
        darfBearbeiten: !einblick && darf(ZIEL.tag(heute)),
      } : undefined}
    />
  );
  const hatKontext = !!stand || (tagZeigen && ((!monteurMitEinsatz && eigene.length > 0) || termine.length > 0 || seite.heute?.art === 'liste'));
  // Auch Ausgeblendetes, das ansteht, ist kein „Heute liegt nichts an“ (E68).
  const hatBedarf = seite.abschnitte.length > 0 || seite.ausgeblendet.length > 0;

  return (
    <div className="start-seite space-y-3 lg:space-y-5" data-geladen={nochAmLaden ? 'nein' : 'ja'}>
      <div className="start-kopf">
        <PageHeader
          // Der Tag gehört über den Titel wie die Woche in der Planung (V11); das Schriftfeld steht hier neben der Arbeit.
          ort={<Angaben teile={[kopf.datum, `KW ${kopf.kw}`]} />}
          title={rolle === 'monteur' ? `Dein Tag${vorname ? `, ${vorname}` : ''}` : 'Heute'}
          /*
            DIE SCHWEBENDE AKTION ENTFÄLLT, WO DAS BLATT SIE TRÄGT (U3,
            Durchsicht 15.11.2026): steht „Dein Einsatz heute“ da, trägt jeder
            Einsatz seinen Zeitknopf — „Zeit erfassen“ schwebte zusätzlich
            darüber. Nur wer das Blatt ausgeblendet hat, behält sie hier.
          */
          action={zeitAn && rolle === 'monteur' && eigene.length > 0 && !monteurMitEinsatz ? (
            <Link
              to="/time"
              state={{ projectNumber: eigene[0].projectNumber, asHelper: eigene[0].asHelper }}
              className={timerAn && !ausgeblendet(wahl, BEREICH_ARBEITSTAG) ? 'start-hauptaktion start-zeit-mit-timer' : 'start-hauptaktion'}
            >
              Zeit erfassen
            </Link>
          ) : undefined}
          /*
            DIE ROLLE NUR IM EINBLICK DES SUPPORTS (D1-T2, D4-T2; G21): für
            alle anderen ist sie jeden Tag dieselbe und steht im Profil und in
            der Seitenleiste. Der Support sieht hier, dass er nur liest — am
            Handy gibt es keine Seitenleiste.
          */
          auskunft={(einblick || kopf.feiertag) && (
            <Angaben teile={[
              einblick && <span className="whitespace-nowrap">{rolleAnzeige(user.role, einblick)}</span>,
              kopf.feiertag && <span className="font-semibold text-warning">{kopf.feiertag}</span>,
            ]} />
          )}
          mehr={einblick ? undefined : (
            <RowMenu about="Startseite" items={[{ label: 'Startseite anpassen …', onSelect: () => setAnpassen(true) }]} />
          )}
          nebenAktion={darf('/assignments/woche') ? (
            // Kontur: ein Weg, der auch in der Leiste steht, ist keine Hauptaktion (V11).
            <Link to="/assignments/woche" className="start-planaktion">Einsatzplanung</Link>
          ) : undefined}
        />
      </div>

      {/* Die Nachtläufe zuerst: ihr Schaden wächst mit der Zeit, statt aufzufallen. */}
      <LaufWarnung />

      {/*
        DER ARBEITSTAG (Timer, 08.11.2026): wer Start/Stopp nutzt, startet und
        beendet den Tag gleich hier — die Baustelle laut heutigem Einsatz ist
        vorgewählt. Nach dem Stopp führt die Karte zu den Abschnitten.
      */}
      {zeitAn && !ausgeblendet(wahl, BEREICH_ARBEITSTAG) && <ArbeitstagKarte aufStart vorschlag={eigene[0]?.projectNumber || undefined} handZeit={eigene[0] ? { projectNumber: eigene[0].projectNumber, asHelper: eigene[0].asHelper } : undefined} />}

      {/* Die Verwaltung vereinbart Wartungstermine; bei der Leitung stehen sie unter „Braucht dich heute“. */}
      {rolle === 'verwaltung' && <WartungHinweis />}

      {/* Ohne Eintrittsdatum lässt sich nicht sagen, welche Tage fehlen — gesagt, nicht verschwiegen. */}
      {mitZeitkonto && data.hatEintritt === false && (
        <Hinweiszeile>
          <p>
            <b>Dein Eintrittsdatum fehlt.</b> Fehlende Tage und Saldo erscheinen, sobald die
            Geschäftsführung es in der Benutzerverwaltung einträgt.
          </p>
        </Hinweiszeile>
      )}

      <UrlaubHinweise hinweise={data.urlaubHinweise ?? []} company={company} onGelesen={() => abfrage.refetch()} />

      {/*
        ALLES AUF EINMAL, WENN ALLE BLÖCKE DA SIND (Analyse 10.10.2026).
        Vorher wuchs die Aufgabenliste Block für Block — gemessen von 4 auf 10
        Themen, bei der Buchhaltung von 1 auf 66 Zeilen —, neue Punkte
        schoben sich dazwischen, und die Kennzahlen kamen nachträglich
        darüber. Jetzt stehen bis dahin Platzhalter in derselben Form;
        scheitert ein Block, sagt es der Hinweis darunter wie bisher.
      */}
      {nochAmLaden ? (
        <div className="start-rahmen">
          <Card>
            <SkeletonList rows={5} />
          </Card>
          <StandBlatt><SkeletonMetrics /></StandBlatt>
        </div>
      ) : (
        <div className="wert-erscheint space-y-6">
          <div className={hatKontext ? 'start-rahmen' : 'start-einspaltig'}>
            <div className="start-arbeit start-breit">
              {monteurMitEinsatz && eigenerEinsatz}
              {hatBedarf ? (
                <Handlungsbedarf abschnitte={seite.abschnitte} zaehlwort={seite.zaehlwort} ausgeblendet={seite.ausgeblendet} />
              ) : nichtGeladen.length > 0 ? (
                /*
                  NICHT ALLES KAM AN — DANN IST NICHTS „ERLEDIGT“. Vorher stand
                  hier auch dann „Heute liegt nichts an“, wenn ein Block nicht
                  geladen war; die Warnung darunter widersprach der Überschrift.
                  Ein fehlender Block ist keine leere Arbeit (Designlinie der
                  Zeichnungen, Regel 5: kein Erfolgsmotiv bei Ladefehlern).
                */
                <section className="start-leer" aria-label="Nicht vollständig geladen">
                  <h2>Aus den geladenen Bereichen steht nichts an.</h2>
                  <p>Nicht alles kam an — der Hinweis unten nennt, was fehlt. Ob dort etwas ansteht, zeigt erst ein neuer Versuch.</p>
                </section>
              ) : monteurMitEinsatz ? (
                /*
                  UNTER DEM EINSATZ HEISST „LEER“ NICHT „NICHTS ZU TUN“ (E82).
                  Direkt unter „Dein Einsatz heute“ stand „Heute liegt nichts
                  an.“ — und widersprach dem Einsatz darüber. Gemeint ist: außer
                  dem Einsatz ist nichts offen.
                */
                <section className="start-leer" aria-label="Sonst ist nichts offen">
                  <LotZeichnung motiv="fertig" art="leer" />
                  <h2>Sonst ist nichts offen.</h2>
                  <p>{leerText(rolle)}</p>
                </section>
              ) : (
                <section className="start-leer" aria-label="Heute liegt nichts an">
                  <LotZeichnung motiv="fertig" art="leer" />
                  <h2>Heute liegt nichts an.</h2>
                  <p>{leerText(rolle)}</p>
                </section>
              )}
            </div>
            {hatKontext && (
              <aside className="start-kontext" aria-label={tagZeigen ? 'Dein Tagesüberblick' : 'Dein Stand'}>{tagesKontext}</aside>
            )}
          </div>
          {werIstWo}
        </div>
      )}

      <StartseiteAnpassen
        open={anpassen}
        onClose={() => setAnpassen(false)}
        rolle={rolle}
        waehlbar={waehlbar}
        arbeitstagMoeglich={zeitAn && timerAn}
        wahl={wahl}
        themen={angeboteneThemen(rolle, { urlaubEntscheiden, korrekturen: korrekturenPruefen })}
      />

      {/* Was nicht kam — unten, nach allem, was geladen wurde. */}
      {nichtGeladen.length > 0 && (
        <Hinweiszeile stufe="warn" role="status">
          <p>
            {/*
              KURZ, ABER MIT DEM KERN (D4-T3): ohne ihn läse sich die kürzere
              Seite als ruhiger Tag.
            */}
            <strong>Nicht geladen: {nichtGeladen.join(', ')}.</strong> Dort kann trotzdem etwas anstehen.{' '}
            {/* Wie in `TeilFehler`: 44 px hoch, ohne der Zeile Höhe zu nehmen. */}
            <button type="button" className="link-hinweis -my-3 inline-flex min-h-touch items-center" onClick={() => void abfrage.refetch()}>
              Erneut versuchen
            </button>
          </p>
        </Hinweiszeile>
      )}
    </div>
  );
}

function leerText(rolle: StartRolle): string {
  switch (rolle) {
    case 'monteur':
      return 'Alle Tage gebucht, kein Schein ohne Zeit, nichts zum Abholen.';
    case 'verwaltung':
      return 'Keine offene Anforderung, nichts überfällig, kein Artikel unter der Mindestmenge.';
    case 'buchhaltung':
      return 'Keine Mahnung fällig, keine Rechnung überfällig, alle Scheine verrechnet, alle Zeiten gebucht.';
    case 'projektleitung':
      return 'Alle Einsätze besetzt, keine Baustelle am Budgetlimit, keine ohne Einsatz.';
    default:
      return 'Keine Entscheidung offen, alle Einsätze besetzt, alle Zeiten gebucht, keine Rechnung überfällig.';
  }
}
