import { useEffect, useState } from 'react';
import type { AppUser, Company, FruehererDienst } from '@/types';
import { fruehererDienstBerichtigen, zeitkontoFrueher } from '@/lib/db/zeitkonto';
import Angaben, { Nummer } from '@/components/Angaben';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { BearbeitenKnopf } from '@/components/Symbolknoepfe';
import { useToast } from '@/components/Toast';
import ZahlFeld from '@/components/ZahlFeld';
import { datumAT } from '@/lib/datum';
import { fmtMin, tageWort } from '@/lib/time';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import { dienstAm } from '@/lib/dienstAm';
import AustrittsblattKnopf from './AustrittsblattKnopf';
import { zahlOderNull } from './benutzerEntwurf';

/**
 * FRÜHERE DIENSTVERHÄLTNISSE IN DER AKTE (Z-5).
 *
 * Ihr Zeitkonto endet mit dem Austritt; hier steht der Stand von damals. War
 * der Austritt oder ein Startwert falsch erfasst, lässt er sich berichtigen —
 * bis zum Wiedereintritt ging das in den Einstellungen des Zeitkontos, und
 * eine Endabrechnung wird manchmal später noch richtiggestellt.
 */
export default function FruehereDienste({
  person, company, darfAendern, onGeaendert,
}: {
  person: AppUser;
  /** Für das Austrittsblatt; ohne Betrieb (Einblick des Supports) keines: ihm fehlen die Hinweise zum Urlaub. */
  company?: Company | null;
  darfAendern: boolean;
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const dienste = [...(person.fruehereDienste ?? [])].reverse();
  const naechsterStart = (d: FruehererDienst) => {
    const n = (person.fruehereDienste ?? [])[(person.fruehereDienste ?? []).indexOf(d) + 1];
    return (n ? n.start ?? n.eintritt : person.appStartDate ?? person.eintritt) ?? '';
  };
  const stand = JSON.stringify(person.fruehereDienste ?? []);
  const [salden, setSalden] = useState<Map<string, number>>(new Map());
  const [offen, setOffen] = useState<FruehererDienst | null>(null);
  const [austritt, setAustritt] = useState('');
  const [saldo, setSaldo] = useState('');
  const [urlaub, setUrlaub] = useState('');

  useEffect(() => {
    let weg = false;
    // Ohne den Saldo steht die Zeile trotzdem da — er ist eine Auskunft, keine Voraussetzung.
    zeitkontoFrueher(person.uid)
      .then((z) => { if (!weg) setSalden(new Map(z.map((x) => [x.austritt, x.saldoH]))); })
      .catch(() => { if (!weg) setSalden(new Map()); });
    return () => { weg = true; };
  }, [person.uid, stand]);

  const fehler = leseZahl(saldo, { negativ: true }).fehler ?? leseZahl(urlaub, { negativ: true }).fehler ?? null;

  return (
    <Card title="Frühere Dienstverhältnisse" id="akte-fruehere"
      hint="Ein Wiedereintritt beginnt ein neues Dienstverhältnis mit eigenem Zeitkonto und eigenem Urlaub. Das frühere bleibt mit seinen Monaten, wie es abgerechnet wurde. Wurde jemand irrtümlich neu eingetreten: Eintritt und Saldo-Start wieder auf den früheren Beginn stellen, dann läuft das frühere Dienstverhältnis weiter.">
      <List>
        {dienste.map((d) => {
          const h = salden.get(d.austritt);
          return (
            <ListRow
              key={d.austritt}
              title={<Nummer>{datumAT(d.eintritt ?? d.start)} – {datumAT(d.austritt)}</Nummer>}
              subtitle={<Angaben teile={[
                h !== undefined && <>Zeitkonto am Austritt <Nummer>{fmtMin(Math.round(h * 60))}</Nummer></>,
                d.start !== d.eintritt && d.start && `Saldo-Start ${datumAT(d.start)}`,
                !!d.startSaldo && <>Start-Saldo <Nummer>{fmtMin(Math.round(d.startSaldo * 60))}</Nummer></>,
                d.startUrlaub !== null && `Urlaub im ersten Jahr ${tageWort(d.startUrlaub)}`,
              ]} />}
            >
              {company && (
                <AustrittsblattKnopf company={company} person={{ ...dienstAm(person, d.austritt), austritt: d.austritt }}
                  naechsterStart={naechsterStart(d)} />
              )}
              {darfAendern && (
                <BearbeitenKnopf label={`Dienstverhältnis bis ${datumAT(d.austritt)} berichtigen`} onClick={() => {
                  setOffen(d);
                  setAustritt(d.austritt);
                  setSaldo(zahlAlsText(d.startSaldo ?? 0));
                  setUrlaub(d.startUrlaub === null ? '' : zahlAlsText(d.startUrlaub));
                }} />
              )}
            </ListRow>
          );
        })}
      </List>
      <ConfirmDialog
        open={offen !== null}
        title="Früheres Dienstverhältnis berichtigen"
        confirmLabel="Speichern"
        confirmTone="primary"
        message="Ändert Soll und Zeitkonto dieses Dienstverhältnisses, auch in schon ausgegebenen Monaten."
        gesperrt={!austritt || !!fehler}
        onCancel={() => setOffen(null)}
        onConfirm={async () => {
          await fruehererDienstBerichtigen({
            userId: person.uid, austritt: offen!.austritt, neuerAustritt: austritt,
            startSaldo: zahlOderNull(saldo), startUrlaub: zahlOderNull(urlaub),
          });
          setOffen(null);
          toast.success('Dienstverhältnis berichtigt');
          onGeaendert();
        }}
      >
        <div className="mt-3 flex flex-col gap-3">
          <InputField id="fd-austritt" label="Letzter Arbeitstag" type="date" pflicht value={austritt}
            min={offen?.start ?? offen?.eintritt ?? undefined} onChange={(e) => setAustritt(e.target.value)} />
          <ZahlFeld id="fd-saldo" label="Start-Saldo (Stunden)" negativ value={saldo} onChange={setSaldo} />
          <InputField id="fd-urlaub" label="Urlaub im ersten Jahr" tastatur="vorzeichen" placeholder="leer = voller Anspruch"
            value={urlaub} onChange={(e) => setUrlaub(e.target.value)} />
        </div>
      </ConfirmDialog>
    </Card>
  );
}
