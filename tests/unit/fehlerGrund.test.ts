/**
 * Was eine Maske sagt, wenn der Server ablehnt.
 *
 * Die Meldungen unten sind die echten — abgefragt am 24.09.2026 gegen die
 * örtliche Datenbank (doppelte Baustellennummer, Anlegen ohne Recht). Ein
 * vorübergehender Fehler darf nach „noch einmal" klingen, eine Ablehnung
 * nicht: die scheitert beim zweiten Mal genauso.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { grundAus, einblickNurLesend } from '@/lib/fehlerGrund';

const ERSATZ = 'Die Baustelle konnte nicht gespeichert werden.';

afterEach(() => einblickNurLesend(false));

describe('grundAus', () => {
  it('lässt den Grund unserer Datenbank unverändert durch', () => {
    expect(grundAus(new Error('Urlaub wird beantragt und genehmigt, nicht direkt gebucht'), ERSATZ)).toBe(
      'Urlaub wird beantragt und genehmigt, nicht direkt gebucht',
    );
    expect(grundAus(new Error('Dieser Supportzugang darf lesen und sonst nichts'), ERSATZ)).toBe(
      'Dieser Supportzugang darf lesen und sonst nichts',
    );
  });

  it('übersetzt einen doppelten Wert — mit dem Satz der Maske, wenn sie einen hat', () => {
    const doppelt = new Error('duplicate key value violates unique constraint "projects_nummer_je_betrieb"');
    expect(grundAus(doppelt, ERSATZ)).toMatch(/^Das gibt es schon/);
    expect(grundAus(doppelt, ERSATZ, { doppelt: 'Die Nummer B-1 ist schon vergeben.' })).toBe(
      'Die Nummer B-1 ist schon vergeben.',
    );
  });

  it('nennt ein fehlendes Recht — und im Einblick den Einblick', () => {
    const rls = new Error('new row violates row-level security policy for table "projects"');
    expect(grundAus(rls, ERSATZ)).toMatch(/^Dafür fehlt die Berechtigung/);
    einblickNurLesend(true);
    expect(grundAus(rls, ERSATZ)).toMatch(/^Im Einblick wird nur gelesen/);
    expect(
      grundAus(new Error('Kein Datensatz in customers geändert — es gibt ihn nicht, oder er gehört nicht zu diesem Betrieb.'), ERSATZ),
    ).toMatch(/^Im Einblick wird nur gelesen/);
  });

  it('sagt bei fehlendem Netz, dass es am Netz liegt', () => {
    expect(grundAus(new TypeError('Failed to fetch'), ERSATZ)).toBe(
      `${ERSATZ} Keine Verbindung zum Server — bitte noch einmal, sobald das Netz wieder da ist.`,
    );
  });

  it('verschluckt andere technische Meldungen hinter dem Satz der Maske', () => {
    expect(
      grundAus(new Error('insert or update on table "projects" violates foreign key constraint "x"'), ERSATZ),
    ).toBe(ERSATZ);
    expect(grundAus(new Error('null value in column "customer_name" violates not-null constraint'), ERSATZ)).toBe(
      `${ERSATZ} Eine Angabe fehlt oder hat die falsche Form.`,
    );
    expect(grundAus(undefined, ERSATZ)).toBe(ERSATZ);
    expect(grundAus(new Error(''), ERSATZ)).toBe(ERSATZ);
  });

  /*
    TESTBERICHT RUNDE 7, R7-G1: der Monteur tippte auf einen Plan, den das
    Büro eben auf „Nur fürs Büro“ gestellt hatte, und las in Rot „Object not
    found“ — den rohen Satz des Dateispeichers.
  */
  it('übersetzt „Object not found“ des Dateispeichers in den Satz der Stelle', () => {
    expect(grundAus(new Error('Object not found'), ERSATZ)).toBe(ERSATZ);
    expect(grundAus(new Error('Bucket not found'), ERSATZ)).toBe(ERSATZ);
  });

  // D3-17: ohne „is not“, „iterable“ und „properties“ stand der erste Satz so im Kontoauszug.
  it('verschluckt Programmfehler des Browsers', () => {
    for (const t of [
      'genannt is not iterable',
      "Cannot read properties of undefined (reading 'zeilen')",
      'undefined is not an object (evaluating e.zeilen)',
      'Spread syntax requires ...iterable[Symbol.iterator] to be a function',
    ]) expect(grundAus(new TypeError(t), ERSATZ), t).toBe(ERSATZ);
  });

  // 25.12.2026: beide Sätze der Bibliothek standen so in der Plattform.
  it('eine Edge Function ohne Antwort oder ohne Text zeigt keinen englischen Satz', () => {
    expect(grundAus(new Error('Failed to send a request to the Edge Function'), ERSATZ)).toBe(
      `${ERSATZ} Keine Verbindung zum Server — bitte noch einmal, sobald das Netz wieder da ist.`,
    );
    expect(grundAus(new Error('Edge Function returned a non-2xx status code'), ERSATZ)).toBe(ERSATZ);
  });

  it('nennt zu viele Versuche beim Namen', () => {
    for (const t of ['Request rate limit reached', 'For security purposes, you can only request this after 30 seconds.']) {
      expect(grundAus(new Error(t), ERSATZ), t).toMatch(/^Zu viele Versuche/);
    }
  });

  it('behält unseren Satz vor dem Maschinentext — der Ersatz kehrte die Aussage um', () => {
    expect(grundAus(new Error('Das Passwort wurde gesetzt, der Protokolleintrag aber abgewiesen: canceling statement due to statement timeout'), 'Das Passwort wurde nicht gesetzt.'))
      .toBe('Das Passwort wurde gesetzt, der Protokolleintrag aber abgewiesen.');
    expect(grundAus(new Error('Die Dateien ließen sich nicht vollständig löschen; die Zeilen sind unberührt. TypeError: error sending request for url'), ERSATZ))
      .toBe('Die Dateien ließen sich nicht vollständig löschen; die Zeilen sind unberührt.');
    // Kein deutscher Satz davor: es bleibt beim Satz der Maske.
    expect(grundAus(new Error('PGRST200: Could not find a relationship for the column'), ERSATZ)).toBe(ERSATZ);
  });

  it('bleibt gleich: deutsche Gründe der Datenbank kommen wörtlich an', () => {
    for (const t of [
      'Diese Baustelle ist abgeschlossen — Buchungen sind nicht mehr möglich.',
      'Der Monat 11/2026 ist abgeschlossen.',
      'Die Menge ist nicht mehr frei: 3 Stk sind reserviert.',
      'Eigenschaften und Rechte pflegt die Geschäftsführung.',
    ]) expect(grundAus(new Error(t), ERSATZ), t).toBe(t);
  });

  it('Gegenprobe: ein verständlicher deutscher Grund bleibt stehen', () => {
    expect(grundAus(new Error('Diese Rechnung ist auf einer anderen abgezogen.'), ERSATZ)).toBe('Diese Rechnung ist auf einer anderen abgezogen.');
  });
});
