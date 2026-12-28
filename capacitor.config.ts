import type { CapacitorConfig } from '@capacitor/cli';
import { APP_NAME } from './src/shared/brand';

const config: CapacitorConfig = {
  // Dipakai sebagai applicationId Android dan nama package Java untuk
  // android-native/PosHardwarePlugin.java serta PosDeviceAdminReceiver.java.
  appId: 'com.pos01.kasir',
  appName: APP_NAME,
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
