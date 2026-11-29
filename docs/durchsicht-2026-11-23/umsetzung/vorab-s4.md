# Vorab — Verdacht S-4 (Realtime, Löschereignisse): Umsetzung

## Ergebnis der Klärung (am lokalen Stapel nachgestellt, 29.11.2026)
- **Bestätigt.** Ein Konto des Betriebs B, das eine veröffentlichte Tabelle (zehn Tabellen in
  `supabase_realtime`, alle mit `REPLICA IDENTITY FULL`) **ohne Filter** abonniert, bekam jede
  Löschung aus Betrieb A: Tabelle, Zeitpunkt, Primärschlüssel (`old: { id }`). Für Einfügen und
  Ändern prüft Realtime den Zeilenschutz je Empfänger, für eine gelöschte Zeile nicht.
- Dasselbe gilt für ein Abo mit dem Filter `company_id=eq.<fremder Betrieb>`: der Filter passt auf
  die alte Zeile, der Zeilenschutz greift nicht.
- **Die App selbst war nicht betroffen:** jedes ihrer Abos läuft über `kanalHalten`
  (`src/lib/db/pg/kern.ts`) mit `company_id=eq.<eigener Betrieb>` oder `user_id=eq.<eigenes Konto>`;
  ein so gefiltertes Abo bekam die fremde Löschung nicht. Offen war der Weg am Code vorbei, mit dem
  eigenen Anmeldetoken.

## Gebaut
- Migration `20261130000000_realtime_abos_im_betrieb.sql`: Auslöser `realtime_abo_im_betrieb` an
  `realtime.subscription` (BEFORE INSERT OR UPDATE) mit `app.realtime_abo_pruefen()` (`security
  definer`, `search_path = ''`, keine Ausführung für `public`, `anon`, `authenticated`). Ein Abo auf
  eine Tabelle im Schema `public` wird nur angenommen mit einem Filter `company_id=eq.` eigener
  Betrieb (Token) oder Betrieb des laufenden Einblicks (`app.supportbetrieb()`), oder `user_id=eq.`
  eigene Kennung; Dienstschlüssel und andere Schemata unberührt. Gewertet über dieselben Funktionen
  wie das Lesen (`app.betrieb()`, `app.supportbetrieb()`), mit den Ansprüchen des Abonnenten.
- `kanalHalten`: Realtime meldet eine Abweisung nicht als `CHANNEL_ERROR`, sondern nach `SUBSCRIBED`
  als Systemmeldung. Diese wird jetzt als Störung behandelt (Wiederaufbau, eigene Zählung, am Ende
  der Vorbehalt in `liveVerbindung`) statt verschluckt — sonst hielte eine Ansicht einen toten Kanal
  für live. Das gilt auch für Tabellen, die nicht veröffentlicht sind (heute abonniert die App keine).

## Prüfungen
- `tests/supabase/realtimeLoeschung.test.ts` (neu, 3): fremde Löschung kommt weder ohne Filter noch
  mit fremdem Filter an (Positivprobe: der eigene Betrieb hört sie über das Abo der App);
  Abweisung ohne Filter, mit fremdem Filter, mit fremder Kennung — Annahme für eigenes Konto und
  eigenen Betrieb; Supportzugang: angenommen für den eingesehenen Betrieb, abgewiesen ohne Einblick,
  für einen fremden Betrieb und ohne Filter. **Gegenprobe:** ohne den Auslöser beide ersten Fälle rot
  (Löschung kommt an, nichts wird abgewiesen), mit ihm grün.
- `tests/unit/abonnementWiederaufbau.test.ts` (+3): Abweisung → Wiederaufbau; bleibende Abweisung →
  Vorbehalt nach sechs Anläufen, kein Sekundentakt; Systemmeldung „ok“ ändert nichts.
  **Gegenprobe:** mit dem alten `kern.ts` die ersten zwei rot.
- Bleibt gleich: `abonnements.test.ts` (alle elf Abos der App), `kern.test.ts`, `abos.test.ts`,
  `nachrichten.test.ts`, `abonnementSofort.test.ts`.
- Bewusst geändert (je mit Begründung im Kommentar): drei Datenbankprüfungen hörten ohne Filter, um
  zu zeigen, dass der Zeilenschutz allein trennt (für Löschungen falsch) — sie hören jetzt wie die
  App; „der Zeilenschutz, nicht der Kanalfilter“ zeigt den Zeilenschutz je Empfänger jetzt innerhalb
  eines Betriebs (Bertas Buchung kommt bei Anton nicht an) und prüft die Abweisung. Zwei gestellte
  Kanäle merken sich nur noch den Hörer der Tabelle. `kern.test.ts` hört auf `materials` statt
  `customers` (nicht veröffentlicht; Realtime weist das Abo ab).

## Nachzug
- **Stand:** neuer Abschnitt „Echtzeit-Abos nur auf den eigenen Betrieb (Verdacht S-4)“.
- **Handbuch:** Abschnitt Datenschutz/Mandantentrennung — „Live-Aktualisierung hört nur auf den
  eigenen Betrieb; ein Abo auf einen anderen Betrieb nimmt die Datenbank nicht an.“
- **Grenzen-Dokument:** keine neue Grenze.
- **Auslieferung:** der Auslöser braucht das Recht `TRIGGER` an `realtime.subscription` für die Rolle
  `postgres` (lokal vorhanden; im gehosteten Projekt dasselbe Abbild). Scheitert die Migration dort,
  geht laut Kette die App nicht live — im Lauf „Supabase-Migrationen“ sichtbar.
