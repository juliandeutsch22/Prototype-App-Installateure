import { readdirSync, readFileSync } from 'node:fs';

/**
 * EINE FARBROLLE, DIE AUCH MIT DECKKRAFT FUNKTIONIERT.
 *
 * DER FEHLER, DEN DAS BEHEBT. Die Farben stehen als Design-Tokens in
 * `index.css`, und zwar als Hex (`--brand: #0f4552`). Schreibt man dann
 * irgendwo `bg-ink/40` oder `text-brand-fg/85`, kann Tailwind die Deckkraft
 * NICHT anwenden: es müsste dafür an die einzelnen Farbkanäle heran, und aus
 * einem Hex in einer CSS-Variablen kommt es nicht heran. Heraus kommt eine
 * ungültige Farbangabe — und der Browser nimmt dann, was er sonst genommen
 * hätte.
 *
 * Das war KEIN Schönheitsfehler. Nachgemessen im Browser:
 *
 *   text-brand-fg/85   sollte weiss sein  →  rgb(15, 23, 42), also fast schwarz
 *   bg-ink/40          sollte abdunkeln   →  vollständig durchsichtig
 *   border-warning/30  sollte zart sein   →  die Standard-Rahmenfarbe
 *
 * Genau so ist es aufgefallen: „Mitarbeiter-Portal" stand dunkel auf dem
 * blauen Band statt weiss. Und der Abdunkler hinter jedem Bestätigungsdialog
 * fehlte ersatzlos.
 *
 * WARUM `color-mix` UND NICHT KANALWERTE. Der übliche Weg wäre, die Tokens
 * als „0 51 102" abzulegen und hier `rgb(var(--brand) / <alpha-value>)` zu
 * schreiben. Das hätte aber `applyBranding` mitgerissen: die Funktion setzt
 * die Firmenfarben zur Laufzeit als HEX in dieselben Variablen — jedes
 * gebrandete Konto hätte danach gar keine Farben mehr. `color-mix` rechnet
 * direkt auf der Hex-Farbe und lässt Tokens wie Branding unberührt.
 *
 * WAS PASSIERT, WENN EIN BROWSER `color-mix` NICHT KENNT (vor Safari 16.2):
 * die Angabe ist ungültig und wird verworfen — also genau der Zustand von
 * heute. Schlimmer kann es dadurch nicht werden.
 */
function token(name) {
  return ({ opacityValue }) => {
    /*
     * OHNE DECKKRAFT BLEIBT ALLES, WIE ES WAR — und das ist wichtig.
     *
     * Tailwind ruft diese Funktion AUCH fuer die gewoehnliche Farbklasse auf
     * und reicht dabei `var(--tw-bg-opacity, 1)` durch. Gaebe man das an
     * `color-mix` weiter, liefe plötzlich JEDE Farbe der App darüber — und
     * auf einem Browser ohne `color-mix` (vor Safari 16.2) waeren dann auch
     * die Farben kaputt, die heute stimmen. Genau das darf eine Reparatur
     * nicht tun.
     *
     * So beruehrt die Aenderung nur die rund sechzig Stellen mit einem
     * Deckkraft-Zusatz — also genau die, die ohnehin nicht funktionieren.
     * Auf einem alten Browser bleiben sie, was sie heute sind.
     *
     * Die alten Utilities `bg-opacity-50` und Geschwister kommen im Quelltext
     * nicht vor (nachgesehen); sie waeren der einzige Fall, den diese
     * Verkuerzung kosten wuerde.
     */
    if (opacityValue === undefined || String(opacityValue).includes('var(--tw-')) {
      return `var(${name})`;
    }
    return `color-mix(in srgb, var(${name}) calc(${opacityValue} * 100%), transparent)`;
  };
}

/**
 * `!eintrag` IST IM QUELLTEXT EINE VERNEINUNG (`if (!eintrag)`), für Tailwind
 * aber „die Klasse `eintrag`, wichtig“: es legte von jeder Regel mit
 * `.eintrag` eine Fassung mit `!important` an. In einer Aufzählung
 * `:is(.eintrag, .eintrag-konflikt)` galt die auch für den Konflikt — „fehlt:
 * …“ stand im Wochenplan grau statt in Warnfarbe (Paket 17).
 *
 * Gesperrt ist deshalb jede Klasse aus unseren Stilen: über dreißig heißen
 * wie eine Variable (`zeile`, `inhalt`, `link` …), und die nächste käme sonst
 * wieder unbemerkt dazu. Wichtig macht man eine eigene Klasse im Stil selbst.
 * Die Klassen von Tailwind (`!p-0`) bleiben erlaubt (`wichtigFalle.test.ts`).
 */
function verneinteKlassen() {
  const wurzel = new URL('./src/', import.meta.url);
  const stile = readdirSync(new URL('styles/', wurzel)).filter((d) => d.endsWith('.css')).map((d) => `styles/${d}`);
  const namen = ['index.css', ...stile].flatMap((d) =>
    [...readFileSync(new URL(d, wurzel), 'utf8').matchAll(/\.([a-z][a-z0-9_-]*)/g)].map((t) => `!${t[1]}`));
  return [...new Set(namen)];
}

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  blocklist: verneinteKlassen(),
  // Gatet alle hover:-Utilities hinter @media (hover: hover), damit Touch
  // (Baustelle) keine klebrigen Hover-Zustände auslöst.
  future: { hoverOnlyWhenSupported: true },
  theme: {
    /*
      DIE BREITEN DER LINIE „LOT“: Handy bis 759, Tablet 760 bis 1.199,
      Schreibtisch ab 1.200 px (src/lib/breiten.ts). `md` ist damit das
      Tablet, `lg` der Schreibtisch; `sm` bleibt für das breite Telefon quer.
    */
    screens: { sm: '640px', md: '760px', lg: '1200px', xl: '1440px' },
    // Außerhalb von `extend`: sonst gäbe es Tailwinds eigene Stufen (`sm`, 14 px) weiter (E97).
    fontSize: {
      // DIE SCHRIFTSKALA NACH ROLLEN (E97, 17.11.2026) — die Werte stehen
      // als `--groesse-*` in index.css. `xs` Dachzeile/Marke (12 px),
      // `meta` Begleitung (13 px), `fliess` Inhalt (15 px), `base` Feld
      // (16 px). Die Zwischenstufe `sm` (14 px) gibt es nicht mehr: sie
      // stand neben 13 und 15 für dieselben Rollen (schriftskala.test.ts).
      xs: ['var(--groesse-klein)', { lineHeight: '1rem' }],
      meta: ['var(--groesse-begleit)', { lineHeight: '1.125rem' }],
      fliess: ['var(--groesse-inhalt)', { lineHeight: '1.375rem' }],
      base: ['var(--groesse-feld)', { lineHeight: '1.5rem' }],
      // Titel nach Rollen (E-V2, style.md „Titelskala“): `lg` ein hervorgehobener
      // Wert, `xl` Blatt, Fenster und Sperrseite, `2xl`/`3xl` Seite am Handy und ab dem Tablet.
      lg: ['1.125rem', { lineHeight: '1.6rem' }],
      xl: ['1.375rem', { lineHeight: '1.75rem' }],
      '2xl': ['1.75rem', { lineHeight: '2.1rem' }],
      '3xl': ['1.875rem', { lineHeight: '2.25rem' }],
    },
    extend: {
      colors: {
        // Alle Farbrollen lesen Design-Tokens (siehe index.css / applyBranding).
        // `brand-fixed` ist die Ausnahme: die Farbe des PRODUKTS, an die
        // `applyBranding` nicht herangeht (siehe index.css).
        brand: { DEFAULT: token('--brand'), fg: token('--brand-fg'), fixed: token('--brand-fixed') },
        accent: { DEFAULT: token('--accent'), fg: token('--accent-fg') },
        bg: token('--bg'),
        surface: { DEFAULT: token('--surface'), 2: token('--surface-2'), 3: token('--surface-3') },
        ink: { DEFAULT: token('--text'), muted: token('--text-muted'), placeholder: token('--text-placeholder') },
        line: { DEFAULT: token('--border'), strong: token('--border-strong') },
        success: { DEFAULT: token('--success'), bg: token('--success-bg') },
        warning: { DEFAULT: token('--warning'), bg: token('--warning-bg') },
        danger: { DEFAULT: token('--danger'), bg: token('--danger-bg') },
        info: { DEFAULT: token('--info'), bg: token('--info-bg') },
        // Die festen Töne der Oberfläche (siehe index.css): sie sind NICHT
        // mandantenfähig und tragen alles Strukturelle. Nur `accent-deep`
        // darf davon Text tragen — `accent-bright` erreicht auf Weiß keine
        // 4,5:1 und ist reine Fläche.
        'ink-deep': token('--ink-deep'),
        'accent-deep': token('--accent-deep'),
        'accent-bright': token('--accent-bright'),
        navi: { DEFAULT: token('--navi'), tief: token('--navi-tief'), text: token('--navi-text'), gruppe: token('--navi-gruppe'), linie: token('--navi-linie') },
        petrol: { DEFAULT: token('--petrol'), tief: token('--petrol-tief'), hell: token('--petrol-hell') },
      },
      /*
        KEIN `backgroundImage` MEHR. Hier standen vier Verläufe als Rollen.
        Seit der Marke Senklot gilt Fläche statt Verlauf — und `brand-mid`
        und die Mint-Familie sind mit ihnen gegangen, weil sie ausser in
        ihnen nirgends vorkamen.
      */
      borderRadius: {
        sm: 'var(--radius-sm)',
        DEFAULT: 'var(--radius)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-lg)',
        pill: 'var(--radius-pill)',
        zeichen: 'var(--radius-zeichen)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        DEFAULT: 'var(--shadow)',
        lg: 'var(--shadow-lg)',
      },
      /*
        HALBFETT IST SEIT DER PLANLINIE (E30) DAS GEWICHT DER TITEL, 500. Eine
        Stelle statt neunzig Klassen; `font-firma` (600) bleibt dem Namen des
        Betriebs vorbehalten.
      */
      fontWeight: {
        semibold: 'var(--gewicht-titel)',
        firma: '600',
      },
      fontFamily: {
        // V10: DM Sans self-gehostet (siehe main.tsx), System-Schriften als Fallback.
        sans: ['DM Sans', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        // V10: größere Seiten- und Bereichstitel in Source Serif 4, regulär — nie für Bedienung, Tabellen oder Zeitwerte.
        titel: ['"Source Serif 4"', 'Georgia', 'Cambria', 'Times New Roman', 'serif'],
        // Gemessenes (Nummern, Beträge, Stunden) in IBM Plex Mono, lokal ausgeliefert (main.tsx).
        mono: ['IBM Plex Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      minHeight: { touch: '48px' },
      minWidth: { touch: '48px' },
    },
  },
  plugins: [],
};
