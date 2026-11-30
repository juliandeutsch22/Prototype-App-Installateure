/**
 * JEDE ANFRAGE DER PRÜFUNGEN AUF EIGENER VERBINDUNG (30.11.2026).
 *
 * Node hält eine Verbindung zum Stapel nach der Antwort offen und schickt die
 * nächste Anfrage darüber. Schließt die Gegenseite sie im selben Augenblick —
 * Kong lädt neu, ein Arbeiter endet —, geht die Anfrage verloren:
 * „fetch failed — other side closed“. In der CI traf das in zwei Läufen
 * hintereinander je eine Datei (`ruecklass`, `zeitAufteilen`), in den
 * Prüfungen, nicht in der App. Ohne Wiederverwendung gibt es diesen Wettlauf
 * nicht; gegen den Stapel auf demselben Rechner kostet eine neue Verbindung
 * je Anfrage nichts Messbares.
 *
 * Nur die Prüfungen gegen die Datenbank: die App läuft im Browser, und der
 * wiederholt eine solche Anfrage selbst. Node bringt dieselbe undici-Fassung
 * mit (`process.versions.undici`), darum gilt der Verteiler auch für das
 * eingebaute `fetch`.
 */
import { Agent, setGlobalDispatcher } from 'undici';

// `pipelining: 0` heißt bei undici: keine Verbindung offen halten.
setGlobalDispatcher(new Agent({ pipelining: 0 }));
