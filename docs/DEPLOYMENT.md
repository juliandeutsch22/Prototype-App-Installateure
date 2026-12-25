# Ein Projekt einrichten und die App ausliefern

> **Stand 19.09.2026.** Diese Anleitung beschrieb bis heute ein System, das es
> nicht mehr gibt: Firestore-Region, Firebase-Auth, einen Bootstrap per
> Dienstkonto und eine DSGVO-Checkliste, die auf Google als
> Auftragsverarbeiter zeigte. Wer danach ausgeliefert hätte, hätte das falsche
> Projekt eingerichtet.
>
> **Die Daten liegen in Postgres (Supabase).** Von Firebase bleiben genau zwei
> Dinge: das **Hosting** und der **Versandweg für Push-Meldungen (FCM)**.

---

## Was wo läuft

| Teil | Wo | Anmerkung |
| --- | --- | --- |
| Daten, Zeilenschutz, Auswertungen | **Supabase Postgres** | Jede Grenze steht als Richtlinie in der Datenbank, nicht im Browser |
| Anmeldung | **Supabase Auth** | Rolle und Betrieb stehen im `app_metadata`, gesetzt von zwei Triggern |
| Dateien (Scheinfotos, Pläne an der Baustelle, Logo) | **Supabase Storage** | |
| Serverlogik | **Postgres-Funktionen, Trigger, `pg_cron`** | Was früher vierzehn Cloud Functions taten |
| Konten anlegen, Startpasswort vergeben, Betrieb anlegen, Sicherung, Push-Versand, Rechnung und Angebot per Mail | **Supabase Edge Functions** | `mitarbeiter-anlegen`, `passwort-vergeben`, `betrieb-anlegen`, `daten-ausleitung`, `push-melden`, `beleg-mail` |
| Auslieferung der App | **Firebase Hosting** | Nur statische Dateien |
| Push aufs Telefon | **Firebase Cloud Messaging** | Ausgelöst von einem Postgres-Trigger, verschickt von `push-melden` |

**Warum FCM bleibt:** eine Push-Meldung braucht einen Dienst, den Apple und
Google akzeptieren. Supabase hat dafür keinen Ersatz. Das ist der einzige
Grund — und der Grund, warum Firebase in der Liste der
Unterauftragsverarbeiter stehen bleibt.

---

## 1 · Supabase-Projekt anlegen

1. Projekt in der **EU-Region** anlegen (Frankfurt). Die Region lässt sich
   später **nicht** ändern; im Zweifel neu anlegen.
2. **Nicht der kostenlose Tarif für den Produktivbetrieb.** Er pausiert das
   Projekt nach sieben Tagen ohne Zugriff — über Weihnachten steht die App.
3. Unter *Project Settings → API* liegen die drei Werte, die gleich gebraucht
   werden: **Project URL**, **anon key**, **service_role key**.
4. Unter *Authentication* so einstellen, wie `supabase/config.toml` es für
   den örtlichen Stack festhält (`tests/unit/anmeldeEinstellungen.test.ts`) —
   die Datei selbst erreicht das Projekt nicht: **Registrieren aus**
   („Allow new users to sign up“), **Mindestlänge 8** und **„Secure password
   change" an** (seit 28.09.2026, offene Punkte B5; im Projekt
   `installateur-demo` eingeschaltet am 29.09.2026). Ist eine Sitzung älter
   als ein Tag, meldet die App beim Passwortändern mit dem eben geprüften
   aktuellen Passwort frisch an; einen Einmalcode per Mail braucht es nicht.
   **Multi-Factor → TOTP: Anmelden und Prüfen eingeschaltet** (seit
   06.10.2026, Runde 3, H1; in gehosteten Projekten ab Werk an). Ohne TOTP
   kommt das Plattformkonto nach dem Ausliefern nicht mehr auf seine Seite:
   die Datenbank verlangt für jede Plattformfunktion `aal2`.

   **Seit 27.10.2026 (Sicherheitsprüfung, `docs/sicherheitspruefung-2026-10-27.md`)**
   zusätzlich — auch das erreicht `config.toml` nicht:
   - *Authentication → Attack Protection:* **„Prevent use of leaked
     passwords“ an** (prüft neue Passwörter gegen bekannte Datenlecks; ab
     Tarif Pro). Die Mindestlänge bleibt 8, ohne Zeichenklassen-Pflicht —
     ein langes Passwort schützt mehr als ein erzwungenes Sonderzeichen.
   - *Authentication → Rate Limits:* nicht über der Vorgabe — Anmelden
     höchstens 30 Versuche je 5 Minuten und IP, Token erneuern 150; die
     Mails zum Zurücksetzen begrenzt der Dienst je Konto (60 Sekunden) und
     nach Einrichtung des SMTP-Versands je Stunde.
   - *Authentication → URL Configuration (seit 02.11.2026):* Site URL
     `https://app.senklot.at`, unter Redirect URLs `https://app.senklot.at/**`.
     Der Link in Rücksetz- und Einladungsmails führt auf die Adresse, von der
     er angefordert wurde; steht sie nicht in der Liste, landet er auf der
     Site URL.
   - *Authentication → SMTP:* Server, Port (587 mit STARTTLS oder 465 mit
     SSL, passend zum Anbieter), Zugang und eine Absenderadresse der Domain
     mit SPF und DKIM. Antwortet der Server nicht, bricht die App „Link
     anfordern“ nach 30 s ab (`FRISTEN.zuruecksetzen`) — die Mail kommt dann
     nicht; ein Testversand an eine eigene Adresse zeigt es.
   - *Authentication → Sessions:* **Zeitlimit nach Untätigkeit 30 Tage.**
     Wer die App täglich öffnet, merkt davon nichts; ein Gerät, das einen
     Monat nicht geöffnet wurde, meldet sich neu an. Ein festes Höchstalter der Sitzung
     bleibt aus: „Angemeldet bleiben“ ist für das eigene Telefon gedacht.
     Derselbe Wert steht in `supabase/config.toml` (`inactivity_timeout`);
     wer ihn hier ändert, ändert ihn dort mit.
     Für ein verlorenes Gerät gibt es „Mein Konto › Auf allen Geräten
     abmelden“ — die Datenbank nimmt dessen Token danach sofort nicht mehr an.

5. **Zeilengrenze der Schnittstelle ablesen und hier festhalten** (Durchsicht
   23.11.2026, N-L-2). PostgREST gibt je Antwort höchstens so viele Zeilen
   zurück, wie *Project Settings → Data API → Settings → „Max rows“* nennt
   (Dashboard; Vorgabe des Dienstes 1.000) — auch für eine Datenbankfunktion,
   ohne Fehler und ohne Hinweis. `supabase/config.toml` (`max_rows = 1000`)
   gilt nur für den örtlichen Stapel; kein Auftrag überträgt die Datei
   (`supabase config push` kommt nicht vor).

   | Projekt | Max rows | abgelesen am | von |
   |---|---|---|---|
   | das gehostete Projekt (`installateur-demo`) | **noch abzulesen** | — | — |

   **Der Code verlässt sich auf keinen bestimmten Wert:** Tabellen holt
   `abfragen` in Seiten zu 500 (`SEITE` in `src/lib/db/pg/kern.ts`),
   Funktionen mit Zeilenmenge `rpcAlle` — oder sie haben einen begründeten
   Eintrag in `tests/unit/funktionsgrenzen.test.ts`. Der Wert muss nur
   **mindestens 500** sein, sonst hielte eine volle Seite eine abgeschnittene
   für die letzte. Liegt er darunter: *nicht* hier herabsetzen, sondern
   `SEITE` senken und `tests/supabase/zeilengrenze.test.ts` anpassen.

> **Der `service_role`-Schlüssel gehört nirgendwo hin, wo ein Browser ihn
> sieht.** Er hebelt den Zeilenschutz vollständig aus. Er wird an genau zwei
> Stellen gebraucht: einmal von Hand für die Erstanlage (Schritt 4) und in den
> Edge-Function-Secrets. **Nicht** in GitHub-Secrets, **nicht** in `.env`.

---

## 2 · Repository-Geheimnisse hinterlegen

*Settings → Environments → (Umgebung) → Environment secrets.* Ohne die
Umgebungen geht auch *Settings → Secrets and variables → Actions → New
repository secret*; die Aufträge laufen in beiden Fällen. Warum die Umgebung
besser ist, steht unter der Tabelle.

| Name | Wofür | Pflicht |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Die Adresse des Projekts | **ja** |
| `VITE_SUPABASE_ANON_KEY` | Der öffentliche Schlüssel | **ja** |
| `SUPABASE_ACCESS_TOKEN` | Migrationen und Edge Functions einspielen | **ja** |
| `SUPABASE_PROJECT_REF` | Die Projektkennung | **ja** |
| `SUPABASE_DB_PASSWORD` | Für `supabase db push` | **ja** |
| `FIREBASE_SERVICE_ACCOUNT` | Deploy auf Firebase Hosting | **ja** |
| `VITE_FIREBASE_PROJECT_ID` | Sagt dem Deploy, WOHIN — und richtet nebenbei Push ein | **ja** |
| `VITE_FIREBASE_*` (die übrigen fünf) | Push-Anmeldung im Browser | nein |
| `VITE_FIREBASE_VAPID_KEY` | Web-Push-Zertifikat | nein |

**Der anon-Schlüssel ist kein Geheimnis.** Er steht im ausgelieferten Bundle;
was die Daten schützt, ist der Zeilenschutz. Er steht trotzdem als Secret da,
damit er nicht im Quelltext liegt.

**Ohne die übrigen Firebase-Web-Werte läuft die App vollständig** — es gibt
nur keine Meldungen aufs Telefon, und die Einstellungen sagen das auch so. Der
Deploy bricht deshalb nur bei den Pflichtwerten ab. Die Projektkennung steht
dort, weil `firebase deploy` sie als `--project` braucht: ohne sie gibt es
kein Ziel, und das ist kein Push-Problem, sondern gar kein Deploy.

### Was davon wirklich geheim ist, warum es in GitHub liegt und wie es geschützt ist

(Durchsicht 23.11.2026, S-9; gebaut am 23.12.2026.)

| Zugang | Was man damit kann | Auftrag, der ihn braucht | Umgebung |
| --- | --- | --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Das Projekt verwalten — und darüber jeden seiner Schlüssel lesen, auch den Dienstschlüssel | „Ins Projekt einspielen“ (`supabase-migrationen.yml`) | `supabase-produktion` |
| `SUPABASE_DB_PASSWORD` | Als `postgres` in die Datenbank, am Zeilenschutz vorbei | derselbe | `supabase-produktion` |
| `FIREBASE_SERVICE_ACCOUNT` | Eine andere App unter unserer Adresse ausliefern; mehr, wenn das Dienstkonto im Google-Projekt weitere Rollen hat | „Auf Firebase Hosting veröffentlichen“ (`deploy.yml`) | `production` |

Alle übrigen Werte der Tabelle oben stehen im ausgelieferten Bundle oder sind
bloße Kennungen.

**Warum sie in GitHub liegen.** Ohne sie gibt es keine Auslieferung, die von
selbst läuft: Schema, Functions und App gehen nur aus der CI hinaus, in dieser
Reihenfolge und erst nach grünen Prüfungen. Die Alternative wäre, all das von
Hand vom eigenen Rechner zu tun — mit denselben Zugangsdaten dort. Das ist eine
benannte Grenze; ihr Grund: der Zugriff liegt beim Betreiber der CI. **Nicht in
GitHub liegt der Dienstschlüssel** (`service_role`), ebenso wenig die
Zugangsdaten von Sicherung, Mail und Push (Abschnitte 5 und 5a).

**Was sie schützt, ohne dass jemand etwas einstellt:**

- Der Auftrag, der einspielt, holt **keine Pakete**: kein `npm ci`, dessen
  Installationsskripte neben dem Datenbankpasswort liefen. Gebraucht werden
  dort nur zwei Skripte aus diesem Repository.
- Jede **fremde Action steht auf ihrer Commit-Kennung**, die Marke daneben als
  Kommentar. Eine verschobene Marke ändert bei uns nichts.
- Die Werkzeuge stehen auf genauen Fassungen (`supabase` 2.119.0,
  `firebase-tools` 15.37.0).
- Aus einem Pull Request läuft keiner der beiden Aufträge.

`tests/unit/workflowHaertung.test.ts` hält das für jeden Ablauf fest, auch für
einen neuen.

**Was noch zu tun ist — einmal, durch den Eigentümer des Repositorys.** Solange
die drei Zugänge als *Repository*-Secrets liegen, kann sie jeder Ablauf aus
jedem Zweig dieses Repositorys lesen: wer hier schreiben darf, kann einen
solchen Zweig anlegen. An eine Umgebung gebunden, die nur `main` zulässt, geht
das nicht mehr. **Die Auslieferung läuft auch ohne diese Schritte weiter:** eine
Umgebung, die es noch nicht gibt, legt GitHub beim ersten Lauf ohne
Schutzregeln an, und die Werte kommen dann vom Repository.

1. *Settings → Environments:* `supabase-produktion` anlegen (oder die beim
   ersten Lauf entstandene öffnen); `production` gibt es schon. In beiden unter
   *Deployment branches and tags* „Selected branches“ wählen und nur `main`
   eintragen. **Keine „Required reviewers“** — sonst wartet jede Auslieferung
   auf einen Klick.
   Dicht ist das so weit, wie es `main` ist: dafür ist kein Schutz eingerichtet
   (Stand 23.12.2026), wer schreiben darf, kann auch direkt darauf schieben.
   Unter *Settings → Rules* lässt sich für `main` „Require a pull request“
   verlangen; am bisherigen Weg ändert das nichts.
2. In `supabase-produktion` als *Environment secrets* eintragen:
   `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`; in `production`:
   `FIREBASE_SERVICE_ACCOUNT`. GitHub zeigt einen gespeicherten Wert nicht mehr
   an; ist er nirgends sonst abgelegt, einen neuen erzeugen. Ein Wert der
   Umgebung geht dem gleichnamigen des Repositorys vor.
3. Eine Auslieferung abwarten oder starten: *Actions →
   „Supabase-Migrationen“ → Run workflow* auf `main`. Sie muss bis zum Ende
   grün sein.
4. **Erst dann** die drei gleichnamigen *Repository secrets* löschen und, wo in
   Schritt 2 neue Werte entstanden sind, die alten widerrufen.

**Nicht zu trennen: das Firebase-Dienstkonto und npm.** Der Auftrag, der
ausliefert, baut auch — mit `npm ci` —, und das Werkzeug, das den Schlüssel
braucht (`firebase-tools`), ist selbst ein npm-Paket mit vielen
Abhängigkeiten. Den Bau in einen eigenen Auftrag zu legen nähme npm also nicht
aus der Nähe des Schlüssels. Deshalb liegt er in einer anderen Umgebung als der
Zugang zur Datenbank, kommt erst nach dem Bau auf die Maschine und wird danach
gelöscht. Das Dienstkonto soll im Google-Projekt nur dürfen, was die
Auslieferung braucht, und nicht dasselbe sein wie `FCM_DIENSTKONTO`.

---

## 3 · Schema und Edge Functions einspielen

Das tut `.github/workflows/supabase-migrationen.yml` von selbst:

- **Auf jedem Pull Request:** die Migrationen laufen gegen eine **frische**
  lokale Datenbank, und die Prüfungen laufen dagegen. Das beantwortet die
  Frage, die ein Blick in die Datei nicht beantwortet — laufen sie in dieser
  Reihenfolge, von null an, ohne die Hand, die beim Schreiben nachgeholfen hat.
  Vorher prüft `scripts/migrationen-reihenfolge.mjs`, dass jede neue Migration
  einen höheren Zeitstempel trägt als alle auf dem Zielzweig (Abschnitt 8).
- **Auf `main`:** dieselben Migrationen wandern ins echte Projekt, danach die
  Edge Functions.

> **Die Prüfung steht VOR dem Einspielen, nicht daneben.** Eine Migration, die
> einmal im Projekt liegt, ist dort — es gibt kein Zurück durch ein `git
> revert`, die Tabelle ist geändert und die Daten sind es womöglich auch.

Von Hand geht es auch:

```bash
supabase link --project-ref <ref>
supabase db push
supabase functions deploy --project-ref <ref>
```

---

## 4 · Erstanlage: Betrieb und erster Zugang

**Henne und Ei, zweimal übereinander.** Einen Betrieb legt die Edge Function
`betrieb-anlegen` an, und die lässt nur herein, wer in `platform_admins` steht.
In `platform_admins` trägt niemanden die App ein — die Tabelle hat absichtlich
keine einzige Richtlinie. Beim allerersten Mal gibt es also weder einen Betrieb
noch jemanden, der einen anlegen dürfte.

`scripts/bootstrap-postgres.mjs` durchbricht den Ring **genau einmal**, über
dieselbe Datenbankfunktion, die auch die Edge Function ruft:

```bash
SUPABASE_URL=https://<ref>.supabase.co \
SUPABASE_SERVICE_KEY=<service_role-Schlüssel> \
ADMIN_EMAIL=chef@betrieb.at ADMIN_NAME="Vorname Nachname" \
COMPANY_NAME="Betrieb GmbH" COMPANY_ID=betrieb \
[PLATTFORM_EMAIL=... PLATTFORM_NAME=...] \
node scripts/bootstrap-postgres.mjs
```

Das Skript **setzt kein Passwort und gibt keinen Link aus**. Der Zugang wird
über „Passwort vergessen?“ auf dem Anmeldebildschirm freigeschaltet — so läuft
kein Geheimnis durch ein Protokoll, das später jeder mit Repo- oder
Terminalzugriff liest. Es ist mehrfach ausführbar.

**Zwei Konten, nicht eines.** Ein Plattformverwalter gehört zu keinem Betrieb,
und das setzt die Datenbank durch: gäbe es für dieselbe Kennung beides,
entschiede allein die Reihenfolge zweier Trigger, ob am Ende ein
Plattformkonto oder ein Konto MIT Betrieb dasteht — und mit einem Betrieb im
Token greift jede Leseregel.

---

## 5 · Die nächtliche Sicherung einrichten

Der Zeitplan liegt als `pg_cron`-Eintrag in der Datenbank; die Arbeit tut die
Edge Function `daten-ausleitung`. Seit 16.11.2026 (K3) reiht der Anstoß um
01:30 UTC jeden Betrieb in eine Warteschlange; die Wache (`ausleitung-wache`,
minütlich) stößt je Betrieb einen eigenen Aufruf an, höchstens sechs zugleich,
und meldet einen Fehlschlag bei genau dem Betrieb, bei dem er geschah. Ohne
Ziel außer Haus schreibt sie in den
eigenen Speicher — das hilft gegen einen Fehlgriff, **nicht** gegen einen
Ausfall des Projekts.

Unter *Project Settings → Edge Functions → Secrets* hinterlegen:

| Name | Bedeutung |
| --- | --- |
| `SICHERUNG_S3_ENDPUNKT` | Adresse des zweiten Anbieters |
| `SICHERUNG_S3_REGION` | |
| `SICHERUNG_S3_EIMER` | |
| `SICHERUNG_S3_SCHLUESSEL` | Zugangskennung |
| `SICHERUNG_S3_GEHEIMNIS` | Zugangsschlüssel |
| `FCM_DIENSTKONTO` | Dienstkonto-JSON für den Push-Versand |
| `AUSLEITUNG_TAGE` | Aufbewahrung, Vorgabe 30 |

**Alle fünf oder keines.** Halb eingerichtet gilt als Fehler, mit dem Namen des
fehlenden Feldes — eine Sicherung, die stillschweigend woanders landet als
gedacht, ist die gefährlichste Sorte.

> **Diese Zugangsdaten gehören ausschließlich in die Edge-Function-Secrets.**
> Nicht in GitHub, nicht ins Repository, nicht in eine Chatnachricht.

**Der Schlüssel draußen darf nur anlegen** — nicht lesen, nicht löschen, nicht
überschreiben. Wer morgen dieses Projekt übernimmt, hat damit einen Schlüssel,
mit dem er die abgelegten Stände *nicht vernichten kann*.

Danach **einmal von Hand auslösen**: *Einstellungen → Datensicherung →
Sicherung jetzt erstellen*. Der Knopf sagt, wie viele Datensätze geschrieben
wurden und wohin. Eine Sicherung, die niemand je ausgelöst hat, ist keine.

---

## 5a · Rechnungen, Mahnungen und Angebote per Mail (seit 17.11.2026, F16)

Die Edge Function `beleg-mail` verschickt Rechnungen, gespeicherte Mahnungen
(Zahlungserinnerung und Mahnstufen) und Angebote aus der App über SMTP —
dieselben Secrets für alle drei. **Die Zugangsdaten der Anmeldemails (Authentication → SMTP)
erreicht sie nicht** — Supabase gibt sie an keine Function weiter. Dieselben
Werte (oder ein eigenes Postfach wie `belege@senklot.at`) gehören deshalb
zusätzlich unter *Project Settings → Edge Functions → Secrets*:

| Name | Bedeutung | Pflicht |
| --- | --- | --- |
| `SMTP_HOST` | Mailserver, z. B. `smtp.world4you.com` | **ja** |
| `SMTP_ABSENDER` | Absenderadresse der Domain mit SPF und DKIM, z. B. `office@senklot.at` — der Name des Betriebs steht davor, Antworten gehen an die Antwortadresse des Betriebs | **ja** |
| `SMTP_BENUTZER` | Anmeldename am Mailserver | mit Passwort |
| `SMTP_PASSWORT` | Passwort | mit Benutzer |
| `SMTP_SICHERHEIT` | `tls` (Vorgabe, TLS von Anfang an), `starttls`, oder `keine` (nur örtlicher Mailfänger) | nein |
| `SMTP_PORT` | Vorgabe 465 bei `tls`, 587 bei `starttls` | nein |

> **Port 465 mit `tls`.** Gehostete Edge Functions dürfen keine Verbindung
> zu den Ports 25 und 587 aufbauen. Bietet der Anbieter nur 587 an, ist
> `starttls` mit einem anderen Port seines Servers (oft 2525) der Weg.

> **Diese Zugangsdaten gehören ausschließlich in die Edge-Function-Secrets.**
> Nicht in GitHub, nicht ins Repository, nicht in eine Chatnachricht.

**Nichts gesetzt** heißt „nicht eingerichtet“: die App zeigt im Mailfenster
den bisherigen Weg (PDF laden, Mailprogramm). **Halb gesetzt** (Host ohne
Absender, Benutzer ohne Passwort) gilt als falsch eingerichtet — auch dann
bleibt der bisherige Weg, und die Function schreibt den fehlenden Namen nicht
nach außen, sondern sagt „bitte dem Betreiber melden“.

Je Betrieb trägt die Geschäftsführung unter *Einstellungen → Rechnungsvorgaben
→ Belege per Mail* die **Antwortadresse** ein (dorthin antwortet der Kunde,
dorthin geht die Kopie) und auf Wunsch eigene Vorlagen. Ohne Antwortadresse
geht keine Mail hinaus — sonst landeten Antworten der Kunden beim Betreiber.

**Rate-Limit:** je Person 30 Mails je Stunde, je Betrieb 100 je Stunde und
400 je Tag, derselbe Beleg höchstens fünfmal je Stunde (`shared/belegMail.ts`,
`beleg_versand_vorbereiten`). Der Anhang höchstens 6 MB.

**Örtlich** zeigt `supabase/config.toml` (`[edge_runtime.secrets]`) auf den
Mailfänger des Stapels (Mailpit, im Docker-Netz `inbucket`, Ansicht unter
http://127.0.0.1:54324). Diese Werte erreichen das gehostete Projekt nicht.

Danach **einmal ausprobieren**: eine Rechnung an eine eigene Adresse senden,
mit Kopie. Kommt sie an und steht im Verlauf der Rechnung „Per Mail
versendet“, stimmt alles; kommt sie nicht, steht im Verlauf „Mailversand
gescheitert“ mit der Antwort des Servers.

---

## 6 · Die App ausliefern

`.github/workflows/deploy.yml`: Prüfungen, Bauen, Deploy auf Firebase Hosting,
danach der Blick, ob die neue Fassung wirklich live ist. Auf `main` startet der
Ablauf nicht selbst; „Supabase-Migrationen“ ruft ihn auf, sobald Schema und
Functions eingespielt sind (Abschnitt 8). Die Konfiguration wird beim **Bauen**
in das Bundle gebacken, nicht beim Deploy.

### Die Inhaltsregel nennt nur das eigene Supabase-Projekt

`firebase.json` ist die Vorlage und enthält `*.supabase.co`. Beim Ausliefern
schreibt `scripts/inhaltsregel.mjs` daraus `firebase.auslieferung.json` mit der
Adresse aus `VITE_SUPABASE_URL`; damit läuft der Deploy (`--config`). Der letzte
Schritt liest die Kopfzeile der Seite nach. Zieht das Projekt auf eine andere
Adresse um, genügt das Secret; an `firebase.json` ist nichts zu ändern. Wer von
Hand ausliefert, ruft vorher denselben Befehl:

```bash
VITE_SUPABASE_URL=https://<projekt>.supabase.co node scripts/inhaltsregel.mjs schreiben firebase.auslieferung.json
```

### Nachsehen, was wirklich ausgeliefert wurde

Das tut seit 23.12.2026 ein eigener Schritt des Auftrags: „Ist die neue Fassung
live?“ holt `/fassung.txt` von der ausgelieferten Seite, bis zu zehnmal im
Abstand von sechs Sekunden, und vergleicht mit dem Commit. Steht dort etwas
anderes, ist der Lauf rot. Von Hand geht dasselbe jederzeit:

```bash
node scripts/fassung-live.mjs https://app.senklot.at <Commit-Kennung>
```

Im Kopf der App steht die Fassung (Commit und Bauzeit). Aus dem Betrieb kam
schon „keine deiner Änderungen ist in der App“ — der Deploy meldete Erfolg, das
Telefon zeigte etwas anderes. Drei Möglichkeiten, und die Zeile beantwortet die
ersten zwei in einer Sekunde: der Deploy kam nicht an, der Zwischenspeicher des
Telefons hält eine alte Fassung, oder die Änderung hängt an einer Bedingung.

**Steckt ein Telefon fest:** die App vom Startbildschirm entfernen und neu
hinzufügen. Der Service Worker behält die alten Bausteine, bis die neue Fassung
vollständig da ist — das ist Absicht und macht einen halben Deploy unsichtbar
statt kaputt.

---

## 7 · Support: hineinsehen, ohne einen Generalschlüssel zu haben

**Es gibt kein Konto, das überall hineinsieht — und das ist keine Askese,
sondern die Folge einer unangenehmen Feststellung:** der Generalschlüssel
existierte längst. Er heißt `service_role`, liegt in den
Edge-Function-Secrets, umgeht jeden Zeilenschutz, erreicht jeden Mandanten und
hinterlässt keine Spur. Ihn als Supportweg zu benutzen hieße: bei jeder
Nachfrage eines Betriebs in ALLE Betriebe schauen zu können, ohne dass es
irgendwo stünde.

Der Supportzugang ersetzt genau das.

### Die zwei Konten

| Konto | Wofür | Was es sieht |
| --- | --- | --- |
| **Plattformkonto** (`platform_admins`) | Betriebe anlegen, Support | Von sich aus: **nichts**. Erst mit einer Freigabe den einen Betrieb, der sie erteilt hat |
| **Betriebskonto** (`users`) | Arbeiten | Den eigenen Betrieb, nach Rolle |

Dieselbe Anmeldekennung kann **nie beides** sein; zwei Auslöser in der
Datenbank verhindern es in beide Richtungen. Gäbe es für eine Kennung beides,
entschiede allein die Reihenfolge der Auslöser, welche Ansprüche am Ende
stehen — und mit einem Betrieb im Token greift jede Leseregel.

### Wie die Anmeldung aussieht

**Es gibt nur eine Anmeldemaske**, dieselbe Adresse, dasselbe Formular. Was
danach erscheint, entscheidet der Anspruch im Token:

- Token **mit** `company_id` → die App, mit Navigation und Reitern nach Rolle.
- Token mit `plattform_admin` → **eine einzige Seite ohne Navigation**:
  „Betriebe anlegen“, darunter „Einblick gewährt“ und „Notzugang“.

**Davor der zweite Faktor** (seit 06.10.2026): Das Plattformkonto richtet
beim ersten Anmelden eine Authenticator-App ein und gibt danach bei jeder
Anmeldung den Code ein; die zehn Wiederherstellungscodes gehören ausgedruckt
in den Tresor. Sind Telefon und Codes weg, entfernt der Betreiber den Faktor
im Supabase-Projekt unter *Authentication → Users → (Konto) → MFA factors*.
Für die Leitung eines Betriebs setzt der Support den zweiten Faktor über den
Notzugang zurück (Rückruf-Regel wie beim Passwort).

Kein Rollenwechsler, kein „als Betrieb X anmelden“. Ein Plattformkonto
*wird* nie zu einem Betriebskonto; es bekommt nur für die Dauer einer
Freigabe Zugang zu **einem** Betrieb.

### Zwei Stufen — der Betrieb wählt beim Gewähren

| Stufe | Was der Support kann | Wie lange |
| --- | --- | --- |
| **Ansehen** (Vorgabe) | Den Betrieb sehen wie ein Administrator — alle Listen, alle Detailansichten. Ändern: nichts | bis 7 Tage |
| **Mitarbeiten** | Dasselbe, und **ändern** — fast alles, was ein Administrator ändert (Ausnahmen unten) | höchstens **24 Stunden** |

**Wer nichts ankreuzt, gibt kein Schreibrecht.** Die harmlosere Antwort ist
die Vorgabe; eine Maske, bei der Wegklicken das mehr erlaubt, wäre falsch
herum gebaut. Die Stufe steht mit dem Gewähren fest und lässt sich
nachträglich nicht anheben — sonst bezöge sich die Zustimmung auf etwas
anderes als das, was danach gilt.

**Der Support arbeitet in der ECHTEN App**, nicht in einem Nachbau: „Öffnen“
setzt ihn in den Betrieb, mit denselben Reitern und denselben Ansichten, die
der Betrieb sieht. Ganz oben steht dabei ein Band mit dem Namen des Betriebs
— bei „Mitarbeiten“ in Rot, weil die Oberfläche sonst aussieht wie jede
andere und genau daraus der Fehler entsteht, der weh tut.

> Bis zum 21.09.2026 gab es dafür eine zweite, eigene Oberfläche mit vier
> Listen ohne Details. Sie beantwortete die Frage nicht, mit der ein Betrieb
> anruft („die Rechnung stimmt nicht“ — welche Position denn?), und sie wäre
> jeder Änderung an der App hinterhergelaufen.

### Wie ein Supportfall abläuft

1. **Der Betrieb ruft an.** „Die Rechnung RE-2026-0042 stimmt nicht.“
2. **Der Betrieb gewährt** — *Einstellungen → Supportzugang*, nur
   Geschäftsführung/Administration: Grund eintragen, **Stufe** wählen
   (Ansehen oder Mitarbeiten), Dauer wählen, freigeben. Ab diesem Moment
   steht **in seiner App ein Band über dem Inhalt**, für jeden Mitarbeiter,
   mit dem Grund darin — bei „Mitarbeiten“ in Rot und mit dem Zusatz, dass
   der Support auch ändern kann.
3. **Der Support meldet sich an** und sieht den Betrieb unter „Einblick
   gewährt" — mit Grund, Stufe und Frist. „Öffnen“ setzt ihn **in die echte
   App** dieses Betriebs.
4. **Jeder geöffnete Bereich wird protokolliert**, und zwar *bevor* er geladen
   wird: scheitert die Meldung, bleibt der Bereich zu.
   *Seit 28.09.2026 erzwingt die Datenbank den Anfang* (offene Punkte B4,
   Prüflauf P3-15): eine Freigabe öffnet nichts, solange dieses
   Plattformkonto für sie keinen Eintrag in `support_zugriffe` hat — auch
   nicht, wer an der App vorbei direkt über die Schnittstelle liest. Eine neue
   Freigabe verlangt einen neuen Eintrag; der eines anderen Plattformkontos
   öffnet nichts. Welche Bereiche danach geöffnet werden, meldet die App
   (`src/components/EinblickProtokoll.tsx`); wer an ihr vorbei liest, steht
   deshalb mit dem Beginn im Protokoll, aber nicht mit jedem Bereich.
5. **Der Betrieb beendet** — ein Klick, sofort wirksam — oder die Frist
   läuft ab. Beides nimmt das Leserecht in derselben Sekunde weg.

### Was ein Supportzugang nicht kann

- **Zeitbuchungen, Urlaube, Scheinfotos lesen — in BEIDEN Stufen.** Dort
  stehen Kranken- und Urlaubstage (Art. 9 DSGVO) und Aufnahmen aus
  Kundenwohnungen. Sie sind zusätzlich auch gegen Schreiben verriegelt: blind
  ändern zu können, was man nicht sehen darf, wäre die schlechteste aller
  Kombinationen.
- **Bei „Ansehen“ schreiben.** Nirgends. Der Riegel liegt als Auslöser vor
  *jeder* Tabelle mit `company_id`, nicht in der Oberfläche; ein
  Schema-Wächter prüft, dass keine fehlt.
- **In einem anderen Betrieb schreiben.** Auch mit „Mitarbeiten“ nicht: der
  Riegel vor jeder Tabelle liest den Betrieb aus der Zeile (bei `companies`
  aus der Kennung) und lässt nur durch, wofür GENAU dieser Betrieb
  „Mitarbeiten“ gewährt hat. Bis zum Prüflauf vom 25.09.2026 fehlte er an
  `companies`; mit „Mitarbeiten“ in A und „Ansehen“ in B ließen sich die
  Bankdaten von B ändern.
- **In zwei Betrieben zugleich arbeiten.** Es gilt der zuletzt begonnene
  Einblick (seit 29.09.2026, offene Punkte B3). Wer von A nach B wechselt,
  ist in B, und A ist zu, bis er dort wieder beginnt. Vorher sah, wer in A
  „Mitarbeiten“ und in B „Ansehen“ hatte, in B auch, was dort nur die Spitze
  liest (etwa Angebote): die Rollenfunktionen kennen keinen Betrieb, und eine
  Rolle aus A galt auch in B.
- **Was Zeiten, Urlaube oder Scheinfotos berührt — auch nicht über den
  Server.** Scheine, Rechnungen und Stornos, Baustellennummer ändern, Urlaub,
  Krankmeldungen und Betriebsurlaub scheitern im Einblick; dazu die
  Rechnungsnummer (sie würde nie eine Rechnung und wäre ein Loch in der
  lückenlosen Folge) und die Datensicherung (sie nimmt nur der Betrieb selbst
  mit). Das rote Band nennt genau diese. Was die App sonst über den Server
  erledigt — Einsatz, Rüstliste, Angebot, Angebots- und Baustellennummer,
  Kunden- und Katalogübernahme —, geht mit „Mitarbeiten“ seit 29.09.2026
  (offene Punkte B2) im Betrieb des aktuellen Einblicks
  (`app.arbeitsbetrieb()`).
- **Jemanden zum Administrator machen, ihm die Rolle nehmen oder Benutzer
  anlegen** (24.12.2026). Wer Administrator ist, entscheidet nur der Betrieb.
  Scheine und Rechnungen weist seither auch die Datenbank ab, nicht nur die
  Oberfläche.
- **Sich selbst freigeben.** Der gewöhnliche Weg ist für ein Plattformkonto
  gesperrt.

### Der Notzugang — und wann er benutzt wird

Nur, wenn der Betrieb **selbst nicht mehr freigeben kann**: der letzte
Administrator ist weg, die Anmeldung klemmt. Er läuft ohne Zustimmung, aber
nicht heimlich — gekennzeichnet, höchstens 24 Stunden, im Protokoll des
Betriebs, mit demselben Band in seiner App, vom Betrieb jederzeit beendbar.
Seit 24.12.2026 geht beim Öffnen eine Meldung an Geschäftsführung und
Administration, und die Zeile unter „Heute“ bleibt, bis sie dort jemand zur
Kenntnis nimmt.

**Ein Notzugang ist immer „Ansehen“.** Schreibrechte ohne Zustimmung wären
genau der Generalschlüssel, den dieser ganze Bau vermeiden soll. Damit bleibt
ein Fall offen und er sei hier benannt: ist der letzte Administrator eines
Betriebs weg, kann ihm auch der Support keinen neuen anlegen. Heute hilft nur
der Dienstschlüssel von Hand — schriftlich festgehalten, siehe unten.

**Der Dienstschlüssel bleibt trotzdem, was er ist.** Er liegt in den
Serverfunktionen und im nächtlichen Lauf und kann weiterhin alles. Er ist nur
nicht mehr der Supportweg. Wer ihn im Ernstfall doch braucht (Rettung einer
Datenbank, Migration von Hand), sollte das schriftlich festhalten — die
Datenbank tut es nicht.

---

## 7a · Einen Betrieb deaktivieren oder löschen

Seit dem Nachtest vom 01.10.2026 (Paket D) auf der Plattformseite unter
„Betriebe“ → „Verwalten“. Jeder Schritt verlangt einen Grund und steht im
Protokoll der Plattform (`betrieb_protokoll`, nur ergänzbar, ohne Inhalte).
Die Bedingungen prüft die Datenbank, nicht die Maske.

**Deaktivieren** — bei Kündigung, Zahlungsverzug, Missbrauch oder auf Wunsch
des Betriebs. Jederzeit rückgängig.

- Alle Anmeldekonten sind gesperrt, offene Sitzungen beendet. Ein noch
  gültiges Token sieht nichts mehr: `app.aktiv()` fragt auch, ob der Betrieb
  ruht, und steht hinter jeder Richtlinie.
- Ein Supportzugang greift nicht mehr.
- Push und die nächtliche Sicherung ruhen für diesen Betrieb; der letzte
  Stand bleibt liegen. Belege per Mail gehen nicht mehr hinaus (die
  Datenbank weist jede Anfrage eines ruhenden Betriebs ab).
- Die Daten bleiben unverändert. Wieder aktivieren entsperrt genau die Konten,
  die in der Belegschaft aktiv sind, und bricht eine geplante Löschung ab.
- Eine Stufe „nur lesen“ gibt es nicht. Soll der Betrieb nach der Kündigung
  noch exportieren, bleibt er bis dahin aktiv.

**Löschen** — nie sofort, nie mit einem Klick. Senklot ist
Auftragsverarbeiter; gelöscht wird auf Antrag des Betriebs, nachdem er seine
Daten hat. Die Aufbewahrung nach § 132 BAO trifft den Betrieb selbst.

1. Deaktivieren.
2. **Übergabe erstellen**: alle Tabellen als ein Stand (dasselbe Format wie
   die Sicherung, also auch mit `scripts/ruecklauf.mjs` lesbar) und ein
   Verzeichnis aller Scheinfotos und Baustellendokumente mit Links; alles
   eine Woche gültig. Belege als PDF erzeugt die App im Browser — der Stand
   enthält ihre Daten vollständig, die PDFs zieht der Betrieb vor der
   Kündigung selbst. Ein Testbetrieb braucht keine Übergabe.
3. **Löschung planen**: vorgeschlagen 30 Tage, mindestens 7 (Testbetrieb ab
   sofort). Bis zum Ablauf lässt sie sich abbrechen; den Betrieb über den
   Termin informieren.
4. Nach Ablauf **endgültig löschen**: Kennung eintippen, Grund nennen. Die
   Edge Function `betrieb-loeschen` löscht zuerst die Dateien (über die
   Speicherschnittstelle), dann alle Zeilen in einer Transaktion
   (`betrieb_loeschen_ausfuehren` — über jede Tabelle mit `company_id`, auch
   künftige), dann die Anmeldekonten. Push-Geräte und Einträge im
   Fehlerprotokoll gehen mit. Bleibt ein Anmeldekonto übrig, steht es unter
   „Gelöschte Betriebe“ als offen; „Entfernen fortsetzen“ holt es nach.
5. Es bleibt das **Löschprotokoll** (wer, wann, auf welchen Antrag, wie viele
   Zeilen und Konten — keine Inhalte), und die **Kennung ist gesperrt**: sie
   steht in Pfaden der Sicherungen und in alten Exporten und wird nie wieder
   vergeben (Trigger `companies_kennung_gesperrt`).

**Die Sicherung außer Haus** löscht die App bewusst nicht — ihr Schlüssel
darf nur anlegen, damit ein gestohlener Schlüssel keine Sicherung zerstören
kann. Deshalb braucht der Zielspeicher eine **Ablaufregel**
(Lifecycle-Regel), empfohlen **90 Tage** für die Präfixe `ausleitung/` und
`dateien/`. Ältere Stände eines gelöschten Betriebs verschwinden damit
spätestens nach dieser Frist. Die Frist gehört in die AVV; einzurichten ist
sie beim Anbieter des Zielspeichers, nicht in dieser App.

**Testbetriebe** werden beim Anlegen mit „Testbetrieb“ gekennzeichnet; bei
bestehenden setzt „Verwalten“ → „Als Testbetrieb kennzeichnen“ das
Kennzeichen nach.

## 8 · Änderungen im laufenden Betrieb einspielen

### Der Weg, kurz

```
Branch → Pull Request → grüne Prüfungen → Merge nach main → Schema → App
```

Auf `main` läuft **ein Workflow, drei Aufträge nacheinander**, nicht nebeneinander:

| Schritt | Auftrag in `supabase-migrationen.yml` | Was er tut | Dauer |
| --- | --- | --- | --- |
| 1 | „Migrationen von null an“ | Migrationen **von null an** gegen eine frische Datenbank + alle Datenbankprüfungen | 20–31 min |
| 2 | „Ins Projekt einspielen“ | Reihenfolge prüfen, `db push` ins echte Projekt, danach die Edge Functions | 2–3 min |
| 3 | „App ausliefern“ | ruft `deploy.yml` auf: Typen, Lint, alle Bausteinprüfungen, Bauen, Deploy auf Firebase Hosting, Blick auf `/fassung.txt` | 10–11 min |

`deploy.yml` startet auf `main` **nicht selbst**; die Migrationen rufen es per
`workflow_call` auf, und zwar erst, wenn das Einspielen gelungen ist. Zusammen
also **32 bis 43 Minuten** vom Merge bis auf die Telefone (gemessen an drei
Läufen vom 18. und 27.11.2026; die Datenbankprüfungen machen den größten Teil
aus, und mit ihnen wächst die Zeit).

> **Nicht per `workflow_run`.** Das stand zwei Tage lang da und ist beim ersten
> Merge nie angesprungen: GitHub liest `workflow_run` nur aus der Fassung auf
> dem **Standardbranch** des Repositorys — und der war nicht `main`. Ein Aufruf
> per `uses:` kommt aus demselben Commit und hängt an keiner Einstellung.
> `tests/unit/auslieferungsKette.test.ts` hält die Kette fest.

> **Scheitert eine Migration, geht die App gar nicht erst live.** Vorher wäre
> sie gestartet und hätte auf ein Schema getroffen, das nie kam.

> **Die Prüfung steht VOR dem Einspielen, nicht daneben.** Eine Migration, die
> einmal im Projekt liegt, ist dort — ein `git revert` holt sie nicht zurück.

Der Migrationslauf hat auf `main` deshalb **keinen Pfadfilter** mehr. Die App
geht nur über ihn live; mit Filter bliebe jede Änderung, die `supabase/` nicht
berührt, stillschweigend liegen. Der Preis
sind ein paar Minuten je Auslieferung — `db push` findet dann nichts Neues.

**Hängt die Kette einmal**, gibt es den Deploy von Hand: *Actions → „Test und
Deploy" → Run workflow* auf `main`.

### Die Reihenfolge der Migrationen

Von null an laufen alle Migrationen nach Zeitstempel. Ins Projekt gehen sie in
der Folge der Merges: `db push --include-all` spielt auch eine nach, deren
Zeitstempel vor der zuletzt eingespielten liegt. Ändern zwei Zweige dieselbe
Funktion und kommt der ältere später dazu, gilt im Projekt seine Fassung und in
jeder Prüfung die andere. Deshalb prüft `scripts/migrationen-reihenfolge.mjs`:

- **im Pull Request** gegen die Spitze des Zielzweigs,
- **auf `main` noch einmal vor `db push`** — zwei Pull Requests können beide
  grün sein und in der falschen Folge zusammengeführt werden.

**Ist der Wächter rot:** die genannte Datei in einem Pull Request umbenennen,
Zeitstempel über dem höchsten auf `main`. Das ist gefahrlos, denn eingespielt
ist sie noch nicht: auf `main` hält der Wächter vor dem Einspielen an, und
dabei bleibt es, bis die Datei umbenannt ist. Eine schon eingespielte Migration
dagegen nie umbenennen — sie liefe ein zweites Mal.

**Zusammenführen als „Squash and merge“ (wie bisher) oder als Merge-Commit.**
„Rebase and merge“ legt jeden Commit des Zweigs einzeln auf `main`; dass sie
zusammen eingespielt werden, steht dann nicht mehr im Verlauf, und Migrationen,
die im Zweig nicht der Reihe nach entstanden sind, hielten die Auslieferung an.

### Was der Betrieb davon merkt

**Beim Kaltstart nichts:** wer die App öffnet, bekommt die neue Fassung ohne
Rückfrage. Es kann nichts verlorengehen, weil noch nichts eingegeben wurde.

**Beim Fortsetzen wird gefragt.** Wer mitten in einem Handwerksschein steht,
bekommt eine Leiste „neue Fassung“ und entscheidet selbst — ein
selbsttätiger Neustart würfe ihm die Unterschrift weg, ausgelöst von einem
Deploy, mit dem er nichts zu tun hat.

**Nachsehen, was wirklich läuft:** im Kopf der App steht die Fassung (Commit
und Bauzeit). Steckt ein Telefon fest, gibt es dort auch „App erneuern“.

### DIE REGEL, AN DER ALLES HÄNGT: abwärtskompatibel migrieren

**Eine Richtung ist seit dem 20.09.2026 zugemacht, die andere bleibt offen.**

Bis dahin gingen Datenbank und App *gleichzeitig los* — und kamen nicht
gleichzeitig an: die App nach 3 Minuten, die Migrationen nach 7. Dazwischen
lief vier Minuten lang **neue App gegen altes Schema**. Seit der Deploy hinter
den Migrationen hängt, gibt es dieses Fenster nicht mehr.

**Die Gegenrichtung lässt sich nicht zumachen.** Auf den Telefonen läuft die
alte Fassung weiter, bis jemand die App neu öffnet — im Zweifel Tage. Also
läuft dort **alte App gegen neues Schema**, und zwar so lange, wie es dauert.

Jede Änderung muss deshalb **diese Richtung aushalten**:

| Geht immer | Geht nur in zwei Schritten |
| --- | --- |
| Spalte **hinzufügen** (nullable oder mit Vorgabe) | Spalte **umbenennen** |
| Tabelle hinzufügen | Spalte **löschen** |
| Neue Funktion, neue Regel | Spalte **verpflichtend** machen |
| Prüfung **lockern** | Prüfung **verschärfen** bei Bestandsdaten |

**Zwei Schritte heißt:** erstens die neue Form daneben anlegen und beides
schreiben; zweitens — in einem späteren Deploy, wenn alle Geräte die neue
Fassung haben — die alte Form entfernen. Eine Woche dazwischen ist ein
brauchbares Mass; auf einem Telefon, das im Urlaub liegt, läuft die alte
Fassung länger.

> **Die Tabelle gilt weiter, auch mit der Kette.** Sie schützt nicht mehr vor
> den vier Minuten zwischen zwei Abläufen — die gibt es nicht mehr —, sondern
> vor dem Telefon, das seit Freitag im Auto liegt. Wer eine Spalte umbenennt
> und sich auf die Reihenfolge verlässt, hat den falschen Gegner im Blick.

### Wenn etwas schiefgeht

- **Code kaputt** → zwei Schritte, in dieser Reihenfolge:
  1. **Sofort: der Rücksprung in Firebase.** *Firebase-Konsole → Hosting →
     Versionsverlauf (Release history)*, bei der vorigen Fassung im Menü der
     Zeile „Rollback“. Dabei wird nichts gebaut und nichts geprüft; Firebase
     gibt die alten Dateien wieder frei. Welche Fassung welche ist, steht in
     der Meldung jeder Zeile („43bf1df von …“). Danach bestätigen, mit der
     Kennung der **vorigen** Fassung, nicht der letzten:
     ```bash
     node scripts/fassung-live.mjs https://app.senklot.at <Kennung der vorigen Fassung>
     ```
  2. **Danach: `git revert` in einem Pull Request, auf grün warten, mergen.**
     Der Rücksprung ändert `main` nicht: **der nächste Merge liefert den
     kaputten Stand wieder aus**, solange er nicht zurückgenommen ist. Dieser
     Weg allein dauert die Prüfungen des Pull Requests plus 32 bis 43 Minuten.

  **Der Rücksprung nimmt keine Migration zurück.** Die vorige App läuft danach
  gegen das neue Schema — dieselbe Lage wie auf einem Telefon, das die App noch
  nicht neu geöffnet hat. Beides ist nur ungefährlich, solange die Regel oben
  eingehalten ist: abwärtskompatibel migrieren.
  Nimmt der Revert eine schon eingespielte Migration mit, gehört ihre Datei in
  denselben Pull Request zurück; sonst fehlt dem Repository, was im Projekt
  liegt, und `db push` bricht ab.
- **Der Schritt „Ist die neue Fassung live?“ ist rot** → ausgeliefert ist
  trotzdem, was Firebase angenommen hat. Zuerst das Skript noch einmal von Hand
  (oben, Abschnitt 6): vielleicht brauchte die Verteilung nur länger als eine
  Minute. Bleibt es bei der alten Kennung, im Versionsverlauf von Firebase
  nachsehen, welche Fassung freigegeben ist, und *Actions → „Test und Deploy“ →
  Run workflow* auf `main` starten.
- **Migration kaputt** → **kein Zurück durch `git revert`.** Es braucht eine
  NEUE Migration, die zurücknimmt, was die kaputte getan hat. Deshalb laufen
  die Migrationen vorher von null an gegen eine frische Datenbank.
- **Daten kaputt** → Point-in-Time-Recovery im Supabase-Projekt (kostenpflichtiger
  Zusatz, siehe Checkliste) oder der nächtliche Stand aus der Sicherung. Der
  Rücklauf füllt eine Datenbank, er baut keine: zuerst ein frisches Projekt
  mit den Migrationen, dann der Rücklauf.

### Wann eingespielt wird

**Nicht Freitag um 16 Uhr, und nicht während der Monatsabrechnung.** Der
Vormittag ist die ungünstigste Zeit — da sind die Monteure auf der Baustelle
und buchen. Am ruhigsten ist der frühe Nachmittag: die Werkstatt ist unterwegs,
das Büro ist da und erreichbar, falls etwas auffällt.

---

## DSGVO-Checkliste vor dem echten Betrieb

- ☐ **Supabase-Projekt in der EU**, nachweisbar für den AV-Vertrag.
- ☐ **Point-in-Time-Recovery** aktiv (kostenpflichtiger Zusatz).
- ☐ **AV-Verträge**: Supabase (Datenbank, Anmeldung, Speicher), Google
  (Firebase Hosting und FCM), der Anbieter der Sicherung außer Haus.
- ☐ **Verzeichnis der Verarbeitungstätigkeiten** und TOMs.
- ✅ **Datenexport je Betrieb**: *Einstellungen → Datensicherung → Alle Daten
  herunterladen*. Die Sammlungsliste kommt aus dem Katalog der Datenbank, nicht
  aus einer Datei, die jemand pflegt — eine vergessene Tabelle wäre sonst eine
  unvollständige Auskunft.
- ☐ **Zweiter Datenstandort**: siehe Schritt 5. Der Haken gehört gesetzt, wenn
  die Sicherung außerhalb des Supabase-Projekts liegt.
- ☐ **§ 96 ArbVG**: reine Zeiterfassung ist unkritisch. **Kein GPS, solange
  keine Betriebsvereinbarung vorliegt** — eine Ortung nachzurüsten ist
  technisch eine Stunde und rechtlich ein halbes Jahr.
- ☐ **Firmenstammdaten** hinterlegen (Briefkopf, IBAN, UID, Logo): sie stehen
  auf jeder Rechnung und jedem Schein.

---

## Häufige Stolpersteine

- **Die App startet gar nicht** → `VITE_SUPABASE_URL` oder
  `VITE_SUPABASE_ANON_KEY` fehlt. Absichtlich ein harter Abbruch mit Meldung:
  eine App, die startet und erst beim ersten Speichern scheitert, kostet mehr
  Zeit.
- **Anmeldung geht, aber jede Liste ist leer** → im Token fehlen Betrieb oder
  Rolle. Einmal ab- und wieder anmelden; bleibt es, hat der Trigger die
  Belegschaftszeile nicht gesehen.
- **„Keine Meldungen aufs Telefon“** → auf iOS gibt es Web-Push erst ab
  iOS 16.4 und **nur**, wenn die App über „Zum Home-Bildschirm“ installiert
  wurde. Im Safari-Tab bleibt es still; das ist eine Eigenheit von iOS und wird
  in den Einstellungen erklärt.
- **Die Sicherung meldet „halb eingerichtet“** → eines der fünf
  `SICHERUNG_S3_*`-Geheimnisse fehlt. Die Meldung nennt es beim Namen.
