import { resources } from '@fooddex/core';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

/**
 * Sets up i18next once. Imported by the app and by the background task: when Android starts Fooddex
 * in the background, App.tsx is never loaded, and notifications still need their texts.
 */
if (!i18n.isInitialized) {
  const lng = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de') ? 'de' : 'en';
  void i18n.use(initReactI18next).init({ resources, lng, fallbackLng: 'en', interpolation: { escapeValue: false } });
}
