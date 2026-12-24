import Icon from '@/components/Icon';
import { knopfKlassen } from '@/components/knopf';
import { mailUrl, mapsUrl, telefonAnzeige, telUrl } from '@/lib/kontakt';

/**
 * ANRUFEN, MAIL, ROUTE — der Kopf einer Akte am Handy (V11, E101).
 *
 * Wer unterwegs eine Kundenakte öffnet, will meistens anrufen oder
 * hinfahren. Nummer und Adresse standen dort als unterstrichener Text in
 * mehreren Zeilen, gefüllt war „Bearbeiten“. Jetzt drei gleich breite Knöpfe
 * mit denselben Zielen wie `TelefonLink`, `MailLink` und `AdresseLink`; was
 * nicht hinterlegt ist, fehlt. Nur der Anruf ist gefüllt — er ist dann die
 * eine Hauptaktion der Ansicht. Ab dem Tablet stehen die Angaben selbst
 * daneben (Kontextspalte).
 */
export default function AktenHandgriffe({ telefon, name, email, adresse }: {
  telefon?: string | null;
  /** Wer abhebt — für die Vorlesehilfe. */
  name?: string | null;
  email?: string | null;
  adresse?: string | null;
}) {
  const mail = email?.trim() ? mailUrl(email) : null;
  if (!telefon?.trim() && !mail && !adresse?.trim()) return null;
  return (
    <div className="akten-handgriffe">
      {telefon?.trim() && (
        <a href={telUrl(telefon)} className={knopfKlassen('primary')}>
          <Icon name="phone" size={18} aria-hidden />Anrufen<span className="sr-only">{`: ${name?.trim() || 'Kunde'}, ${telefonAnzeige(telefon)}`}</span>
        </a>
      )}
      {mail && (
        <a href={mail} className={knopfKlassen('secondary')}>
          <Icon name="mail" size={18} aria-hidden />Mail<span className="sr-only">{` an ${email}`}</span>
        </a>
      )}
      {adresse?.trim() && (
        <a href={mapsUrl(adresse)} target="_blank" rel="noopener noreferrer" className={knopfKlassen('secondary')}>
          <Icon name="pin" size={18} aria-hidden />Route<span className="sr-only">{`: ${adresse} in Google Maps öffnen`}</span>
        </a>
      )}
    </div>
  );
}
