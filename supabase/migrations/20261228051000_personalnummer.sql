-- PERSONALNUMMER JE PERSON (Durchsicht 23.11.2026, Z-13 Teil 1).
--
-- Die Lohnverrechnung ordnet über die Personalnummer zu; die Lohn-Datei kannte
-- nur den Namen, und Vater und Sohn mit demselben Namen waren darin nicht zu
-- trennen. Freier Text, weil manche Lohnprogramme führende Nullen oder
-- Buchstaben haben; leer erlaubt, weil viele Betriebe keine führen.
--
-- Die Spalte steht an `users`: die liest das Büro ganz, die Rolle
-- „Mitarbeiter“ nur in der eigenen Zeile (`kollegen()` gibt sie nicht her).
-- Eine ältere App-Fassung kennt das Feld nicht und lässt es stehen.
alter table public.users add column if not exists personalnummer text;

alter table public.users drop constraint if exists users_personalnummer_form;
alter table public.users add constraint users_personalnummer_form
  check (personalnummer is null or (personalnummer = btrim(personalnummer) and length(personalnummer) between 1 and 20));

-- Ohne Groß/Klein: „a12“ und „A12“ wären in der Lohn-Datei zwei Personen und im Lohnprogramm eine.
create unique index if not exists users_personalnummer_je_betrieb
  on public.users (company_id, lower(personalnummer)) where personalnummer is not null;
