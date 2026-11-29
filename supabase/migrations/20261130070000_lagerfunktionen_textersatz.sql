/*
  PAKET 6 (Durchsicht 23.11.2026) AN `lager_frei` UND `lager_liste` — ALS
  TEXTERSATZ.

  Beide Funktionen stellt Paket 1 auf den Supportzugang um (den Betrieb als
  `coalesce(app.lesebetrieb(), app.supportbetrieb())`). Schriebe dieses Paket
  sie ganz neu, stünde am Ende die Fassung, deren Migration zuletzt läuft —
  und die andere Änderung wäre still verschwunden. Deshalb ersetzt diese
  Migration nur genau die Stellen, die Paket 6 braucht, im Text, den die
  Datenbank gerade hat. Fehlt eine Stelle (jemand hat sie umformuliert),
  bricht die Migration ab, statt still nichts zu tun. Schon ersetzt: nichts
  zu tun (wiederholbar).

  1. M-11 in `lager_frei`: gelieferte Kommissionsware ist keine Zusage
     (dieselbe Bedingung wie in 20261130060000).
  2. M-13 in `lager_liste`: „Reserviert“ zählt Artikel statt Meter, Stück und
     Kilo zusammen (`reserviert_artikel`), und es gibt den Filter
     „reserviert“. Die Summe `reserviert` bleibt in der Antwort — eine noch
     geladene ältere App liest sie.
*/

do $migration$
declare
  quelle text;
  neu text;
  alt_teil text;
  neu_teil text;
begin
  -- 1. M-11: lager_frei
  quelle := pg_get_functiondef('public.lager_frei(uuid[])'::regprocedure);
  if position('not o.kommission' in quelle) = 0 then
    alt_teil := $t$or (o.beschaffung = 'einkauf' and o.geliefert_am is not null)$t$;
    neu_teil := $t$or (o.beschaffung = 'einkauf' and o.geliefert_am is not null and not o.kommission)$t$;
    if position(alt_teil in quelle) = 0 then
      raise exception 'lager_frei: Stelle der Zusage (M-11) fehlt';
    end if;
    execute replace(quelle, alt_teil, neu_teil);
  end if;

  -- 2. M-13: lager_liste — Zahl der Artikel mit Reserviertem und Filter „reserviert“.
  quelle := pg_get_functiondef('public.lager_liste(text, uuid[], text, text, integer, numeric, uuid, uuid[])'::regprocedure);
  if position('reserviert_artikel' in quelle) = 0 then
    neu := quelle;
    alt_teil := $t$if p_filter not in ('alle', 'knapp', 'fehlt') or$t$;
    neu_teil := $t$if p_filter not in ('alle', 'knapp', 'fehlt', 'reserviert') or$t$;
    if position(alt_teil in neu) = 0 then
      raise exception 'lager_liste: Stelle der erlaubten Filter (M-13) fehlt';
    end if;
    neu := replace(neu, alt_teil, neu_teil);

    alt_teil := $t$            or (p_filter = 'fehlt' and s.frei < 0))$t$;
    neu_teil := $t$            or (p_filter = 'fehlt' and s.frei < 0)
            -- M-13: was Anforderungen zugesagt ist oder auf Rüstlisten steht.
            or (p_filter = 'reserviert' and s.zugesagt + s.geplant > 0))$t$;
    if position(alt_teil in neu) = 0 then
      raise exception 'lager_liste: Stelle der Filter (M-13) fehlt';
    end if;
    neu := replace(neu, alt_teil, neu_teil);

    alt_teil := $t$    'reserviert', (select coalesce(sum(zugesagt + geplant), 0) from stand),$t$;
    neu_teil := $t$    'reserviert', (select coalesce(sum(zugesagt + geplant), 0) from stand),
    -- M-13: Meter, Stück und Kilo lassen sich nicht zusammenzählen — die Artikel schon.
    'reserviert_artikel', (select count(*) from stand where zugesagt + geplant > 0),$t$;
    if position(alt_teil in neu) = 0 then
      raise exception 'lager_liste: Stelle der Zahlen (M-13) fehlt';
    end if;
    neu := replace(neu, alt_teil, neu_teil);
    execute neu;
  end if;
end;
$migration$;
