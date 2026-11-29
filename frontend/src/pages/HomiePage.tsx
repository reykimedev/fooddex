import { useTranslation } from 'react-i18next';
import { Header } from '../App';

/** Homie (tools, cellar, documents) comes after the food inventory works. */
export function HomiePage() {
  const { t } = useTranslation();
  return (
    <>
      <Header><h1 className="fdx-title">{t('nav.homie')}</h1></Header>
      <main className="fdx-content"><div className="fdx-empty">Homie modules come next.</div></main>
    </>
  );
}
