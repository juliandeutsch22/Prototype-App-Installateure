/**
 * Kunden aus CSV lesen — so, wie die Dateien wirklich aussehen.
 *
 * Excel in Österreich speichert mit Strichpunkt, Outlook mit Komma, manche
 * Programme mit Tabulator; Adressen stehen in Anführungszeichen, weil ein
 * Strichpunkt darin vorkommt; Notizen haben Zeilenumbrüche. Und keine Zeile,
 * die nicht passt, geht still verloren oder wird still „repariert".
 */
import { describe, it, expect } from 'vitest';
import { liesCsv, pruefeKunden, spaltenSchluessel, VORLAGE, HOECHSTENS } from '@/features/customers/kundenCsv';

const probe = (text: string) => pruefeKunden(liesCsv(text));

describe('CSV lesen', () => {
  it('erkennt Strichpunkt, Komma und Tabulator an der Kopfzeile', () => {
    expect(liesCsv('Name;Ort\nHuber;Wien')).toEqual([['Name', 'Ort'], ['Huber', 'Wien']]);
    expect(liesCsv('Name,Ort\r\nHuber,Wien\r\n')).toEqual([['Name', 'Ort'], ['Huber', 'Wien']]);
    expect(liesCsv('Name\tOrt\nHuber\tWien')).toEqual([['Name', 'Ort'], ['Huber', 'Wien']]);
  });

  it('versteht Anführungszeichen — mit Trenner, verdoppeltem Zeichen und Zeilenumbruch darin', () => {
    const z = liesCsv('\uFEFFName;Notiz\n"Huber; Franz";"Sagt ""Servus""\nzweite Zeile"\nMaier;');
    expect(z).toEqual([
      ['Name', 'Notiz'],
      ['Huber; Franz', 'Sagt "Servus"\nzweite Zeile'],
      ['Maier', ''],
    ]);
  });

  it('vergleicht Spaltennamen ohne Satzzeichen, Groß-/Kleinschreibung und ß', () => {
    expect(spaltenSchluessel('E-Mail')).toBe('email');
    expect(spaltenSchluessel('Straße')).toBe('strasse');
    expect(spaltenSchluessel(' UID-Nr. ')).toBe('uidnr');
  });
});

describe('Probelauf', () => {
  it('liest die eigene Vorlage vollständig', () => {
    const p = probe(VORLAGE);
    expect(p.fehler).toEqual([]);
    expect(p.ignoriert).toEqual([]);
    expect(p.kunden.map((k) => k.kunde)).toEqual([
      expect.objectContaining({
        name: 'Muster Bau GmbH', contactName: 'Anna Muster', address: 'Hauptstraße 1, 1010 Wien',
        contactPhone: '+43 1 234567', email: 'office@muster.at', vatId: 'ATU12345678',
      }),
      expect.objectContaining({
        name: 'Franz Huber', contactName: '', address: 'Dorfweg 3, 3100 St. Pölten',
        notes: 'Schlüssel beim Nachbarn',
      }),
    ]);
    expect(p.kunden.map((k) => k.zeile)).toEqual([2, 3]);
  });

  it('nimmt „Name“ als Nachnamen, wenn ein Vorname daneben steht', () => {
    expect(probe('Vorname;Name\nFranz;Huber').kunden[0].kunde.name).toBe('Franz Huber');
    expect(probe('Name\nFamilie Huber').kunden[0].kunde.name).toBe('Familie Huber');
  });

  it('fügt Telefonnummern zusammen, lässt Österreich weg und nennt ein anderes Land', () => {
    const k = probe('Name;Tel.;Handy;Straße;PLZ;Ort;Land\nHuber;01 234;0664 1;Weg 1;80331;München;Deutschland\nMaier;;0664 2;Gasse 2;1010;Wien;Österreich')
      .kunden.map((x) => x.kunde);
    expect(k[0].contactPhone).toBe('01 234 / 0664 1');
    expect(k[0].address).toBe('Weg 1, 80331 München, Deutschland');
    expect(k[1].address).toBe('Gasse 2, 1010 Wien');
  });

  /*
    BEWUSST ANGEPASST (Durchsicht 15.11.2026, A12): die Kundennummer ging als
    Satz in die Notiz, obwohl es seit M12 ein Feld dafür gibt. Geschützt
    bleibt, dass sie ankommt und dass Unbekanntes genannt wird.
  */
  it('übernimmt die Kundennummer des Altsystems in ihr Feld — und nennt, was ignoriert wird', () => {
    const p = probe('Kd.-Nr.;Name;Umsatz 2024\n4711;Huber;12000');
    expect(p.kunden[0].kunde).toMatchObject({ kundennummer: '4711', notes: '' });
    expect(p.ignoriert).toEqual(['Umsatz 2024']);
  });

  /* A12: die Kundenart — aus der Datei, aus der UID oder offen; nie geraten. */
  it('liest die Kundenart, nimmt bei einer UID „Unternehmen“ an und meldet Unbekanntes', () => {
    const p = probe('Name;Kundenart;UID\nHuber;Privatkunde;\nBau GmbH;;ATU12345678\nMaier;;\nBerger;Verein;');
    expect(p.kunden.map((k) => [k.kunde.name, k.kunde.kundenart])).toEqual([
      ['Huber', 'privat'], ['Bau GmbH', 'unternehmen'], ['Maier', null],
    ]);
    expect(p.fehler).toEqual([expect.objectContaining({ zeile: 5, grund: 'Kundenart „Verein“ ist weder privat noch Unternehmen' })]);
  });

  it('gibt die Anschrift auch in ihren Teilen mit', () => {
    const k = probe('Name;Straße;Hausnummer;PLZ;Ort\nHuber;Weg;1;1010;Wien').kunden[0].kunde;
    expect(k).toMatchObject({ address: 'Weg 1, 1010 Wien', strasse: 'Weg 1', plz: '1010', ort: 'Wien' });
  });

  /* G-11: Zahlungsziel, Skonto und Nachlass standen in der Datei des Altprogramms und blieben liegen. */
  it('liest Zahlungsziel, Skonto und Nachlass, mit und ohne Einheit in der Zelle', () => {
    const p = probe(
      'Name;Zahlungsziel;Skonto %;Skontotage;Rabatt;Rabattbezeichnung\n' +
      'Hausverwaltung;30 Tage;;;;\nBauträger;60;3 %;14;2,5;Rahmenvertrag\nOhne Skonto;;0;0;0;\nLeer;;;;;',
    );
    expect(p.fehler).toEqual([]);
    expect(p.ignoriert).toEqual([]);
    expect(p.kunden[0].kunde).toMatchObject({ zahlungszielTage: 30 });
    expect(p.kunden[1].kunde).toMatchObject({
      zahlungszielTage: 60, skontoProzent: 3, skontoTage: 14, nachlassProzent: 2.5, nachlassBezeichnung: 'Rahmenvertrag',
    });
    // Skonto 0 % ist eine Angabe („bekommt keinen“); eine Null bei Frist und Nachlass sagt nichts.
    expect(p.kunden[2].kunde.skontoProzent).toBe(0);
    for (const feld of ['skontoTage', 'nachlassProzent']) expect(p.kunden[2].kunde).not.toHaveProperty(feld);
    // Ohne Angabe bleibt der Kunde „wie der Betrieb“ — genau wie bei einer Datei ohne diese Spalten.
    expect(p.kunden[3].kunde).toEqual(probe('Name\nLeer').kunden[0].kunde);
  });

  it('meldet unmögliche Konditionen je Zeile und übernimmt die übrigen', () => {
    const p = probe(
      'Name;Zahlungsziel;Skonto;Skontofrist;Nachlass;Nachlass-Bezeichnung\n' +
      'A;bald;;;;\nB;400;;;;\nC;;3;;;\nD;;;14;;\nE;;;;120;\nF;;;;;Stammkunde\nG;14,5;;;;\nH;30;2;8;5;',
    );
    expect(p.kunden.map((k) => k.kunde.name)).toEqual(['H']);
    expect(p.fehler.map((f) => [f.zeile, f.grund])).toEqual([
      [2, 'Zahlungsziel: „bald“ ist keine Zahl.'],
      [3, 'Das Zahlungsziel geht von 0 bis 365 Tagen.'],
      [4, 'Zum Skonto gehört die Frist in Tagen.'],
      [5, 'Zur Skontofrist gehört der Skonto in Prozent.'],
      [6, 'Der Nachlass muss zwischen 0 und 100 % liegen.'],
      [7, 'Zur Bezeichnung gehört der Nachlass in Prozent.'],
      [8, 'Das Zahlungsziel geht von 0 bis 365 Tagen.'],
    ]);
  });

  it('meldet jede fehlerhafte Zeile mit Zeile und Grund — und übernimmt sie nicht', () => {
    const p = probe(
      'Name;E-Mail;UID\n' +
      ';x@y.at;\n' +
      'Huber;keine-adresse;\n' +
      'Maier;;ATU1234\n' +
      'Berger;b@b.at;atu 12345678\n' +
      '  huber  ;;\n' +
      '\n' +
      'Holzer;h@h.at;DE123456789\n',
    );
    expect(p.fehler.map((f) => [f.zeile, f.grund])).toEqual([
      [2, 'Kein Name'],
      [3, 'E-Mail-Adresse „keine-adresse“ ist ungültig'],
      [4, '„ATU1234“: Eine österreichische UID-Nummer ist „ATU“ und acht Ziffern, z. B. ATU12345678.'],
    ]);
    // Huber in Zeile 3 war fehlerhaft — die zweite Schreibweise in Zeile 6 ist damit die erste gültige.
    expect(p.kunden.map((k) => [k.zeile, k.kunde.name, k.kunde.vatId])).toEqual([
      [5, 'Berger', 'ATU12345678'],
      [6, 'huber', ''],
      [8, 'Holzer', 'DE123456789'],
    ]);
  });

  it('nimmt denselben Kunden nur einmal — der zweite steht mit Verweis da', () => {
    const p = probe('Name\nFamilie Huber\nMaier\nfamilie   HUBER');
    expect(p.kunden).toHaveLength(2);
    expect(p.fehler).toEqual([
      { zeile: 4, grund: '„familie   HUBER“ steht schon in Zeile 2', inhalt: 'familie   HUBER' },
    ]);
  });

  it('bricht ab, wenn es keine Namensspalte gibt, die Datei leer oder zu groß ist', () => {
    expect(() => probe('Ort;PLZ\nWien;1010')).toThrow(/keine Spalte für den Namen/);
    expect(() => probe('')).toThrow('Die Datei ist leer.');
    const gross = `Name\n${Array.from({ length: HOECHSTENS + 1 }, (_, i) => `K${i}`).join('\n')}`;
    expect(() => probe(gross)).toThrow(`höchstens ${HOECHSTENS} auf einmal. Bitte auf mehrere Dateien aufteilen.`);
  });
});
