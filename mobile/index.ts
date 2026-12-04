import { registerRootComponent } from 'expo';

import { Root } from './src/CrashScreen';

// The background check must be defined before anything else, at the top of the bundle: when Android
// starts the app in the background to run it, nothing renders and App.tsx never loads. If it fails to
// load, the app still starts (reminders then come only while it is open).
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('./src/background');
} catch (e) {
  console.warn('[background] check unavailable', e);
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => Root);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately. Root loads App and shows what went wrong
// instead of closing when the app hits an error it can't go on from.
registerRootComponent(Root);
