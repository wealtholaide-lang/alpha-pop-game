import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.alphapop.game',
  appName: 'Alpha Pop!',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    backgroundColor: '#79C8F2',
    resizeToKeyboard: true,
    allowMixedContent: false,
    buildOptions: {
      releaseType: 'APK',
    },
  },
  plugins: {},
};

export default config;
