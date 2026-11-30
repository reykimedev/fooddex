import { registerRootComponent } from 'expo';

import { Root } from './src/CrashScreen';

// registerRootComponent calls AppRegistry.registerComponent('main', () => Root);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately. Root loads App and shows what went wrong
// instead of closing when the app hits an error it can't go on from.
registerRootComponent(Root);
