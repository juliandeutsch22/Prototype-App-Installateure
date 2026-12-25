-- Durchsicht 23.11.2026, A-5: Ein versendetes Angebot behält seinen Empfänger.
--
-- WAS VORHER WAR: Das PDF nahm Name, Anschrift und UID aus der heutigen
-- Kundenakte. Zog der Kunde um, hieß er nach einer Heirat anders oder wurden
-- zwei Kunden zusammengeführt, zeigte das PDF des längst versendeten (oder
-- angenommenen) Angebots einen Empfänger, an den es nie ging. Für die
-- Firmendaten des Betriebs war das seit `aussteller_staende` gelöst.
--
-- JETZT hält der Versand auch den Empfänger fest, im selben Augenblick wie
-- die Firmendaten.
--
-- EIN EIGENER AUSLÖSER, DER DEM AUSSTELLER-STAND FOLGT, statt vier Funktionen
-- zu ändern: Der Stand der Firmendaten entsteht an vier Stellen (Versand,
-- Versand per Mail, Annahme über den Link, Rücknahme) und fällt an zweien
-- wieder weg. Wer ihm folgt, kann keine davon übersehen. Er läuft als letzter
-- (Auslöser laufen nach Namen), sieht also, was die anderen entschieden haben.
--
-- ALTE ANGEBOTE bleiben ohne Stand: Woher die Anschrift von damals nehmen,
-- weiß niemand mehr, und die Produktion wird nicht umgeschrieben. Ihr PDF
-- nimmt den Namen, der am Angebot steht (der ist seit jeher fest), und die
-- heutige Anschrift.

alter table public.quotes add column if not exists empfaenger_stand jsonb;

comment on column public.quotes.empfaenger_stand is
  'A-5: Name, Anschrift und UID des Kunden beim Versand ({name, address, vatId}); leer beim Entwurf und bei Angeboten von vorher. Setzt nur der Auslöser.';

create or replace function app.angebot_empfaenger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('Entwurf', 'Verworfen') then
    -- Der Entwurf zeigt den Kunden, wie er heute ist.
    if tg_op = 'UPDATE' and new.empfaenger_stand is not null
       and new.empfaenger_stand is distinct from old.empfaenger_stand and not app.ist_dienst() then
      raise exception 'Den Empfänger eines Angebots hält sein Versand fest' using errcode = '42501';
    end if;
    new.empfaenger_stand := null;
    return new;
  end if;

  if tg_op = 'INSERT' and app.ist_dienst() then
    -- Der Dienst spielt eine Sicherung samt Stand zurück.
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.aussteller_stand is null or old.aussteller_stand is not null) then
    -- Kein Versand: der Stand bleibt, und von Hand setzt ihn niemand.
    if new.empfaenger_stand is distinct from old.empfaenger_stand and not app.ist_dienst() then
      raise exception 'Den Empfänger eines Angebots hält sein Versand fest' using errcode = '42501';
    end if;
    return new;
  end if;

  new.empfaenger_stand := coalesce(
    (select jsonb_build_object('name', k.name, 'address', k.address, 'vatId', k.vat_id)
       from public.customers k where k.id = new.customer_id and k.company_id = new.company_id),
    -- Ohne Kundenakte (Altbestand) steht nur der Name fest; das PDF nimmt dann den Ort der Leistung.
    jsonb_build_object('name', new.customer_name, 'address', null, 'vatId', null));
  return new;
end;
$$;

revoke all on function app.angebot_empfaenger() from public, anon, authenticated;

drop trigger if exists quotes_z_empfaenger on public.quotes;
create trigger quotes_z_empfaenger
  before insert or update on public.quotes
  for each row execute function app.angebot_empfaenger();

-- Im Verlauf steht „versendet“; der festgehaltene Empfänger ist eine Folge davon — wie der Stand der Firmendaten.
drop trigger if exists quotes_journal on public.quotes;
create trigger quotes_journal
  after insert or update or delete on public.quotes
  for each row execute function app.journal_protokollieren('angebot', '{id,company_id,created_at,updated_at,aussteller_stand,empfaenger_stand,customer_id,project_id,vorgaenger_id,versendet_am,angenommen_am,abgelehnt_am,verworfen_am,verworfen_von_uid,verworfen_von_name,liegenschaft_id,top_id,annahme_zurueckgenommen_am}');

/*
  DER ANNAHME-LINK ZEIGT DENSELBEN EMPFÄNGER. Ein Link, der erst nach einer
  Änderung am Kunden entsteht, hielt den heutigen fest, das PDF im Betrieb
  jetzt den von damals. Gezielter Textersatz am Endstand.
*/
do $migration$
declare
  ziel constant regprocedure := 'app.angebot_link_schnappschuss(public.quotes)'::regprocedure;
  quelle text := replace(pg_get_functiondef(ziel), E'\r', '');
  alt constant text := E'    ''kunde'', (select jsonb_build_object(''name'', k.name, ''address'', k.address, ''vatId'', k.vat_id)\n'
    '                from public.customers k where k.id = q.customer_id and k.company_id = q.company_id),\n';
  neu constant text := E'    ''kunde'', coalesce(q.empfaenger_stand, (select jsonb_build_object(''name'', k.name, ''address'', k.address, ''vatId'', k.vat_id)\n'
    '                from public.customers k where k.id = q.customer_id and k.company_id = q.company_id)),\n';
begin
  if position(neu in quelle) > 0 then
    return;
  end if;
  if position(alt in quelle) = 0 then
    raise exception 'app.angebot_link_schnappschuss: Stelle nicht gefunden';
  end if;
  execute replace(quelle, alt, neu);
end;
$migration$;
