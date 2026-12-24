/**
 * Stunden, die auf einem unterschriebenen Schein stehen und sonst nirgends.
 *
 * WARUM DER NACHTRAG IN DER ZEITERFASSUNG NICHT REICHT. Seit dem 08.09.2026
 * trägt der Monteur die Leistungszeit direkt auf dem Schein ein, und die
 * Zeiterfassung erinnert ihn danach daran, sie zu buchen. Dieser Hinweis
 * deckt aber nur SEINE EIGENEN Zeilen ab, und das ist keine Nachlässigkeit,
 * sondern eine Grenze, die so bleiben muss: ein Monteur darf fremde
 * Zeiteinträge weder lesen noch schreiben. In derselben Tabelle stehen
 * Kranken- und Urlaubstage der Kollegen — Gesundheitsdaten nach Art. 9
 * DSGVO. Der Zeilenschutz lässt ihn deshalb nur an die eigenen, und das
 * ist richtig so.
 *
 * DIE LÜCKE, DIE DABEI ENTSTEHT. Ein Schein deckt die ganze Partie ab. Trägt
 * der Monteur die Zeile „Kollege Huber, 07:00–15:30" ein, hat diese Zeile
 * niemanden, der an sie erinnert wird: der Monteur sieht fremde Buchungen
 * nicht, und Huber sieht den Schein nicht, den ein anderer geschrieben hat.
 * Die Stunde steht unterschrieben beim Kunden — und wird nie gebucht.
 *
 * WAS DAS KOSTET, ZWEIMAL. Die Rechnung nimmt ihre Stunden aus den
 * ZEITEINTRÄGEN, nicht vom Schein; der Schein liefert nur das Material. Eine
 * ungebuchte Stunde wird also nie verrechnet — nicht „später korrigiert",
 * sondern nie. Und sie fehlt zugleich in der Arbeitszeitaufzeichnung, die
 * der Betrieb nach § 26 AZG zu führen hat: dort steht dann ein Tag, an dem
 * der Mann nachweislich beim Kunden war und laut Aufzeichnung nicht
 * gearbeitet hat.
 *
 * DESHALB EINE BÜROSICHT. Das Büro darf fremde Zeiteinträge sehen und
 * anlegen (`canEditTime`), der Monteur nicht. Die Liste gehört also dorthin,
 * wo jemand sie auch abarbeiten kann.
 *
 * ABGELEITET, NICHT GESPEICHERT — wie beim Nachtrag: es gibt kein Feld
 * „noch zu buchen", das jemand setzen und wieder löschen müsste. Der Befund
 * ergibt sich aus dem Vergleich und verschwindet von selbst, sobald der
 * Eintrag da ist.
 *
 * VERGLICHEN WIRD IN DER DATENBANK (`scheine_ohne_buchung`, P-9), über alle
 * unterschriebenen Scheine. Bis dahin rechnete diese Datei im Browser über
 * die geladenen fünfzig, auf Knopfdruck über höchstens 150 — und übersah
 * damit den alten Schein. Die Rechnung von damals steht als Vergleich in
 * `tests/faelle/ohneBuchung.ts`; hier bleibt, was die Ansicht braucht.
 */

/**
 * Ab wann ein Schein hier auftaucht, in Tagen.
 *
 * Zwei. Gebucht wird am Ende des Arbeitstags, oft erst am Morgen darauf —
 * der Schein von heute oder gestern ist noch kein Befund, sondern der
 * Normalfall. Eine Liste, die den Normalfall meldet, wird nicht gelesen.
 *
 * Nach oben KEINE Grenze, anders als beim Nachtrag des Monteurs (vierzehn
 * Tage). Der Monteur soll an das erinnert werden, was er noch weiss; das
 * Büro muss auch den Schein von vor drei Monaten finden, denn genau der ist
 * der teure.
 *
 * Dieselbe Zahl steht in `scheine_ohne_buchung`; hier braucht sie nur der
 * Text der Ansicht. `scheineOhneBuchung.test.ts` hält beide gleich.
 */
export const OFFEN_AB_TAGEN = 2;
