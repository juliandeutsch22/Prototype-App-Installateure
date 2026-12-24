/**
 * Der Sender für den Handwerksschein ohne Netz (E49): Aufrufe, Hochladen,
 * Entfernen.
 *
 * Wie bei den Zeilen hängt alles an der Einordnung. Drei Dinge sind neu und
 * werden hier festgehalten:
 *   - nur Aufrufe und Eimer aus der festen Liste gehen hinaus;
 *   - ein zweites Zustellen DERSELBEN Unterschrift ist kein Verlust;
 *   - der Speicher spricht HTTP statt Datenbankcodes.
 * Gegenprobe: mit dem Sender von `main` gehen alle drei Arten als Zeile an
 * `from(...).update` und werden falsch eingeordnet.
 */
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseSender, AUFRUFE_OHNE_EMPFANG, EIMER_OHNE_EMPFANG } from '@/lib/sync/supabaseSender';
import type { Sendung } from '@/lib/sync/ausgangsfach';

type Fehler = { code?: string; message?: string } | null;

function client({
  rpc = { error: null },
  stand = { data: null, error: null },
  upload = { error: null },
  remove = { error: null },
  liste = [],
}: {
  rpc?: { data?: unknown; error: Fehler; status?: number };
  stand?: { data: unknown; error: Fehler };
  upload?: { error: unknown };
  remove?: { error: unknown };
  liste?: { name: string }[];
}) {
  // Die Kette endet wie in der Bibliothek mit dem Abbruchsignal des Senders.
  const aufrufe = { rpc: vi.fn(() => ({ abortSignal: async () => rpc })), upload: vi.fn(async () => upload), remove: vi.fn(async () => remove) };
  const c = {
    rpc: aufrufe.rpc,
    from: () => ({ select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle: async () => stand }) }) }) }),
    storage: { from: () => ({ upload: aufrufe.upload, remove: aufrufe.remove, list: async () => ({ data: liste, error: null }) }) },
  } as unknown as SupabaseClient;
  return { c, aufrufe };
}

const monteur = { name: 'Max', bild: 'x', geraetZeit: 1_778_000_000_000 };
const kunde = { name: 'Frau Keller', bild: 'y', geraetZeit: 1_778_000_000_000 };
const aufruf = (funktion: string, parameter: Record<string, unknown> = { p_id: 's1' }): Sendung => ({
  tabelle: 'work_sheets', art: 'aufruf', zeile: 's1', daten: { funktion, parameter }, versuche: 0, angelegt: 0,
});
const unterschreiben = aufruf('schein_unterschreiben', { p_id: 's1', p_monteur: monteur, p_kunde: kunde });
const hochladen: Sendung = {
  tabelle: 'scheinfotos', art: 'hochladen', zeile: 'scheine/perl/s1/a.jpg', versuche: 0, angelegt: 0,
  daten: { eimer: 'scheinfotos', pfad: 'scheine/perl/s1/a.jpg', inhalt: new TextEncoder().encode('bild').buffer, inhaltsart: 'image/jpeg', schein: 's1' },
};
const entfernen: Sendung = {
  tabelle: 'scheinfotos', art: 'entfernen', zeile: 'scheine/perl/s1/a.jpg', versuche: 0, angelegt: 0,
  daten: { eimer: 'scheinfotos', pfade: ['scheine/perl/s1/a.jpg'] },
};

describe('Aufrufe', () => {
  it('nur ausdrücklich idempotente Funktionen von Schein, Timer und Nachricht gehen hinaus', async () => {
    // M10/B09 hat `nachricht_senden` bewusst dazugenommen (idempotent, `nachrichten.test.ts`).
    expect([...AUFRUFE_OHNE_EMPFANG]).toEqual([
      'schein_speichern', 'schein_unterschreiben', 'zeit_timer_befehl', 'zeit_timer_buchen', 'zeit_timer_zeitraum_buchen', 'zeit_timer_abschnitt_verwerfen', 'nachricht_senden',
    ]);
    const { c, aufrufe } = client({});
    expect(await supabaseSender(c)(aufruf('schein_speichern'))).toEqual({ art: 'ok' });
    expect(aufrufe.rpc).toHaveBeenCalledWith('schein_speichern', { p_id: 's1' });

    const fremd = await supabaseSender(c)(aufruf('lager_buchen'));
    expect(fremd.art).toBe('abgelehnt');
    expect(aufrufe.rpc).toHaveBeenCalledTimes(1);
  });

  it('ordnet Fehler wie bei den Zeilen ein', async () => {
    const art = async (rpc: { error: Fehler; status?: number }) =>
      (await supabaseSender(client({ rpc }).c)(aufruf('schein_speichern'))).art;
    expect(await art({ error: { message: 'TypeError: Failed to fetch' } })).toBe('kein-netz');
    expect(await art({ error: { code: '', message: 'TypeError: Load failed' }, status: 0 })).toBe('kein-netz');
    expect(await art({ error: { code: '42501', message: 'x' }, status: 401 })).toBe('kein-netz');
    expect(await art({ error: { code: '42501', message: 'Ein Schein im Zustand Unterschrieben …' }, status: 403 })).toBe('abgelehnt');
    // Seit Z4 eine Störung: ohne Obergrenze wiederholt, nie verworfen.
    expect(await art({ error: { code: 'PGRST000', message: 'x' }, status: 503 })).toBe('stoerung');
  });

  it('dieselbe Unterschrift ein zweites Mal: angekommen, nicht abgelehnt', async () => {
    const { c } = client({
      rpc: { error: { code: '42501', message: 'lässt sich nicht mehr ändern' }, status: 403 },
      stand: {
        data: { status: 'Unterschrieben', monteur_name: 'Max', monteur_zeit: monteur.geraetZeit, kunde_name: 'Frau Keller', kunde_zeit: kunde.geraetZeit },
        error: null,
      },
    });
    expect(await supabaseSender(c)(unterschreiben)).toEqual({ art: 'ok' });
  });

  it('eine andere Unterschrift auf dem eingefrorenen Schein: abgelehnt', async () => {
    const { c } = client({
      rpc: { error: { code: '42501', message: 'lässt sich nicht mehr ändern' }, status: 403 },
      stand: {
        data: { status: 'Unterschrieben', monteur_name: 'Max', monteur_zeit: monteur.geraetZeit, kunde_name: 'Herr Anders', kunde_zeit: 1 },
        error: null,
      },
    });
    expect((await supabaseSender(c)(unterschreiben)).art).toBe('abgelehnt');
  });

  it('lässt sich das nicht feststellen, wird nichts verworfen', async () => {
    const { c } = client({
      rpc: { error: { code: '42501', message: 'lässt sich nicht mehr ändern' }, status: 403 },
      stand: { data: null, error: { message: 'TypeError: Failed to fetch' } },
    });
    expect((await supabaseSender(c)(unterschreiben)).art).toBe('unklar');
  });
});

describe('Dateien', () => {
  it('nur in die Eimer der festen Liste', async () => {
    // M10/B09: die Anhänge der Nachrichten, unter der Kennung der Nachricht.
    expect([...EIMER_OHNE_EMPFANG]).toEqual(['scheinfotos', 'nachrichten', 'nachrichten-privat']);
    const { c, aufrufe } = client({});
    const fremd = await supabaseSender(c)({ ...hochladen, daten: { ...hochladen.daten, eimer: 'ausleitung' } });
    expect(fremd.art).toBe('abgelehnt');
    expect(aufrufe.upload).not.toHaveBeenCalled();
  });

  it('lädt unter dem Pfad hoch, wiederholbar (`upsert`)', async () => {
    const { c, aufrufe } = client({});
    expect(await supabaseSender(c)(hochladen)).toEqual({ art: 'ok' });
    expect(aufrufe.upload).toHaveBeenCalledWith('scheine/perl/s1/a.jpg', expect.any(Blob), { contentType: 'image/jpeg', upsert: true });
    // Aus den abgelegten Bytes wird wieder die Datei, mit ihrer Art.
    const datei = (aufrufe.upload.mock.calls[0] as unknown[])[1] as Blob;
    expect(datei.type).toBe('image/jpeg');
    expect(await datei.text()).toBe('bild');
  });

  it('ordnet die Antworten des Speichers ein', async () => {
    const art = async (error: unknown) => (await supabaseSender(client({ upload: { error } }).c)(hochladen)).art;
    expect(await art({ message: 'fetch failed' })).toBe('kein-netz');
    // Safari: der Speicher reicht die Meldung von `fetch` ohne Stand durch.
    expect(await art({ name: 'StorageUnknownError', message: 'Load failed' })).toBe('kein-netz');
    expect(await art({ message: 'jwt expired', status: 400, statusCode: '403' })).toBe('kein-netz');
    expect(await art({ message: 'x', status: 401 })).toBe('kein-netz');
    expect(await art({ message: 'new row violates row-level security policy', status: 400, statusCode: '403' })).toBe('abgelehnt');
    expect(await art({ message: 'Payload too large', status: 413 })).toBe('abgelehnt');
    // Seit 24.12.2026 wie bei der Datenbank (Z4): eine Störung wartet ohne Obergrenze.
    expect(await art({ message: 'Bad gateway', status: 502 })).toBe('stoerung');
    expect(await art({ message: 'irgendwas' })).toBe('unklar');
  });

  it('ein Bild, das sich nicht entfernen lässt, ist kein Verlust — ohne Netz bleibt es liegen', async () => {
    expect((await supabaseSender(client({ remove: { error: { message: 'x', status: 400, statusCode: '403' } } }).c)(entfernen)).art).toBe('ok');
    expect((await supabaseSender(client({ remove: { error: { message: 'Failed to fetch' } } }).c)(entfernen)).art).toBe('kein-netz');
  });

  /*
    Durchsicht Dezember 2026, Fund 5: der Speicher meldet eine Störung oft nur
    im Inhalt — die Zeile darüber lautet dann „400“. GEGENPROBE (gesehen): am
    alten Stand sind alle vier Fälle dieses Blocks bis auf „bleibt gleich“ rot.
  */
  it('eine Störung des Speichers wartet ohne Obergrenze, auch wenn sie nur im Inhalt der Antwort steht', async () => {
    const art = async (error: unknown) => (await supabaseSender(client({ upload: { error } }).c)(hochladen)).art;
    for (const status of [500, 502, 503, 504, 544, 408, 429]) {
      expect(await art({ message: 'Service Unavailable', status }), String(status)).toBe('stoerung');
    }
    expect(await art({ message: 'acquiring lock timeout', status: 400, statusCode: '503' })).toBe('stoerung');
  });

  const regel = { message: 'new row violates row-level security policy', status: 400, statusCode: '403' };

  it('Abweisung bei halber Anmeldung (zweiter Faktor fehlt): das Foto bleibt liegen', async () => {
    const { c, aufrufe } = client({ upload: { error: regel }, rpc: { data: false, error: null } });
    expect(await supabaseSender(c)(hochladen)).toEqual({ art: 'kein-netz' });
    expect(aufrufe.rpc).toHaveBeenCalledWith('angemeldet_pruefen');
  });

  it('abgelaufene Anmeldung: der Speicher sagt es ohne das Wort „jwt“, die Nachfrage kommt mit 401 zurück', async () => {
    const abgelaufen = { message: '"exp" claim timestamp check failed', status: 400, statusCode: '403' };
    const { c } = client({ upload: { error: abgelaufen }, rpc: { error: { code: 'PGRST303', message: 'JWT expired' }, status: 401 } });
    expect(await supabaseSender(c)(hochladen)).toEqual({ art: 'kein-netz' });
  });

  /*
    Paket 26, S-7: am unterschriebenen Schein wird nichts mehr ersetzt.
    GEGENPROBE: ohne `fotoErledigt` sind die ersten zwei Fälle „abgelehnt“.
  */
  it('ein Nachzügler am unterschriebenen Schein, dem nichts fehlt, ist kein Verlust', async () => {
    const art = async (rest: Parameters<typeof client>[0]) =>
      (await supabaseSender(client({ upload: { error: regel }, rpc: { data: true, error: null }, ...rest }).c)(hochladen)).art;
    const schein = (status: string, ...pfade: string[]) => ({ data: { status, work_sheet_photos: pfade.map((pfad) => ({ pfad })) }, error: null });
    // Schon da, nur die Antwort ging verloren.
    expect(await art({ liste: [{ name: 'a.jpg' }] })).toBe('ok');
    // Vor der Unterschrift herausgenommen.
    expect(await art({ stand: schein('Unterschrieben', 'scheine/perl/s1/b.jpg') })).toBe('ok');
    // Verzeichnet und nicht da, am Entwurf, oder keine Auskunft: gemeldet wie bisher.
    expect(await art({ stand: schein('Unterschrieben', 'scheine/perl/s1/a.jpg') })).toBe('abgelehnt');
    expect(await art({ stand: schein('Entwurf') })).toBe('abgelehnt');
    expect(await art({ liste: [{ name: 'xa.jpg' }] })).toBe('abgelehnt');
  });

  it('bleibt gleich: eine echte Abweisung bleibt endgültig — auch wenn die Nachfrage ohne Antwort bleibt', async () => {
    const art = async (rpc: { data?: unknown; error: Fehler; status?: number }, error: unknown = regel) =>
      (await supabaseSender(client({ upload: { error }, rpc }).c)(hochladen)).art;
    expect(await art({ data: true, error: null })).toBe('abgelehnt');
    expect(await art({ error: { code: 'PGRST202', message: 'kennt die Funktion nicht' }, status: 404 })).toBe('abgelehnt');
    // Zu groß ist zu groß: dafür wird nicht einmal gefragt.
    expect(await art({ data: false, error: null }, { message: 'Payload too large', status: 400, statusCode: '413' })).toBe('abgelehnt');
  });
});
