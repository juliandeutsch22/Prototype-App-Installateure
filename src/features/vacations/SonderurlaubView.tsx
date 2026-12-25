import { useCallback, useEffect, useState } from 'react';
import NeuFormular from '@/components/NeuFormular';
import Button from '@/components/Button';
import { useAmHandy } from '@/lib/breiten';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useAuth } from '@/app/AuthContext';
import { getUserByUid } from '@/lib/db/users';
import { listEigeneFreistellungen } from '@/lib/db/freistellungen';
import { canEditTime } from '@/lib/permissions';
import Card from '@/components/Card';
import PageHeader from '@/components/PageHeader';
import { SelectField } from '@/components/Field';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { istArztbesuch, type FreistellungArt } from '@shared/freistellungGrund';
import type { AppUser, Freistellung } from '@/types';
import FreistellungFormular from './FreistellungFormular';
import ArztbesuchFormular from './ArztbesuchFormular';
import FreistellungListe from './FreistellungListe';
import FreistellungenBestaetigen from './FreistellungenBestaetigen';

/**
 * SONDERURLAUB OHNE DAS MODUL URLAUB (A15, 24.10.2026).
 *
 * Sonderurlaub, Pflegefreistellung und unbezahlter Urlaub standen nur auf der
 * Seite Urlaub. Ein Betrieb, der Urlaub nicht in Senklot führt, hatte damit
 * keinen Weg dazu — die Pflegefreistellung ist aber ein gesetzlicher
 * Anspruch (§ 16 UrlG), unabhängig davon, wie ein Betrieb seinen Urlaub
 * verwaltet. Diese Seite bringt genau diese drei Anträge, ihre Liste und das
 * Bestätigen durch das Büro; dieselben Bausteine wie auf der Urlaubsseite,
 * derselbe Weg in die Datenbank.
 *
 * Mit dem Modul Urlaub bleibt alles auf der Urlaubsseite; die Navigation
 * zeigt diese Seite dann nicht (`nurOhneModul`).
 */
export default function SonderurlaubView() {
  const { user, company } = useAuth();
  // `arztbesuch`: eine Dienstverhinderung mit Uhrzeit, eigenes Formular (E35).
  const [art, setArt] = useState<FreistellungArt | 'arztbesuch'>('dienstverhinderung');
  const [profil, setProfil] = useState<AppUser | null>(null);
  const [eigene, setEigene] = useState<Freistellung[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const buero = !!user && canEditTime(user.role);
  /** Wartet etwas, ist „Bestätigen“ die eine gefüllte Hauptaktion der Seite (D4-B16). */
  const [wartend, setWartend] = useState(0);

  const laden = useCallback(async () => {
    if (!user) return;
    setFehler(null);
    try {
      const [p, frei] = await Promise.all([
        getUserByUid(user.companyId, user.uid),
        listEigeneFreistellungen(user.companyId, user.uid),
      ]);
      setProfil(p ?? null);
      setEigene(frei);
    } catch (err) {
      setFehler(grundAus(err, 'Die Anträge konnten nicht geladen werden.'));
    }
  }, [user]);

  useEffect(() => {
    void laden();
  }, [laden]);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(laden);

  /* U2: am Handy öffnet „Antrag stellen“ das Formular als Blatt von unten; die Seite zeigt zuerst die eigenen Anträge. */
  const amHandy = useAmHandy();
  const [neuOffen, setNeuOffen] = useState(false);

  const eigeneNeu = () => {
    setNeuOffen(false);
    if (!user) return;
    void listEigeneFreistellungen(user.companyId, user.uid).then(setEigene).catch(() => undefined);
  };

  if (!user) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sonderurlaub"
        subtitle="Sonderurlaub, Arztbesuch, Pflegefreistellung und unbezahlter Urlaub"
        action={amHandy && eigene !== null && !fehler ? <Button variant={wartend ? 'secondary' : 'primary'} onClick={() => setNeuOffen(true)}>Antrag stellen</Button> : undefined}
      />

      {buero && <FreistellungenBestaetigen user={user} company={company} onWartend={setWartend} />}

      {fehler ? (
        <ErrorState message={fehler} onRetry={() => void laden()} />
      ) : eigene === null ? (
        <SkeletonList rows={2} />
      ) : (
        <div className="zeit-raster">
          <NeuFormular className="zeit-formularkarte" titel="Antrag stellen" offen={neuOffen} onSchliessen={() => setNeuOffen(false)}>
            <div className="mb-4">
              <SelectField
                id="sart"
                label="Art"
                value={art}
                onChange={(e) => setArt(e.target.value as FreistellungArt | 'arztbesuch')}
              >
                <option value="dienstverhinderung">Sonderurlaub (Hochzeit, Todesfall, Umzug …)</option>
                <option value="arztbesuch">Arztbesuch</option>
                <option value="pflegefreistellung">Pflegefreistellung</option>
                <option value="unbezahlt">Unbezahlter Urlaub</option>
              </SelectField>
            </div>
            {art === 'arztbesuch' ? (
              <ArztbesuchFormular user={user} company={company} eigene={eigene} onGestellt={eigeneNeu} leise={wartend > 0 && !amHandy} />
            ) : (
              <FreistellungFormular
                // Eigener Schlüssel je Art: der Wechsel beginnt mit leeren Feldern (G16).
                key={art}
                art={art}
                user={user}
                profil={profil}
                company={company}
                eigene={eigene}
                onGestellt={eigeneNeu}
                leise={wartend > 0 && !amHandy}
              />
            )}
          </NeuFormular>
          {/* Am Handy steht das Formular im Blatt — ohne Anträge sagt die Seite das, statt leer zu bleiben. */}
          {eigene.length === 0 && amHandy && (
            <Card title="Mein Sonderurlaub" buendig className="zeit-liste">
              <EmptyState>Noch kein Antrag gestellt.</EmptyState>
            </Card>
          )}
          {eigene.length > 0 && (
            <Card title={eigene.some(istArztbesuch) ? 'Sonderurlaub und Arztbesuche' : 'Mein Sonderurlaub'} buendig className="zeit-liste">
              <FreistellungListe
                antraege={eigene}
                companyId={user.companyId}
                uid={user.uid}
                anlaesse={company?.freistellungAnlaesse}
                onGeaendert={eigeneNeu}
              />
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
