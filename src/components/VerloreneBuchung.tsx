import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { beiVormerkungFehlgeschlagen } from '@/lib/sync/ausgangsfach';
import { useToast } from '@/components/Toast';
import { warenkorbErgaenzen } from '@/features/orders/warenkorb';
import { anhaengeAusVorgaengen, anhaengeZuruecklegen, nachrichtZuruecklegen } from '@/features/nachrichten/zurueckgelegt';
import { FOTO_TABELLE, SCHEIN_TABELLE } from '@/features/worksheets/vorgemerkt';
import { NACHRICHT_TABELLE } from '@/lib/db/nachrichten';
import { datumAT } from '@/lib/datum';
import { menge } from '@/lib/menge';

/**
 * Sagt Bescheid, wenn eine vorgemerkte Buchung doch nicht durchgekommen ist.
 *
 * WARUM ES DAS BRAUCHT. „Ohne Verbindung gespeichert, wird automatisch
 * gesendet" ist ein Versprechen, das die App dem Monteur im Keller gibt. Das
 * Ausgangsfach hält es fast immer — aber nicht, wenn der Server den Vorgang
 * am Ende ablehnt: eine Richtlinie, die nicht greift, ein inzwischen
 * gesperrtes Konto. Solche Schreibvorgänge sind endgültig verloren, und
 * bisher erfuhr das niemand: der Fehler wurde verschluckt, damit kein
 * unbehandelter Abbruch übrig bleibt.
 *
 * Eine Zeitbuchung, die scheinbar gespeichert wurde und in Wahrheit fehlt,
 * ist genau die Sorte Fehler, wegen der man einer App nicht mehr traut. Die
 * Meldung kann sie nicht retten — aber sie sagt, dass man nachsehen muss.
 *
 * OHNE FRIST: Die Meldung darf nicht wegblinken, bevor jemand
 * sie gelesen hat, und es gibt nichts zu tun ausser nachzusehen. Deshalb ein
 * Hinweis, der stehen bleibt, bis sie bewusst mit „Gelesen“ bestätigt wird (innerhalb dieser Sitzung).
 *
 * EINE QUELLE, SEIT STUFE 9. Bis zum Abbau von Firestore kam derselbe
 * Fehlschlag auch aus dem SDK (`lib/offlineWrite.ts`); diesen Weg gibt es
 * nicht mehr, und die Datei mit ihm. Gehört wird jetzt nur noch das eigene
 * Ausgangsfach.
 */
export default function VerloreneBuchung() {
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    /*
      DER SCHEIN SAGT, WARUM (E49). Bei einer Buchung genügt „nachsehen und
      neu erfassen“. Ein vorgemerkter Schein scheitert fast nur daran, dass
      derselbe Entwurf inzwischen anderswo unterschrieben oder verworfen
      wurde — das steht im Grund des Servers, und ohne ihn wüsste niemand,
      welcher Stand jetzt gilt.
    */
    const melden = ({ tabelle, grund: roh, vorgaenge, gesichert, behalten }: {
      tabelle: string; grund: string; gesichert?: boolean; behalten?: boolean;
      vorgaenge?: readonly { daten: Record<string, unknown>; art?: string; uid?: string; zeile?: string }[];
    }) => {
      const grund = /[.!?]$/.test(roh.trim()) ? roh.trim() : `${roh.trim()}.`;
      /*
        DIE ZEITBUCHUNG MIT TAG UND GRUND (Z4): bisher nur „eine vorgemerkte
        Buchung“ — welcher Tag, warum, stand nirgends, und die Eingabe war
        weg. Jetzt liegt sie als Entwurf unter „Meine Einträge“.
      */
      if (tabelle === 'time_entries') {
        const tag = vorgaenge?.map((v) => v.daten.date).find((d): d is string => typeof d === 'string');
        toast.wichtig(
          `Eine vorgemerkte Zeitbuchung${tag ? ` vom ${datumAT(tag)}` : ''} wurde nicht angenommen: ${grund} ` +
            (gesichert
              ? 'Sie liegt als Entwurf unter Zeiterfassung, „Meine Einträge“ — dort öffnen, korrigieren und neu buchen.'
              : 'Bitte in der Übersicht nachsehen und neu erfassen.'),
        );
        return;
      }
      /*
        DER SCHEIN LIEGT GESICHERT (P-1, Durchsicht 23.11.2026): samt
        Unterschriften unter „Nicht angekommen“ — dort lässt er sich ansehen,
        als PDF ausgeben und wieder aufnehmen. Ließ er sich nicht sichern
        (Gerät voll), bleibt er im Fach und wird weiter versucht.
      */
      if (tabelle === SCHEIN_TABELLE && (gesichert || behalten)) {
        toast.wichtig(
          `Ein vorgemerkter Handwerksschein wurde nicht angenommen: ${grund} ` +
            (gesichert
              ? 'Er liegt samt Unterschriften unter Handwerksscheine, „Nicht angekommen“ — dort ansehen, als PDF ausgeben oder wieder aufnehmen.'
              : 'Er ließ sich auf diesem Gerät nicht sichern und bleibt deshalb unter „Noch nicht gesendet“ liegen — bitte Speicherplatz freigeben.'),
          { label: 'Zu den Scheinen', onClick: () => navigate('/worksheets') },
        );
        return;
      }
      /*
        DIE ANFORDERUNG MIT INHALT UND GRUND (S-5): bisher „eine vorgemerkte
        Buchung“ — welcher Artikel, welche Baustelle, warum, stand nirgends,
        und in der Übersicht fehlte die Position einfach. „Erneut anfordern“
        legt sie wieder in den Warenkorb.
      */
      const anforderung = tabelle === 'material_orders' ? vorgaenge?.[0]?.daten : undefined;
      if (anforderung) {
        const name = String(anforderung.material_name ?? 'Material');
        const anzahl = Number(anforderung.quantity ?? 0);
        const einheit = typeof anforderung.einheit === 'string' && anforderung.einheit ? anforderung.einheit : '';
        const baustelle = typeof anforderung.project_number === 'string' ? anforderung.project_number : '';
        const firma = typeof anforderung.company_id === 'string' ? anforderung.company_id : '';
        const uid = typeof anforderung.user_id === 'string' ? anforderung.user_id : vorgaenge?.[0]?.uid ?? '';
        toast.wichtig(
          `Die vorgemerkte Anforderung „${name}“ (${menge(anzahl, einheit)}` +
            `${baustelle ? `, Baustelle ${baustelle}` : ''}) wurde nicht angenommen: ${grund}`,
          firma && uid
            ? {
              label: 'Erneut anfordern',
              onClick: () => {
                warenkorbErgaenzen(firma, uid, {
                  materialId: typeof anforderung.material_id === 'string' ? anforderung.material_id : '',
                  materialName: name,
                  quantity: anzahl,
                  projectNumber: baustelle,
                  ...(anforderung.is_urgent === true ? { isUrgent: true } : {}),
                  ...(einheit ? { einheit } : {}),
                  // Notiz und Datum hingen an der Anforderung — ohne sie käme sie ärmer zurück, als sie war.
                  ...(typeof anforderung.note === 'string' && anforderung.note ? { note: anforderung.note } : {}),
                  ...(typeof anforderung.gebraucht_bis === 'string' ? { gebrauchtBis: anforderung.gebraucht_bis } : {}),
                });
                navigate('/material');
              },
            }
            : undefined,
        );
        return;
      }
      /*
        DIE NACHRICHT KOMMT ZURÜCK INS EINGABEFELD (S-5): ihr Text liegt im
        Merker des Gesprächs, ihre Anhänge daneben (`zurueckgelegt.ts`) — die
        auf dem Gerät mit ihren Bytes, die schon hochgeladenen als Verweis.
        Die Meldung springt hin.
      */
      if (tabelle === NACHRICHT_TABELLE) {
        const aufruf = vorgaenge?.find((v) => v.art === 'aufruf')?.daten as
          { parameter?: { p_kanal?: string; p_text?: string } } | undefined;
        const kanal = aufruf?.parameter?.p_kanal;
        const uid = vorgaenge?.find((v) => v.uid)?.uid;
        const textZurueck = !!kanal && !!uid && nachrichtZuruecklegen(uid, kanal, String(aufruf?.parameter?.p_text ?? ''));
        const { anhaenge, verloren } = anhaengeAusVorgaengen(vorgaenge ?? []);
        const anhaengeZurueck = !!kanal && !!uid && anhaenge.length > 0;
        if (anhaengeZurueck) {
          void anhaengeZuruecklegen(uid, kanal, anhaenge).catch(() => {
            toast.wichtig('Die Anhänge der abgelehnten Nachricht ließen sich auf diesem Gerät nicht zurücklegen (Speicher voll oder gesperrt) — bitte neu anhängen.');
          });
        }
        const zurueck = textZurueck || anhaengeZurueck;
        const wasZurueck = textZurueck && anhaengeZurueck
          ? 'Text und Anhänge liegen'
          : anhaengeZurueck ? (anhaenge.length === 1 ? 'Der Anhang liegt' : 'Die Anhänge liegen') : 'Der Text liegt';
        const spaeter = anhaengeZurueck && anhaenge.some((a) => !a.inhalt)
          ? ' Schon hochgeladene Anhänge kommen dazu, sobald das Gespräch wieder offen ist (bis zu sieben Tage).'
          : '';
        const fehlt = verloren > 0
          ? ` ${verloren === 1 ? 'Ein Anhang ließ' : `${verloren} Anhänge ließen`} sich nicht zurückholen — bitte neu anhängen.`
          : '';
        toast.wichtig(
          `Eine vorgemerkte Nachricht konnte nicht gesendet werden: ${grund} ` +
            (zurueck
              // Nicht „im Eingabefeld“: ist das Gespräch geschlossen, gibt es keines.
              ? `${wasZurueck} wieder im Gespräch.${spaeter}${fehlt}`
              : 'Bitte im Gespräch nachsehen und neu schreiben.'),
          zurueck ? { label: 'Zum Gespräch', onClick: () => navigate(`/nachrichten/${kanal}`) } : undefined,
        );
        return;
      }
      toast.wichtig(
        tabelle === SCHEIN_TABELLE
          ? `Ein vorgemerkter Handwerksschein konnte nicht gesendet werden: ${grund} Bitte unter Handwerksscheine nachsehen.`
          : tabelle === FOTO_TABELLE
            ? `Ein vorgemerktes Foto konnte nicht hochgeladen werden: ${grund} Der Schein verzeichnet es, die Datei fehlt.`
            : 'Eine vorgemerkte Buchung konnte nicht gesendet werden. Bitte in der Übersicht nachsehen und gegebenenfalls neu erfassen.',
      );
    };
    beiVormerkungFehlgeschlagen(melden);
    return () => beiVormerkungFehlgeschlagen(null);
  }, [toast, navigate]);

  return null;
}
