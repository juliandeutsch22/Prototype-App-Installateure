import { useState } from 'react';
import type { AppUser, Company } from '@/types';
import Button from '@/components/Button';
import { useToast } from '@/components/Toast';
import { austrittFolgen, listZeitkontoBuchungen, zeitkontoFrueher, zeitkontoSaldo } from '@/lib/db/zeitkonto';
import { grundAus } from '@/lib/fehlerGrund';
import { todayStr, uebertragsRegel, type SaldoResult } from '@/lib/time';
import { urlaubsGrundlage } from '@/features/vacations/urlaubsGrundlage';

/**
 * Das Austrittsblatt erzeugen (E-B13). Kommt eine Angabe nicht, entsteht KEIN
 * Blatt: eines mit einer fehlenden Auszahlung sähe aus wie ein vollständiges
 * und ginge so in die Lohnverrechnung.
 *
 * `naechsterStart`: für ein früheres Dienstverhältnis der Saldo-Start des
 * nächsten — was ab da gebucht ist, gehört dorthin, wie in `zeitkonto_frueher`.
 */
export default function AustrittsblattKnopf({ person, company, naechsterStart }: {
  person: AppUser & { austritt: string };
  company: Company;
  naechsterStart?: string;
}) {
  const toast = useToast();
  const [laedt, setLaedt] = useState(false);

  async function erstellen() {
    setLaedt(true);
    try {
      const heute = todayStr();
      const frueher = naechsterStart !== undefined;
      const [saldo, buchungen, grundlage, folgen, { austrittsblattInhalt }, { austrittsblattPdf }, { austrittsblattFilename }] = await Promise.all([
        frueher
          ? zeitkontoFrueher(person.uid).then((l): SaldoResult => {
            const z = l.find((x) => x.austritt === person.austritt);
            return { saldoH: z?.saldoH ?? 0, hasConfig: !!z, daysWithoutEntry: 0 };
          })
          : zeitkontoSaldo(person.uid),
        listZeitkontoBuchungen(person.companyId, { uid: person.uid, von: person.appStartDate ?? undefined }),
        urlaubsGrundlage(person, uebertragsRegel(company, person)),
        frueher ? undefined : austrittFolgen(person.uid, person.austritt),
        import('./austrittsblatt'),
        import('./austrittsblattPdf'),
        import('@/features/accounting/export'),
      ]);
      const inhalt = austrittsblattInhalt({
        person, company, heute, saldo, folgen,
        buchungen: buchungen.filter((b) => !frueher || b.tag < naechsterStart),
        antraege: grundlage.genehmigt, anpassungen: grundlage.anpassungen, regel: grundlage.regel,
      });
      austrittsblattPdf(company, inhalt, heute).save(austrittsblattFilename(person, person.austritt));
      toast.success('Austrittsblatt erstellt');
    } catch (e) {
      toast.error(grundAus(e, 'Das Austrittsblatt konnte nicht erstellt werden.'));
    } finally {
      setLaedt(false);
    }
  }

  return <Button variant="secondary" loading={laedt} onClick={() => void erstellen()}>Austrittsblatt (PDF)</Button>;
}
