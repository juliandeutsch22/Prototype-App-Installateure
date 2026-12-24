/*
  DER SUPPORT SIEHT IM EINBLICK, WAS IHM ZUGESAGT IST (S-1, M-1, N-S-1, S-13,
  Teile von N-S-4 — Durchsicht 23.11.2026).

  Zusage (`SupportzugangView`): „Er sieht den Betrieb wie ein Administrator,
  ausgenommen Zeitbuchungen, Urlaube, Krankenstände, Angebote und
  Scheinfotos“; mit „mitarbeiten“ arbeitet er mit.

  Ein Plattformkonto trägt keinen Betrieb im Token. `app.betrieb()` und
  `app.lesebetrieb()` sind für es leer; seinen Betrieb kennen nur
  `app.supportbetrieb()` (lesen, beide Stufen) und `app.arbeitsbetrieb()`
  (schreiben, nur „mitarbeiten“). Seit dem 18.11. nahmen vier Listen den
  Betrieb nur aus dem Token — der Support sah „Kein Zugriff …“; `lager_frei`
  und `lager_knapp` antworteten still leer (N-S-1). Nur `lager_liste`
  umzustellen hätte aus der Fehlermeldung ein leeres Lager gemacht (sie
  verbindet mit `lager_frei`) — deshalb alle in DIESER Migration.

  JE FUNKTION (Textersatz am Endstand, Regel 13; jede Stelle muss genau so oft
  da sein wie erwartet, sonst bricht die Migration ab):

  - `baustellen_liste`, `lager_liste`, `anforderungen_laufend`,
    `wartungen_faellig_stand`, `lager_frei`, `lager_knapp`: Betrieb
    `coalesce(app.betrieb(), app.supportbetrieb())`. Die Prüfung
    `app.darf(betrieb)` dahinter bleibt — sie lässt nur Mitglied oder
    Einblick durch. Für ein Konto des Betriebs ist `app.supportbetrieb()`
    leer, es ändert sich nichts.
  - `schein_verrechnung`: Betrieb `coalesce(app.arbeitsbetrieb(),
    app.lesebetrieb(), app.supportbetrieb())`, Rollenprüfung um
    `app.support_liest(betrieb)` ergänzt; die Rechnungen daran sieht der
    Support wie die Tabelle `invoices` (dort liest er). NICHT
    `app.verrechnung_betrieb()`: das sperrte den Projektleiter aus.
  - `retoure_rahmen`, `kommissionsartikel_im_lager` gehören zum Schreiben:
    Betrieb `app.arbeitsbetrieb()`, Zugang `app.betriebsmitglied(betrieb) or
    app.support_schreibt(betrieb)` — „ansehen“ bleibt draußen.
  - `anforderung_aus_lager`, `anforderung_zurueckziehen`, `retoure_annehmen`:
    die Zeile gegen `coalesce(app.lesebetrieb(), app.arbeitsbetrieb())`.
  - Jede Rollenprüfung dieser Funktionen als `… is not true` bzw. mit
    `coalesce(…, false)` (N-S-4): `app.hat_rolle`, `app.ist_fuehrung` u. a.
    geben für ein Plattformkonto ohne „mitarbeiten“ NULL, und
    `if not (…) then raise` ließe NULL durch.

  Keine schreibende Funktion bekommt den Betrieb über `app.supportbetrieb()`.
  `baustellen_budget_lage` bleibt dem Support verschlossen (benannte Grenze:
  kein Budgetstand, keine Buchungen — Datenschutz).
*/
do $migration$
declare
  ersatz constant text[][] := array[
    -- [Funktion, alt, neu, erwartete Anzahl]
    ['public.baustellen_liste(date,text,text,text[],boolean,text,jsonb)',
     'betrieb text := app.betrieb();',
     'betrieb text := coalesce(app.betrieb(), app.supportbetrieb());', '1'],
    ['public.lager_liste(text,uuid[],text,text,integer,numeric,uuid,uuid[])',
     'betrieb text := app.betrieb();',
     'betrieb text := coalesce(app.betrieb(), app.supportbetrieb());', '1'],
    ['public.anforderungen_laufend(date,timestamptz,text,text,jsonb)',
     'betrieb text := app.betrieb();',
     'betrieb text := coalesce(app.betrieb(), app.supportbetrieb());', '1'],
    ['public.anforderungen_laufend(date,timestamptz,text,text,jsonb)',
     $a$alle := app.support_liest(betrieb) or app.hat_rolle(array['Verwaltung', 'Buchhaltung']) or app.ist_fuehrung();$a$,
     $n$alle := coalesce(app.support_liest(betrieb), false)
          or coalesce(app.hat_rolle(array['Verwaltung', 'Buchhaltung']), false)
          or coalesce(app.ist_fuehrung(), false);$n$, '1'],
    ['public.wartungen_faellig_stand(date,date,integer,uuid[])',
     'betrieb text := app.betrieb();',
     'betrieb text := coalesce(app.betrieb(), app.supportbetrieb());', '1'],
    ['public.lager_frei(uuid[])',
     '(select app.darf(app.betrieb()))',
     '(select app.darf(coalesce(app.betrieb(), app.supportbetrieb())))', '2'],
    ['public.lager_frei(uuid[])',
     '(select app.betrieb())',
     '(select coalesce(app.betrieb(), app.supportbetrieb()))', '4'],
    ['public.lager_knapp(numeric)',
     '(select app.darf(app.betrieb()))',
     '(select app.darf(coalesce(app.betrieb(), app.supportbetrieb())))', '1'],
    ['public.lager_knapp(numeric)',
     '(select app.betrieb())',
     '(select coalesce(app.betrieb(), app.supportbetrieb()))', '1'],
    ['public.schein_verrechnung(uuid)',
     'betrieb text := coalesce(app.arbeitsbetrieb(), app.lesebetrieb());',
     'betrieb text := coalesce(app.arbeitsbetrieb(), app.lesebetrieb(), app.supportbetrieb());', '1'],
    ['public.schein_verrechnung(uuid)',
     'if betrieb is null or not (coalesce(app.ist_fuehrung(), false) or coalesce(app.ist_buch_oder_spitze(), false)) then',
     'if betrieb is null or not (coalesce(app.ist_fuehrung(), false) or coalesce(app.ist_buch_oder_spitze(), false)'
       || ' or coalesce(app.support_liest(betrieb), false)) then', '1'],
    ['public.schein_verrechnung(uuid)',
     $a$'rechnungen', case when coalesce(app.ist_buch_oder_spitze(), false) or coalesce(app.darf_rechnungen_lesen(), false)$a$,
     $n$'rechnungen', case when coalesce(app.ist_buch_oder_spitze(), false) or coalesce(app.darf_rechnungen_lesen(), false)
                            or coalesce(app.support_liest(betrieb), false)$n$, '1'],
    ['public.retoure_rahmen(text,uuid,text)',
     'betrieb text := app.betrieb();',
     'betrieb text := app.arbeitsbetrieb();', '1'],
    ['public.retoure_rahmen(text,uuid,text)',
     'if betrieb is null or not app.betriebsmitglied(betrieb) then',
     'if betrieb is null or not (app.betriebsmitglied(betrieb) or app.support_schreibt(betrieb)) then', '1'],
    ['public.retoure_rahmen(text,uuid,text)',
     $a$if not (app.ist_buch_oder_spitze() or app.hat_rolle(array['Verwaltung'])) then$a$,
     $n$if (app.ist_buch_oder_spitze() or app.hat_rolle(array['Verwaltung'])) is not true then$n$, '1'],
    ['public.kommissionsartikel_im_lager(boolean,uuid[])',
     $a$if betrieb is null or not app.betriebsmitglied(betrieb)
     or not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then$a$,
     $n$if betrieb is null or not (app.betriebsmitglied(betrieb) or app.support_schreibt(betrieb))
     or (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) is not true then$n$, '1'],
    ['public.anforderung_aus_lager(uuid,text,numeric,text,uuid)',
     '(select app.lesebetrieb())',
     '(select coalesce(app.lesebetrieb(), app.arbeitsbetrieb()))', '1'],
    ['public.anforderung_aus_lager(uuid,text,numeric,text,uuid)',
     $a$if not (app.hat_rolle(array['Verwaltung', 'Buchhaltung']) or app.ist_fuehrung()) then$a$,
     $n$if (app.hat_rolle(array['Verwaltung', 'Buchhaltung']) or app.ist_fuehrung()) is not true then$n$, '1'],
    ['public.anforderung_zurueckziehen(uuid)',
     '(select app.lesebetrieb())',
     '(select coalesce(app.lesebetrieb(), app.arbeitsbetrieb()))', '1'],
    ['public.anforderung_zurueckziehen(uuid)',
     $a$if not (a.user_id = auth.uid() or app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then$a$,
     $n$if (a.user_id = auth.uid() or app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) is not true then$n$, '1'],
    ['public.retoure_annehmen(uuid,numeric,text)',
     '(select app.lesebetrieb())',
     '(select coalesce(app.lesebetrieb(), app.arbeitsbetrieb()))', '1'],
    ['public.retoure_annehmen(uuid,numeric,text)',
     $a$if not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then$a$,
     $n$if (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) is not true then$n$, '1']
  ];
  funktionen text[];
  f text;
  quelle text;
  i integer;
  zahl integer;
begin
  select array_agg(distinct x) into funktionen from (select ersatz[j][1] as x from generate_subscripts(ersatz, 1) j) s;
  foreach f in array funktionen loop
    quelle := pg_get_functiondef(f::regprocedure);
    -- Zweiter Lauf: schon umgestellt (die neue Fassung kennt den Support).
    if position('app.supportbetrieb()' in quelle) > 0 or position('app.support_schreibt(betrieb)' in quelle) > 0
       or position('app.lesebetrieb(), app.arbeitsbetrieb()' in quelle) > 0 then
      continue;
    end if;
    for i in 1 .. array_length(ersatz, 1) loop
      continue when ersatz[i][1] <> f;
      zahl := (length(quelle) - length(replace(quelle, ersatz[i][2], ''))) / length(ersatz[i][2]);
      if zahl <> ersatz[i][4]::integer then
        raise exception '%: Stelle „%“ % mal gefunden statt %', f, ersatz[i][2], zahl, ersatz[i][4];
      end if;
      quelle := replace(quelle, ersatz[i][2], ersatz[i][3]);
    end loop;
    execute quelle;
  end loop;
end;
$migration$;
