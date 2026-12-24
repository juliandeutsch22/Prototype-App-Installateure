/**
 * Pläne und Dokumente an der Baustelle — Zeile in `project_documents`, Datei
 * im Eimer `baustellendokumente`.
 *
 * WER WAS SIEHT, entscheidet die Datenbank, nicht diese Datei: das Büro alle,
 * der Monteur die Pläne der Baustellen, auf die er gehört (Team, Leitung oder
 * ein Einsatz dort). Eine Abfrage hier liefert also für jeden genau das, was
 * er sehen darf — und sonst nichts.
 */
import type { BaustellenDokument } from '@/types';
import { istNetzfehler } from '@/lib/sync/netzfehler';
import { abfragen, derClient, einfuegenFallsNeu, loeschen, type WithId } from './kern';

const TABELLE = 'project_documents';
const EIMER = 'baustellendokumente';

/**
 * Wie lange eine Adresse zum Öffnen gilt (A14, 24.10.2026). Sie entsteht
 * erst beim Antippen und reicht, damit der Browser die Datei holt. Vorher
 * galten Adressen eine Stunde und wurden mit der Liste ausgegeben: wer ein
 * Dokument auf „nur fürs Büro“ stellte, sperrte es für die Monteure erst,
 * wenn deren Adresse ablief. Jetzt prüft der Speicher die Freigabe bei jedem
 * Öffnen, und eine weitergegebene Adresse ist nach einer Minute wertlos.
 */
export const OEFFNEN_SEKUNDEN = 60;

/**
 * Was der Eimer annimmt — dieselbe Liste wie in der Migration.
 *
 * Seit 11.10.2026 auch Word, Excel und E-Mails: Schriftverkehr und Listen
 * gehören zur Baustelle, und mit „nur fürs Büro“ sehen sie die Monteure
 * nicht.
 */
export const PDF_UND_BILDER = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
] as const;

export const ERLAUBTE_TYPEN = [
  ...PDF_UND_BILDER,
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'message/rfc822',
  'application/vnd.ms-outlook',
] as const;

/** Dieselbe Grenze wie am Eimer. */
export const HOECHSTENS_BYTES = 25 * 1024 * 1024;

const ENDUNG_ZU_TYP: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
};

/**
 * Der Dateityp — vom Browser, ersatzweise aus der Endung.
 *
 * Manche Geräte melden bei einer Datei aus der Dateien-App gar keinen Typ.
 * Die Endung ist dann der einzige Hinweis; ohne sie hier nachzuschlagen,
 * scheiterte ein gewöhnliches PDF am Eimer.
 *
 * `erlaubt`: welche Typen der Aufrufer annimmt. Die Nachweise einer
 * Freistellung bleiben bei PDF und Bildern (`PDF_UND_BILDER`) — ihr Eimer
 * nimmt nichts anderes, und ein Arztbrief als Word-Datei ist dort nicht
 * vorgesehen.
 */
export function dateiTyp(
  datei: Pick<File, 'name' | 'type'>,
  erlaubt: readonly string[] = ERLAUBTE_TYPEN,
): string | null {
  const typ = datei.type?.toLowerCase();
  if (typ && erlaubt.includes(typ)) return typ;
  const endung = datei.name.split('.').pop()?.toLowerCase() ?? '';
  const ausEndung = ENDUNG_ZU_TYP[endung];
  return ausEndung && erlaubt.includes(ausEndung) ? ausEndung : null;
}

/**
 * Warum eine Datei nicht hochgehen kann — oder `null`, wenn sie kann.
 *
 * VORHER GEPRÜFT, nicht erst am Eimer: dessen Meldung ist englisch und nennt
 * weder die Grenze noch die erlaubten Typen.
 */
export function dateiPruefen(datei: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (!dateiTyp(datei)) {
    return `„${datei.name}“: nur PDF, Bilder (JPEG, PNG, WebP, HEIC), Word, Excel und E-Mails (EML, MSG). Pläne aus einem CAD-Programm bitte als PDF exportieren.`;
  }
  if (datei.size > HOECHSTENS_BYTES) {
    const mb = (datei.size / 1024 / 1024).toFixed(1).replace('.', ',');
    return `„${datei.name}“ ist ${mb} MB groß — höchstens 25 MB.`;
  }
  if (datei.size === 0) return `„${datei.name}“ ist leer.`;
  return null;
}

/** Die Pläne mehrerer Baustellen in einer Abfrage, neueste zuerst. */
export function listDokumente(
  companyId: string,
  projectIds: string[],
): Promise<WithId<BaustellenDokument>[]> {
  const ids = [...new Set(projectIds.filter(Boolean))];
  if (ids.length === 0) return Promise.resolve([]);
  return abfragen<BaustellenDokument>(TABELLE, companyId, {
    wo: [{ art: 'in', feld: 'projectId', werte: ids }],
    sortiere: { feld: 'createdAt', absteigend: true },
  });
}

/**
 * Hochladen: erst die Datei, dann die Zeile — und scheitert die Zeile, geht
 * die Datei wieder weg.
 *
 * IN DIESER REIHENFOLGE, weil eine Zeile ohne Datei ein Plan wäre, der sich
 * nicht öffnen lässt. Und die Datei wird wieder entfernt, weil sie ohne Zeile
 * niemand mehr fände: Speicher, der kostet, und ein Grundriss aus einer
 * fremden Wohnung ohne Beleg für seine Aufbewahrung.
 */
export async function dokumentHochladen(
  companyId: string,
  projectId: string,
  datei: File,
  hochgeladenVonName: string,
  nurBuero = false,
  /** Je gewählter Datei eine: ein zweiter Versuch legt nichts zweites ab. */
  kennung: string = crypto.randomUUID(),
): Promise<WithId<BaustellenDokument>> {
  const fehler = dateiPruefen(datei);
  if (fehler) throw new Error(fehler);
  const mime = dateiTyp(datei)!;
  const endung = Object.entries(ENDUNG_ZU_TYP).find(([, t]) => t === mime)?.[0] ?? 'bin';
  /*
    EINE NEUE KENNUNG JE DATEI, nicht der Dateiname. Zwei Pläne mit dem Namen
    „Grundriss.pdf" überschrieben einander sonst — und die Sicherung, die nach
    Pfad überspringt, verliesse sich darauf, dass ein Pfad nie zwei Inhalte
    trägt.
  */
  const pfad = `baustellen/${companyId}/${projectId}/${kennung}.${endung}`;
  const speicher = derClient().storage.from(EIMER);
  /*
    ALS BLOB MIT DEM ERMITTELTEN TYP, nicht die Datei selbst. Für eine Datei
    baut die Speicher-Bibliothek ein Formular und nimmt den Typ der Datei —
    `contentType` übergeht sie dabei. Meldet das Gerät keinen Typ (Dateien-
    App am iPhone, fast jede .msg und .eml), käme `application/octet-stream`
    an, und der Eimer lehnte ab (gefunden am 11.10.2026).
  */
  const inhalt = new Blob([datei], { type: mime });
  const { error: hoch } = await speicher.upload(pfad, inhalt, { contentType: mime, upsert: false });
  // Liegt sie schon da, kam der erste Versuch an und nur seine Antwort nicht.
  if (hoch && !/already exists/i.test(hoch.message)) throw new Error(hoch.message);

  const daten: Omit<BaustellenDokument, 'id' | 'companyId' | 'createdAt' | 'hochgeladenVon'> = {
    projectId,
    pfad,
    dateiname: datei.name.trim().slice(0, 200) || `Plan.${endung}`,
    mime,
    bytes: datei.size,
    hochgeladenVonName,
    nurBuero,
  };
  let neu: boolean;
  try {
    neu = await einfuegenFallsNeu(TABELLE, companyId, daten, kennung);
  } catch (e) {
    /*
      NUR BEI EINER ABSAGE. Blieb die Antwort aus, steht die Zeile vielleicht
      schon — ohne ihre Datei ließe sich der Plan nie mehr öffnen. Der zweite
      Versuch findet Datei und Zeile unter derselben Kennung.
    */
    if (!istNetzfehler(e as Error)) await speicher.remove([pfad]).catch(() => undefined);
    throw e;
  }
  // Seit dem ersten Versuch kann „Nur fürs Büro“ umgestellt sein; mehr ist an der Zeile nicht änderbar.
  if (!neu) await dokumentNurBueroSetzen(kennung, nurBuero);
  return { id: kennung, companyId, ...daten, createdAt: Date.now() };
}

/**
 * Die Adresse zum Öffnen einer Datei — beim Antippen geholt, eine Minute
 * gültig. Der Speicher prüft dabei die Leseregel (Baustelle, „nur fürs
 * Büro“): wem die Datei inzwischen entzogen ist, bekommt keine Adresse.
 *
 * Mit `herunterladen` trägt die Antwort den ursprünglichen Dateinamen —
 * sonst hiesse eine Word-Datei auf dem Rechner wie ihre Kennung.
 */
export async function dokumentAdresse(
  dokument: Pick<BaustellenDokument, 'pfad' | 'dateiname'>,
  herunterladen = false,
): Promise<string> {
  const { data, error } = await derClient()
    .storage.from(EIMER)
    .createSignedUrl(dokument.pfad, OEFFNEN_SEKUNDEN, herunterladen ? { download: dokument.dateiname } : undefined);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'Die Datei lässt sich nicht öffnen.');
  return data.signedUrl;
}

/**
 * Ein Bild für die Vorschau — mit der Anmeldung geholt, nicht über eine
 * Adresse: die Leseregel gilt bei jedem Holen, und nichts im Bild der Seite
 * öffnet die Datei für jemand anderen.
 */
export async function dokumentBild(pfad: string): Promise<Blob> {
  const { data, error } = await derClient().storage.from(EIMER).download(pfad);
  if (error || !data) throw new Error(error?.message ?? 'Die Vorschau lässt sich nicht laden.');
  return data;
}

/**
 * Nur fürs Büro oder auch für die Monteure — nachträglich.
 *
 * Über eine eigene Datenbankfunktion: die Zeile hat keine Änderungsregel,
 * Pfad und Baustelle bleiben, wie sie sind. Wer hochladen darf, darf
 * umschalten; die Datenbank prüft es.
 */
export async function dokumentNurBueroSetzen(id: string, nurBuero: boolean): Promise<void> {
  const { error } = await derClient().rpc('dokument_nur_buero_setzen', { p_id: id, p_nur_buero: nurBuero });
  if (error) throw new Error(error.message);
}

/**
 * Löschen: erst die Zeile, dann die Datei.
 *
 * DIESE REIHENFOLGE, weil die Zeile das ist, was die Leute sehen. Scheitert
 * danach das Entfernen der Datei, ist der Plan aus der App verschwunden, und
 * die Datei liegt als Waise im Speicher — das wird gemeldet (`dateiBlieb`),
 * nicht verschwiegen. Umgekehrt stünde ein Plan in der Liste, der sich nicht
 * mehr öffnen lässt.
 */
export async function dokumentLoeschen(
  dokument: Pick<BaustellenDokument, 'id' | 'pfad'>,
): Promise<{ dateiBlieb: boolean }> {
  await loeschen(TABELLE, dokument.id);
  const { error } = await derClient().storage.from(EIMER).remove([dokument.pfad]);
  return { dateiBlieb: !!error };
}
