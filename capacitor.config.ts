import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Dipakai sebagai applicationId Android dan nama package Java untuk
  // android-native/PosHardwarePlugin.java serta PosDeviceAdminReceiver.java.
  appId: 'com.pos01.kasir',
  appName: 'POS01',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
