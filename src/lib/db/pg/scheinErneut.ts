/**
 * „UNVERÄNDERT ERNEUT SENDEN“ (K-7, Kanzlei-Recherche 29.11.2026).
 *
 * Das Erneut-Senden ist kein neuer Unterschriftsvorgang, sondern ein neuer
 * Transportversuch. Sein Beweiswert hängt daran, dass (a) Inhalt und
 * Unterschriftsbild genau die sind, die der Kunde gesehen hat, (b) der
 * Zeitpunkt der Unterschrift erhalten bleibt und (c) jede Abweichung
 * erkennbar ist. Deshalb:
 *
 *   - NUR LESEND: gesendet werden die gesicherten Vorgänge, wie sie sind —
 *     kein Formular, keine Bearbeitung.
 *   - MIT DER PRÜFSUMME VOM UNTERSCHREIBEN: die Datenbank rechnet nach und
 *     weist ab, wenn etwas abweicht („bitte neu unterschreiben lassen“).
 *   - Die Gerätezeit der Unterschrift bleibt; „eingegangen am“ setzt der
 *     Server, dazu „erneut gesendet (erster Versuch …, abgelehnt wegen …)“.
 *
 * Ein anderswo unterschriebener oder stornierter Schein wird nicht
 * überschrieben (Grenze E49). Trägt er genau diese Unterschriften, ist er
 * schon angekommen.
 */
import { erneutSendbar, type GesicherterSchein } from '@/lib/scheinSicherung';
import { SCHEIN_TABELLE } from '@/features/worksheets/vorgemerkt';
import type { WorkSheet, WorkSheetUnterschrift } from '@/types';
import type { WithId } from './kern';
import { vorgangOhneEmpfang } from './ohneEmpfang';
import { getWorkSheet, restoreWorkSheetDraft, scheinWartet } from './workSheets';

export type ErneutErgebnis = 'angekommen' | 'vorgemerkt' | 'schon-da';

function gleicheUnterschrift(a?: WorkSheetUnterschrift, b?: WorkSheetUnterschrift): boolean {
  return !!a && !!b && a.name === b.name && Number(a.geraetZeit) === Number(b.geraetZeit);
}

export async function unveraendertErneutSenden(g: GesicherterSchein): Promise<ErneutErgebnis> {
  const plan = erneutSendbar(g);
  if (!plan.ja) throw new Error(plan.grund);
  const parameter = (plan.unterschreiben.daten as { parameter: { p_monteur: WorkSheetUnterschrift; p_kunde: WorkSheetUnterschrift } }).parameter;

  // Ein zweites Mal hinterher geschickt, schiene er doppelt — der erste Versuch liegt noch im Ausgangsfach.
  if (await scheinWartet(g.kennung).catch(() => undefined)) {
    throw new Error('Dieser Schein wartet schon auf diesem Gerät auf Verbindung und geht von selbst hinaus.');
  }
  // Ohne den Stand am Server lässt sich nicht ausschließen, dass er anderswo unterschrieben wurde.
  let server: WithId<WorkSheet> | undefined;
  try {
    server = await getWorkSheet(g.kennung);
  } catch {
    throw new Error('Ohne Verbindung lässt sich nicht prüfen, wie der Schein auf dem Server steht — bitte mit Empfang noch einmal versuchen.');
  }
  if (server?.status === 'Unterschrieben') {
    const u = server.unterschriften;
    if (gleicheUnterschrift(u?.kunde, parameter.p_kunde) && gleicheUnterschrift(u?.monteur, parameter.p_monteur)) return 'schon-da';
    throw new Error('Der Schein ist inzwischen anderswo unterschrieben und wird nicht überschrieben. Der Stand vom Gerät lässt sich ansehen und als PDF ausgeben.');
  }
  if (server?.status === 'Storniert') {
    throw new Error('Der Schein ist inzwischen storniert und wird nicht überschrieben. Der Stand vom Gerät lässt sich ansehen und als PDF ausgeben.');
  }
  if (!server && plan.speichern.length === 0) {
    throw new Error('Vom Schein liegt nur die Unterschrift vor, den Inhalt kennt der Server nicht — er lässt sich nur ansehen.');
  }
  if (server?.status === 'Verworfen') await restoreWorkSheetDraft(g.kennung);

  let vorgemerkt = false;
  for (const v of plan.speichern) {
    // Die Vorgänge, wie sie gesichert wurden — Wort für Wort, nichts neu zusammengesetzt.
    const stand = await vorgangOhneEmpfang({ tabelle: SCHEIN_TABELLE, art: 'aufruf', zeile: g.kennung, daten: v.daten });
    if (stand === 'queued') vorgemerkt = true;
  }
  const ersterVersuch = Math.min(...g.vorgaenge.map((v) => v.angelegt).filter((n) => Number.isFinite(n)));
  const stand = await vorgangOhneEmpfang({
    tabelle: SCHEIN_TABELLE,
    art: 'aufruf',
    zeile: g.kennung,
    daten: {
      funktion: 'schein_unterschreiben',
      parameter: {
        ...parameter,
        p_geraet_pruefsumme: plan.pruefsumme,
        p_erneut: {
          erster_versuch: Number.isFinite(ersterVersuch) ? new Date(ersterVersuch).toISOString() : null,
          abgelehnt_wegen: g.grund,
        },
      },
      geraetPruefsumme: plan.pruefsumme,
    },
  });
  return stand === 'queued' || vorgemerkt ? 'vorgemerkt' : 'angekommen';
}
