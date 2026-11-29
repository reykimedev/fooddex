import '@mantine/core/styles.css';
import '@bitsandbricks/ui/styles.css';
import './app.css';

import { BnbProvider, createBnbTheme } from '@bitsandbricks/ui';
import { brand, cssVariables, fonts, resources } from '@fooddex/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initReactI18next } from 'react-i18next';
import { BrowserRouter, Link, useSearchParams } from 'react-router-dom';
import { App } from './App';

const lng = navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
i18n.use(initReactI18next).init({ resources, lng, fallbackLng: 'en', interpolation: { escapeValue: false } });

for (const [k, v] of Object.entries(cssVariables('dark'))) document.documentElement.style.setProperty(k, v);

const theme = createBnbTheme({
  accent: { light: brand.green, dark: brand.green },
  fonts: { sans: fonts.body, headings: fonts.body, mono: fonts.mono },
  overrides: { defaultRadius: 'md', radius: { xs: '4px', sm: '8px', md: '10px', lg: '12px', xl: '16px' } },
});

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <BnbProvider theme={theme} locale={lng} translate={(key, vars) => i18n.t(key, vars ?? {})} link={Link} useSearchParams={useSearchParams} defaultColorScheme="dark">
        <QueryClientProvider client={queries}>
          <App />
        </QueryClientProvider>
      </BnbProvider>
    </BrowserRouter>
  </StrictMode>,
);
