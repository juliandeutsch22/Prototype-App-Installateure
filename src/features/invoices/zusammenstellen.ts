/**
 * WAS NUR DAS ZUSAMMENSTELLEN BRAUCHT — ein eigener Baustein, geholt beim
 * Klick auf „Positionen zusammenstellen“. Wer die Rechnungen nur ansieht,
 * lädt ihn nicht; die Ansicht lag sonst über der Grenze des
 * Leistungswächters (135 KB je Ansicht, L11).
 */
export { baustelleZusammenstellen, leererStand } from './baustelleZusammenstellen';
export { blockErsetzen, sammelVorschau, sammelZusammenstellen, verknuepft } from './sammelVorschau';
export { HinweiseDanach, HinweiseDavor } from './VorschauHinweise';
export { BaustellenAnfang, BaustellenEnde } from './SammelZeilen';
export { empfaengerDerLiegenschaft } from '@/features/liegenschaften/empfaengerVorschlag';
