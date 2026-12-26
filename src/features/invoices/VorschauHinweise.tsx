import { useMemo } from 'react';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import { List, ListRow } from '@/components/ListRow';
import { euro } from '@/lib/betrag';
import { datumAT, datumKurz } from '@/lib/datum';
import { satzName } from '@/lib/einstufung';
import { menge } from '@/lib/menge';
import { fmtDauer } from '@/lib/time';
import type { RechnungsArt } from '@/types';
import type { MaterialVorschlag } from './ausgegebenesMaterial';
import { stichtagAbweichung } from './assemble';
import type { VorschauStand } from './baustelleZusammenstellen';
import { scheinAbgleich } from './scheinAbgleich';
import type { InvoicePosition } from './totals';
import { wartungsKennung, type WartungVorschlag } from './wartungPosition';

/*
  WAS DIE VORSCHAU ÜBER EINE BAUSTELLE SAGT — über und unter den Positionen,
  auf einer Sammelrechnung je Baustelle (E-F5). Nachgeladen mit dem
  Zusammenstellen: davor gibt es nichts davon zu zeigen.
*/

/** Der Katalogpreis eines Vorschlags — oder dass keiner gepflegt ist. */
const jeEinheit = (v: MaterialVorschlag) => (v.preis > 0 ? `${euro(v.preis)} je ${v.einheit}` : 'kein Preis im Katalog');

/** Auf einer Sammelrechnung steht über den Hinweisen, zu welcher Baustelle sie gehören. */
const Baustelle = ({ nummer }: { nummer?: string }) => (nummer
  ? <div className="mb-2 mt-4"><span className="teil-titel">Baustelle <span className="nr">{nummer}</span></span></div>
  : null);

/** Vor den Positionen: Stichtag, Abgleich der Stunden, Pauschale, Material mit Vorbehalt. */
export function HinweiseDavor({ stand, art, von, bis, laeuft, titel, onNeuBis }: {
  stand: VorschauStand;
  art: RechnungsArt;
  /** Der Leistungszeitraum, wie er im Feld steht. */
  von: string;
  bis: string;
  laeuft: boolean;
  /** Die Nummer der Baustelle, wenn es mehrere gibt. */
  titel?: string;
  onNeuBis: (bis: string) => void;
}) {
  const { pauschalAus, nachAufmass, nachgetragen, schonOhneSchein, materialOhnePreis, ohneBelege } = stand;
  /*
    Der Abgleich hängt an der Vorschau, nicht an der Liste: verglichen wird,
    was DIESE Rechnung nehmen würde, gegen die Scheine derselben Baustelle.

    NICHT BEI DER ANZAHLUNG (Testbericht Runde 6, G17): sie verrechnet keine
    Stunden. „Ein noch nicht verrechneter Schein bestätigt 08:00 Std,
    verrechnet werden 00:00 Std … Meist ist die Zeit noch nicht gebucht“
    stand dort, obwohl die Zeit gebucht war — sie kommt mit der nächsten
    Rechnung.
  */
  const abgleich = useMemo(
    () => (art !== 'anzahlung'
      // Mit Stichtag zählt jede Zeitzeile nach ihrem Tag; Späteres kommt auf die nächste.
      ? scheinAbgleich(stand.projectNumber, stand.entries, stand.scheine, stand.offeneScheine, stand.stichtag ?? undefined)
      : scheinAbgleich('', [], [], new Set<string>())),
    [stand, art],
  );
  /*
    Passt „Leistung bis“ noch zu dem, was die Vorschau enthält? Nur bei
    Regie gefüllt (`belegDaten`); beim verdrehten Zeitraum meldet das schon
    der Hinweis darüber.
  */
  const stichtagFolge = bis && !(von && bis < von) ? stichtagAbweichung(stand.belegDaten, stand.stichtag, bis) : { zuViel: 0, fehlt: 0 };
  const etwas = stichtagFolge.zuViel > 0 || stichtagFolge.fehlt > 0
    || (pauschalAus === null && (abgleich.scheine > 0 || abgleich.ohneSchein.length > 0))
    || pauschalAus !== null || nachgetragen.length > 0 || schonOhneSchein.length > 0 || materialOhnePreis.length > 0 || !!ohneBelege;
  return (
    <>
      {etwas && <Baustelle nummer={titel} />}
      {/*
        „LEISTUNG BIS“ IST DER STICHTAG (23.10.2026). Eine Baustelle über
        Wochen hat nicht für jede Buchung einen Schein; verrechnet wird in
        Etappen. Wer den Tag ändert, bekommt hier das passende neue
        Zusammenstellen angeboten — nicht stillschweigend, weil es eigene
        Änderungen an den Positionen ersetzt. Ohne Klick bleibt es bei der
        Meldung, wie beim verdrehten Zeitraum darüber.
      */}
      {(stichtagFolge.zuViel > 0 || stichtagFolge.fehlt > 0) && (
        <div className="mb-3">
          <Hinweiszeile stufe="warn">
            <p>
              {stichtagFolge.zuViel > 0
                ? `${stichtagFolge.zuViel === 1 ? 'Ein Beleg' : `${stichtagFolge.zuViel} Belege`} (Stunden, Scheine oder Material) in dieser Vorschau ${stichtagFolge.zuViel === 1 ? 'liegt' : 'liegen'} nach dem ${datumAT(bis)}.`
                : `Bis zum ${datumAT(bis)} ${stichtagFolge.fehlt === 1 ? 'ist noch ein Beleg' : `sind noch ${stichtagFolge.fehlt} Belege`} (Stunden, Scheine oder Material) offen, die diese Vorschau nicht enthält.`}{' '}
              Neu zusammengestellt kommt genau das bis zu diesem Tag auf die Rechnung, Späteres
              bleibt für die nächste offen. Eigene Änderungen an den Positionen gehen dabei
              verloren.
            </p>
            <div className="mt-2">
              <Button variant="secondary" loading={laeuft} onClick={() => onNeuBis(bis)}>
                Bis {datumAT(bis)} neu zusammenstellen
              </Button>
            </div>
          </Hinweiszeile>
        </div>
      )}
      {/*
        WAS DER KUNDE UNTERSCHRIEBEN HAT, NEBEN DEM, WAS VERRECHNET WIRD.

        Die Rechnung nimmt alle unverrechneten Stunden der Baustelle; der
        Kunde hat einen Schein über die Zeit BEI IHM in der Hand — ohne
        Anfahrt, ohne Vorbereitung in der Werkstatt. Beides darf
        auseinandergehen, und zwar zu Recht. Nur sagte es niemandem, wenn
        die Rechnung deutlich darüber liegt, und die Reklamation kommt
        erst, wenn sie schon draussen ist.

        GEKAPPT WIRD NICHTS. Die Zahl steht da, entschieden wird im Büro.

        NUR BEI REGIE (Testbericht Runde 5, G11). Bei Pauschale und
        Einheitspreis kommen die Stunden nicht als Zeilen auf die
        Rechnung — „verrechnet werden 27:55 Std … mehr, als der Kunde
        unterschrieben hat“ stand dort über „werden nicht einzeln
        verrechnet“. Ob mehr gearbeitet wurde, zeigt die Nachkalkulation.
      */}
      {pauschalAus === null && (abgleich.scheine > 0 || abgleich.ohneSchein.length > 0) && (
        <div className="mb-3">
          <Hinweiszeile
            offenWeil="Abgleich Scheine gegen Buchungen vor dem Erstellen: die Zahlen je Person und Tag sind die Auskunft selbst (U9)"
            stufe={
              abgleich.auffaellig || abgleich.zuWenig || abgleich.fehlend.length > 0 ||
              abgleich.ohneSchein.length > 0
                ? 'warn'
                : undefined
            }
          >
            <p>
              {abgleich.scheine > 0 && (
              <>
              {abgleich.scheine === 1
                ? 'Ein noch nicht verrechneter Schein bestätigt'
                : `${abgleich.scheine} noch nicht verrechnete Scheine bestätigen`}{' '}
              <strong>{fmtDauer(abgleich.bestaetigtMin)}</strong>, verrechnet werden{' '}
              <strong>{fmtDauer(abgleich.verrechnetMin)}</strong>
              {abgleich.auffaellig ? (
                <>
                  {' '}
                  — <strong>{fmtDauer(abgleich.mehrMin)} mehr, als der Kunde unterschrieben hat.</strong>{' '}
                  Das kann stimmen: Vorfertigung in der Werkstatt und der Weg zum Großhändler
                  zählen auf die Baustelle, stehen aber auf keinem Schein. Nur wird der Kunde
                  danach fragen — besser jetzt als nach dem Versand.
                </>
              ) : abgleich.zuWenig ? (
                <>
                  {' '}
                  — <strong>{fmtDauer(abgleich.wenigerMin)} weniger, als auf noch nicht verrechneten
                  Scheinen unterschrieben ist.</strong>{' '}
                  Meist ist die Zeit noch nicht gebucht: der Nachtrag steht beim Monteur in der
                  Zeiterfassung offen. Gebucht kommt sie auf die nächste Rechnung dieser Baustelle —
                  dann bekommt der Kunde für einen Einsatz zwei.
                </>
              ) : abgleich.fehlend.length > 0 ? (
                ' — aber nicht jede unterschriebene Stunde steht darauf:'
              ) : (
                '.'
              )}
              {/*
                JE PERSON, TAG UND SATZ. Die Summe oben kann stimmen und trotzdem
                einen Verlust verdecken: fehlen die Facharbeiterstunden vom 24.,
                während Helferstunden vom 21. gebucht sind, ist sie gleich —
                und der Kunde hat für die einen unterschrieben, nicht für die
                anderen (Prüflauf 24.09.2026).
              */}
              {abgleich.fehlend.length > 0 && (
                <span className="mt-1 block">
                  {abgleich.fehlend.map((f) => (
                    <span key={`${f.datum}|${f.name}|${f.helfer}`} className="block">
                      {datumKurz(f.datum)} {f.name}, {satzName(f.satz)}: unterschrieben{' '}
                      <strong>{fmtDauer(f.bestaetigtMin)}</strong>, verrechnet{' '}
                      <strong>{fmtDauer(f.verrechnetMin)}</strong>
                      {f.andererSatzMin > 0 &&
                        ` (als ${f.helfer ? 'Facharbeiter' : 'Helfer'} ${fmtDauer(f.andererSatzMin)})`}
                    </span>
                  ))}
                  <span className="mt-1 block">
                    Meist ist die Zeit noch nicht oder zum anderen Satz gebucht. Nachbuchen oder
                    berichtigen, dann die Positionen neu zusammenstellen.
                  </span>
                </span>
              )}
              </>
              )}
              {/*
                GEBUCHT, ABER OHNE UNTERSCHRIEBENEN SCHEIN (Testbericht
                30.09.2026, H2) — je Person, Tag und Satz. Verrechnet
                werden darf das; der Kunde hat es nur nirgends bestätigt.
              */}
              {abgleich.ohneSchein.length > 0 && (
                <span className={`block ${abgleich.scheine > 0 ? 'mt-2' : ''}`}>
                  Gebucht, aber ohne unterschriebenen Schein:
                  {abgleich.ohneSchein.map((o) => (
                    <span key={`${o.datum}|${o.name}|${o.helfer}`} className="block">
                      {/* Die Einstufung der Buchung, beim Lehrling mit Lehrjahr (G16). */}
                      {datumKurz(o.datum)} {o.name}, {satzName(o.satz)}: <strong>{fmtDauer(o.verrechnetMin)}</strong>
                    </span>
                  ))}
                </span>
              )}
            </p>
          </Hinweiszeile>
        </div>
      )}
      {pauschalAus !== null && (
        <div className="mb-3">
          <Hinweiszeile einzelheiten={nachAufmass && art !== 'teil'
            ? <p>{pauschalAus && 'Vorbelegt sind die Mengen des Angebots. '}Stunden und Material der Scheine werden nicht einzeln verrechnet.</p>
            : undefined}>
            <p>
              {nachAufmass
                ? art === 'teil'
                  ? `Einheitspreisbaustelle: die Mengen des bisherigen Aufmaßes bitte eintragen${pauschalAus ? ` — Positionen und Preise aus dem Angebot ${pauschalAus}` : ''}. Die Schlussrechnung zieht diese Teilrechnung ab.`
                  : pauschalAus
                    ? `Einheitspreisbaustelle: Positionen und Einheitspreise kommen aus dem Angebot ${pauschalAus}. Die Mengen bitte nach Aufmaß eintragen.`
                    : 'Einheitspreisbaustelle ohne angenommenes Angebot: Positionen, Mengen nach Aufmaß und Einheitspreise bitte eintragen.'
                : art === 'teil'
                ? 'Pauschalbaustelle: den Teilbetrag legt die Vereinbarung fest — die Schlussrechnung zieht ihn ab.'
                : pauschalAus
                  ? `Pauschalbaustelle: die Positionen kommen aus dem Angebot ${pauschalAus}. Stunden und Material der Scheine sind darin enthalten und werden nicht einzeln verrechnet.`
                  : 'Pauschalbaustelle ohne angenommenes Angebot: den vereinbarten Betrag bitte in der Zeile eintragen. Stunden und Material der Scheine sind darin enthalten.'}
            </p>
          </Hinweiszeile>
        </div>
      )}
      {art === 'anzahlung' && stand.anzahlungOhneAngebot && (
        <div className="mb-3">
          <Hinweiszeile>
            <p>
              Zu dieser Baustelle gibt es kein angenommenes Angebot: den vereinbarten Betrag
              bitte in der Zeile eintragen.
            </p>
          </Hinweiszeile>
        </div>
      )}
      {/*
        EIN SCHEIN IM SCHON ABGERECHNETEN ZEITRAUM (24.10.2026), dessen
        Material jene Rechnung schon trägt — etwa aus dem Lager
        übernommen. Abgezogen wird nichts: ob es zweimal hingehört, weiß
        nur, wer die Baustelle kennt.
      */}
      {nachgetragen.map((n) => (
        <div key={n.scheinId} className="mb-3">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            {n.rechnung} trägt bereits {n.artikel.join(', ')}. Bitte prüfen, ob es hier ein zweites Mal
            hingehört — sonst die Zeile anpassen oder entfernen.
          </p>}>
            <p>Der Schein vom {datumAT(n.datum)} liegt im Zeitraum, den {n.rechnung} schon abgerechnet hat.</p>
          </Hinweiszeile>
        </div>
      ))}
      {/*
        MATERIAL, DAS EINE FRÜHERE RECHNUNG SCHON OHNE SCHEIN TRÄGT
        (Testbericht Runde 6, M4) — gleich welcher Zeitraum. Der Fall aus
        dem Bericht: Teilrechnung mit 6 Pressfittings aus dem Lager, der
        Schein vom 22.10. in der Schlussrechnung brachte 5 noch einmal.
      */}
      {schonOhneSchein.map((n) => (
        <div key={`${n.scheinId}|${n.rechnung}`} className="mb-3">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            Er bringt {n.artikel.map((a) => `${a.name} ${menge(a.aufSchein, a.einheit)}`).join(', ')} —{' '}
            {n.rechnung} trägt davon schon{' '}
            {n.artikel.map((a) => menge(a.aufRechnung, a.einheit)).join(', ')} ohne Schein
            (aus dem Lager übernommen oder von Hand eingesetzt). Bitte prüfen, ob es hier ein zweites Mal
            hingehört — sonst die Zeile anpassen oder entfernen.
          </p>}>
            <p>Material vom Schein vom {datumAT(n.datum)} steht womöglich schon auf {n.rechnung}.</p>
          </Hinweiszeile>
        </div>
      ))}
      {materialOhnePreis.length > 0 && (
        <div className="mb-3">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            {materialOhnePreis.join(', ')}. Preis hier eintragen oder die Zeile entfernen —
            im Lager gepflegt, kommt er beim nächsten Mal von selbst.
          </p>}>
            <p>Ohne Preis im Katalog und deshalb mit € 0,00 eingesetzt: {materialOhnePreis.length === 1 ? '1 Position' : `${materialOhnePreis.length} Positionen`}.</p>
          </Hinweiszeile>
        </div>
      )}
      {ohneBelege && (
        <div className="mb-3">
          <Hinweiszeile>
            <p>
              {ohneBelege} Was verrechnet werden soll — etwa eine vereinbarte Pauschale —, mit
              „Position hinzufügen“ eintragen.
            </p>
          </Hinweiszeile>
        </div>
      )}
    </>
  );
}

/** Nach den Positionen: Wartung, Entwürfe, ausgegebenes Material und was zurückkam. */
export function HinweiseDanach({ stand, positionen, titel, onWartung, onMaterial }: {
  stand: VorschauStand;
  /** Die Zeilen dieser Baustelle — „übernommen“ liest sie, nicht einen zweiten Stand. */
  positionen: readonly InvoicePosition[];
  titel?: string;
  onWartung: (v: WartungVorschlag) => void;
  onMaterial: (v: MaterialVorschlag) => void;
}) {
  const { wartungVorschlaege, entwuerfe, ausgabenFehler, spaeterGetragen, vorschlaege, uebernommen, gutschriften } = stand;
  const etwas = wartungVorschlaege.length > 0 || entwuerfe.length > 0 || ausgabenFehler || spaeterGetragen.length > 0
    || vorschlaege.length > 0 || gutschriften.length > 0;
  return (
    <>
      {etwas && <Baustelle nummer={titel} />}
      {/*
        AUS DER WARTUNG (Testbericht Runde 6, M9): der vereinbarte Preis je
        Wartung als Vorschlag. Übernommen wird auf Klick — ob daneben noch
        Stunden oder Material verrechnet werden, steht im Vertrag, nicht
        hier. Steht die Wartung schon auf einer gültigen Rechnung dieser
        Baustelle, sagt es der Vorschlag. „übernommen“ liest die Zeilen
        der Vorschau (M01e): wer die Zeile entfernt, kann sie wieder
        übernehmen, statt dass der Vorschlag gesperrt bliebe.
      */}
      {wartungVorschlaege.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <div className="mb-2">
            <span className="teil-titel">Aus der Wartung</span>
          </div>
          <List>
            {wartungVorschlaege.map((v) => (
              <ListRow
                key={v.schluessel}
                title={v.label}
                subtitle={<Angaben teile={[
                  'Preis je Wartung laut Vereinbarung',
                  v.am ? `gewartet am ${datumAT(v.am)}` : 'noch nicht als erledigt eingetragen',
                ]} />}
                wert={euro(v.preis)}
              >
                {v.schonAuf ? (
                  <span className="text-meta text-ink-muted">auf {v.schonAuf}</span>
                ) : positionen.some((p) => p.wartungId === wartungsKennung(v)) ? (
                  <span className="text-meta text-ink-muted">übernommen</span>
                ) : (
                  <Button variant="secondary" onClick={() => onWartung(v)}>
                    Übernehmen
                  </Button>
                )}
              </ListRow>
            ))}
          </List>
        </div>
      )}

      {/*
        AUSGEGEBEN, NICHT AUF EINEM SCHEIN (23.10.2026). Was das Lager
        für die Baustelle ausgegeben hat — abgeholt, eingeladen, minus
        Retouren und minus dem, was die Scheine schon tragen. Nur ein
        Vorschlag: übernommen wird auf Klick, zum Katalogpreis, und die
        Zeile bleibt änderbar. Was die Vorschau zeigt, verknüpft die
        Rechnung (M2) — übernommen oder nicht; so kommt nichts zweimal,
        und später Ausgegebenes fällt nicht heraus.
      */}
      {/*
        ENTWÜRFE, DEREN MATERIAL ABGEZOGEN IST (24.10.2026). Es kommt mit
        dem Schein — wird der Entwurf nach dieser Rechnung verworfen,
        fehlt es. Gesagt wird es jetzt, solange es sich noch ändern lässt.
      */}
      {entwuerfe.length > 0 && (
        <div className="mt-4">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            {entwuerfe.length === 1 ? 'Sein' : 'Ihr'} Material
            ({[...new Set(entwuerfe.flatMap((e) => e.artikel))].join(', ')}) ist vom Ausgegebenen
            abgezogen, weil es mit dem Schein kommt. Vor der Rechnung unterschreiben oder verwerfen —
            wird ein Entwurf danach verworfen, fehlt sein Material.
          </p>}>
            <p>
              {entwuerfe.length === 1
                ? `Der Schein vom ${datumAT(entwuerfe[0].datum)} ist noch Entwurf.`
                : `${entwuerfe.length} Scheine dieser Baustelle sind noch Entwurf (${entwuerfe.map((e) => datumAT(e.datum)).join(', ')}).`}
            </p>
          </Hinweiszeile>
        </div>
      )}
      {ausgabenFehler && (
        <div className="mt-4">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            Diese Rechnung verknüpft deshalb kein Material — es bleibt offen und steht im Vorschlag
            der nächsten. Wer es auf dieser haben will, stellt neu zusammen.
          </p>}>
            <p>Was das Lager für diese Baustelle ausgegeben hat, konnte nicht geladen werden.</p>
          </Hinweiszeile>
        </div>
      )}
      {/*
        SPÄTERE SCHEINE TRAGEN AUSGEGEBENES (Testbericht Runde 6, M4): es
        kommt mit ihnen auf die nächste Rechnung und ist hier abgezogen —
        mit Tag und Menge, damit es nachvollziehbar bleibt.
      */}
      {spaeterGetragen.length > 0 && (
        <div className="mt-4">
          <Hinweiszeile>
            <p>
              Nicht vorgeschlagen, weil es ein späterer Schein dieser Baustelle trägt und mit ihm auf die
              nächste Rechnung kommt:{' '}
              {spaeterGetragen.map((v) =>
                `${v.name} ${menge(v.spaeterAbgezogen ?? 0, v.einheit)} (Schein vom ${(v.spaetereScheine ?? [])
                  .map((x) => `${datumAT(x.datum)}: ${menge(x.menge, v.einheit)}`).join(', ')})`).join('; ')}.
            </p>
          </Hinweiszeile>
        </div>
      )}
      {vorschlaege.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <div className="mb-2">
            <span className="teil-titel">Ausgegeben, nicht auf einem Schein</span>
          </div>
          <List>
            {vorschlaege.map((v) => {
              const schon = uebernommen.includes(v.schluessel);
              return (
                <ListRow
                  key={v.schluessel}
                  title={v.name}
                  subtitle={<Angaben teile={[
                    [
                      `ausgegeben ${menge(v.ausgegeben, v.einheit)}`,
                      v.zurueck > 0 ? `zurück ${menge(v.zurueck)}` : '',
                      v.aufScheinen > 0 ? `auf Scheinen ${menge(v.aufScheinen)}` : '',
                      v.spaeterAbgezogen ? `auf späteren Scheinen ${menge(v.spaeterAbgezogen)}` : '',
                    ].filter(Boolean).join(', '),
                    jeEinheit(v),
                  ]} />}
                  wert={menge(v.offen, v.einheit)}
                >
                  {schon ? (
                    <span className="text-meta text-ink-muted">übernommen</span>
                  ) : (
                    <Button variant="secondary" onClick={() => onMaterial(v)}>
                      Übernehmen
                    </Button>
                  )}
                </ListRow>
              );
            })}
          </List>
        </div>
      )}

      {/*
        ZURÜCK, ABER SCHON VERRECHNET (M7, 16.11.2026): eine Retoure nach
        der Rechnung, die die Ware enthielt. Bisher fiel sie aus der
        Vorschau (nur Offenes über null) — der Kunde bekam keine Gutschrift,
        und niemand erfuhr davon. Eine Position mit Minusmenge kennt die
        Rechnung nicht (Menge und Preis sind nie negativ); gemindert wird die
        frühere, mit einer Rechnungskorrektur (G-10). Mit dem Anlegen verknüpft diese Rechnung die
        Retoure (M2) — gesagt wird es hier, beim Zusammenstellen; danach
        bleibt sie an der Rechnung und auf der Startseite stehen (G-10).
      */}
      {gutschriften.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            Der Kunde hat diese Ware schon verrechnet bekommen. An der Rechnung mit der Ware führt
            „Rückgaben nach der Rechnung“ zur Rechnungskorrektur — oder sie wird mit ihm auf dieser
            Rechnung vereinbart (etwa als Nachlass). Nach dem Anlegen steht die Rückgabe weiter an
            der Rechnung mit der Ware und auf der Startseite, bis dort vermerkt ist, wie sie geklärt wurde.
          </p>}>
            <p>Zurückgegeben, aber schon verrechnet.</p>
          </Hinweiszeile>
          <List>
            {gutschriften.map((v) => (
              <ListRow
                key={v.schluessel}
                title={v.name}
                subtitle={<Angaben teile={[`zurück ${menge(v.zurueck, v.einheit)}`, jeEinheit(v)]} />}
                wert={<Angaben teile={[
                  <Nummer key="m">{menge(v.offen, v.einheit)}</Nummer>,
                  v.preis > 0 && <Nummer key="b">{euro(v.offen * v.preis)}</Nummer>,
                ]} />}
              />
            ))}
          </List>
        </div>
      )}
    </>
  );
}
