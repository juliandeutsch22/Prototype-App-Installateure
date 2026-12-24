/*
  ZWEI WEITERE LISTEN DER SUPPORTANSICHT (Nachtrag zu S-1/S-10, 29.11.2026).

  Der Wächter `supportEinblickWaechter.test.ts` (Paket 1) hat beim ersten Lauf
  sechs lesende Funktionen gefunden, die im Einblick abweisen oder still leer
  antworten. Entschieden nach demselben Maßstab wie das Lesen sonst: was der
  Support im Einblick über die Tabellen sehen darf, liefert ihm auch die
  Funktion; was ihm verschlossen ist, bleibt es, mit Grund im Wächter.

  GEÖFFNET (der Support liest `material_orders`, `einsatz_material`,
  `work_sheets`, `work_sheet_material` über die Leseregeln, und die Seiten, die
  diese Funktionen rufen — Baustellenakte, Rüstliste —, zeigt ihm die App):
  - `baustelle_materialstand`: die Rollenprüfung kannte nur Verwaltung,
    Buchhaltung und Führung; ergänzt um `app.support_liest(p_company)`. Die
    Betriebsprüfung davor ließ den Support schon durch.
  - `ruest_angefordert`: nahm den Betrieb nur aus dem Token
    (`app.lesebetrieb()`); jetzt auch den Betrieb des laufenden Einblicks.
    Ohne Einblick ist `app.supportbetrieb()` leer, und `= any` mit einem
    leeren Eintrag trifft nichts — für Konten des Betriebs ändert sich nichts.

  VERSCHLOSSEN BLEIBEN (Grund im Wächter): `bestellvorschlaege` (bewusst:
  `materialbereitschaft.test.ts` „der Support sieht weder Deckung noch
  Vorschläge“), `offene_lieferantenartikel` (Arbeitsliste beim Einspielen eines
  Katalogs — ein Schreibvorgang), `befehl_stand` (Stand eines eigenen
  Schreibbefehls; mit „ansehen“ gibt es keinen), `schlussrechnungen_ohne_abzug`
  (Prüfliste beim Rechnungsschreiben; Rechnungen stellt der Support nicht aus).

  Textersatz am Endstand (Regel 13); jede Stelle muss genau so oft da sein wie
  erwartet, sonst bricht die Migration ab. Ein zweiter Lauf ändert nichts.
*/
do $migration$
declare
  ersatz constant text[][] := array[
    ['public.baustelle_materialstand(text,text)',
     $a$or not coalesce((select app.hat_rolle(array['Verwaltung', 'Buchhaltung'])) or (select app.ist_fuehrung()), false) then$a$,
     $n$or not coalesce((select app.hat_rolle(array['Verwaltung', 'Buchhaltung'])) or (select app.ist_fuehrung())
                     or (select app.support_liest(p_company)), false) then$n$, '1'],
    ['public.ruest_angefordert(uuid[])',
     'and e.company_id = (select app.lesebetrieb())',
     'and e.company_id = any (array[(select app.lesebetrieb()), (select app.supportbetrieb())])', '1']
  ];
  quelle text;
  i integer;
  zahl integer;
begin
  for i in 1 .. array_length(ersatz, 1) loop
    quelle := pg_get_functiondef(ersatz[i][1]::regprocedure);
    if position(ersatz[i][3] in quelle) > 0 then
      continue; -- schon umgestellt
    end if;
    zahl := (length(quelle) - length(replace(quelle, ersatz[i][2], ''))) / length(ersatz[i][2]);
    if zahl <> ersatz[i][4]::integer then
      raise exception 'Textersatz in %: % Stellen statt %', ersatz[i][1], zahl, ersatz[i][4];
    end if;
    execute replace(quelle, ersatz[i][2], ersatz[i][3]);
  end loop;
end
$migration$;
