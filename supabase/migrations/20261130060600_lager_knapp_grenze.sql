/*
  M-15 (Durchsicht 23.11.2026, Paket 6): „KNAPP OHNE MINDESTMENGE“ IST EINE
  EINSTELLUNG JE BETRIEB.

  Bis hierher hieß „knapp“ für einen Artikel ohne Mindestmenge in jedem
  Betrieb und für jede Einheit „höchstens 5 frei“ — fest in der App
  (`LOW_STOCK_THRESHOLD`). Für den einen sind 5 m Kupferrohr knapp, für den
  anderen 5 Rollen Hanf ein Vorrat für ein Jahr; der Messbestand zeigte 192
  „knappe“ Artikel auf der Startseite.

  - Vorgabe 5: jeder Betrieb sieht danach dieselben Zahlen wie vorher
    (`add column … default 5` füllt die bestehenden Zeilen).
  - Leer heißt „aus“: ohne Mindestmenge ist nichts knapp, gewarnt wird nur
    unter der Mindestmenge. Ein eigener Wert, weil 0 etwas anderes sagt —
    „knapp, sobald nichts mehr frei ist“.
  - Die App liest die Zahl an den Stellen, an denen bisher die Konstante
    stand, und gibt sie an `lager_liste` und `lager_knapp` weiter (dort ist
    `p_grenze` schon heute frei; leer ergibt „nie knapp“).

  Schreiben darf die Spitze (`companies_aendern`), lesen jedes Mitglied — es
  ist keine Zahl über Personen und kein Preis.
*/
alter table public.companies add column if not exists lager_knapp_grenze numeric(12,3) default 5;

alter table public.companies drop constraint if exists companies_lager_knapp_grenze;
alter table public.companies add constraint companies_lager_knapp_grenze
  check (lager_knapp_grenze is null or lager_knapp_grenze between 0 and 1000000);

comment on column public.companies.lager_knapp_grenze is
  'Ein Lagerartikel ohne Mindestmenge gilt als knapp, wenn höchstens so viel frei ist (M-15). Vorgabe 5; leer = aus (ohne Mindestmenge nie knapp).';
