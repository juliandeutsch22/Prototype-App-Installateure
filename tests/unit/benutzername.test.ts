/**
 * Anmelden mit Benutzername — die Regeln, die Browser und Edge Function teilen.
 *
 * WAS HIER AUF DEM SPIEL STEHT. Aus dem Namen wird eine Kunstadresse. Wird
 * sie beim Anlegen anders gebildet als beim Anmelden, entsteht ein Konto, in
 * das niemand je hineinkommt — und die Anlage meldet trotzdem Erfolg.
 */
import { describe, it, expect } from 'vitest';
import {
  anmeldeAdresse, benutzernameAus, benutzernameFehler, BENUTZER_DOMAIN,
  benutzernameKandidaten, benutzernameVonName, istBenutzerkonto, kontoAnzeige, kunstadresse,
} from '@shared/benutzername';

describe('Die Kunstadresse', () => {
  it('endet auf einer nie zustellbaren Domain', () => {
    // RFC 2606: `.invalid` gehört niemandem und wird nie zugestellt.
    expect(BENUTZER_DOMAIN.endsWith('.invalid')).toBe(true);
  });

  it('ist beim Anlegen und beim Anmelden dieselbe — auch bei grossem Anfangsbuchstaben', () => {
    expect(anmeldeAdresse('Manfred.Huber')).toBe(kunstadresse('manfred.huber'));
    expect(anmeldeAdresse('  manfred.huber ')).toBe(kunstadresse('manfred.huber'));
  });

  it('lässt eine echte Adresse, wie sie ist', () => {
    expect(anmeldeAdresse('petra@perl.at')).toBe('petra@perl.at');
    expect(istBenutzerkonto('petra@perl.at')).toBe(false);
  });

  it('wird erkannt und zurück in den Namen gelesen', () => {
    const a = kunstadresse('hans-1');
    expect(istBenutzerkonto(a)).toBe(true);
    expect(istBenutzerkonto(a.toUpperCase())).toBe(true);
    expect(benutzernameAus(a)).toBe('hans-1');
    expect(kontoAnzeige(a)).toBe('hans-1');
    expect(kontoAnzeige('petra@perl.at')).toBe('petra@perl.at');
    expect(kontoAnzeige(undefined)).toBe('');
  });

  it('wird nicht mit einer Adresse verwechselt, die nur ähnlich endet', () => {
    expect(istBenutzerkonto(`x@nicht${BENUTZER_DOMAIN}`)).toBe(false);
  });
});

describe('Welche Namen gehen', () => {
  it.each(['manfred', 'manfred.huber', 'm_huber', 'hans-2', 'abc', 'a'.repeat(40)])(
    '„%s“ geht', (n) => expect(benutzernameFehler(n)).toBeNull(),
  );

  it.each([
    ['', /fehlt/],
    ['ab', /mindestens 3/],
    ['a'.repeat(41), /höchstens 40/],
    ['jürgen', /ue/],
    ['max mustermann', /Leerzeichen/],
    ['max@perl', /Erlaubt sind nur/],
    ['.max', /beginnen und enden/],
    ['max-', /beginnen und enden/],
    ['max..huber', /Zwei Punkte/],
  ])('„%s“ geht nicht', (n, grund) => {
    expect(benutzernameFehler(n)).toMatch(grund);
  });
});

describe('E-Mail mit Domain-Endung (Testbericht 30.09.2026, G12)', () => {
  it('nimmt eine vollständige Adresse und die Kunstadresse eines Benutzernamens', async () => {
    const { mailAdresseFehler, kunstadresse } = await import('@shared/benutzername');
    expect(mailAdresseFehler('petra@perl.at')).toBeNull();
    expect(mailAdresseFehler(kunstadresse('petra.huber'))).toBeNull();
  });

  it('weist eine Adresse ohne Endung ab', async () => {
    const { mailAdresseFehler } = await import('@shared/benutzername');
    expect(mailAdresseFehler('petra@perl')).toMatch(/vollständige E-Mail-Adresse/);
    expect(mailAdresseFehler('petra@perl.a')).not.toBeNull();
    expect(mailAdresseFehler('petra perl.at')).not.toBeNull();
  });
});

describe('Startpasswort ohne festes Muster (Testbericht 30.09.2026, G12)', () => {
  it('endet nicht immer gleich und hat Groß-, Kleinbuchstaben und Ziffern', async () => {
    const { generatePassword } = await import('@/lib/auth/provisionUser');
    const pw = Array.from({ length: 40 }, () => generatePassword());
    // Vorher endete jedes auf „A1!“.
    expect(new Set(pw.map((p) => p.slice(-3))).size).toBeGreaterThan(30);
    for (const p of pw) {
      expect(p).toHaveLength(14);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[2-9]/);
      // Keine verwechselbaren Zeichen — es wird am Telefon durchgegeben.
      expect(p).not.toMatch(/[01lIO]/);
    }
  });
});

describe('Ein Vorschlag, wenn der Name nicht geht (S-8)', () => {
  it('aus dem Namen der Person — Umlaute, Akzente und Leerzeichen aufgelöst', () => {
    expect(benutzernameVonName('Thomas Müller')).toBe('thomas.mueller');
    expect(benutzernameVonName('  Zoë  Groß-Šimić ')).toBe('zoe.gross.simic');
    expect(benutzernameVonName('Li')).toBeNull();
    expect(benutzernameVonName('王伟')).toBeNull();
    expect(benutzernameFehler(benutzernameVonName('Maximilian Alexander Freiherr von Hohenstein')!)).toBeNull();
  });

  it('zuerst der Name selbst, dann mit Ziffer — jeder besteht dieselbe Prüfung', () => {
    const k = benutzernameKandidaten('thomas.mueller');
    expect(k.slice(0, 3)).toEqual(['thomas.mueller', 'thomas.mueller2', 'thomas.mueller3']);
    const lang = benutzernameKandidaten('a'.repeat(40));
    expect(lang).toHaveLength(99);
    expect(lang.every((n) => benutzernameFehler(n) === null)).toBe(true);
  });
});
