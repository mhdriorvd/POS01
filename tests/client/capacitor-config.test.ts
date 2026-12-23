import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import config from '../../capacitor.config';
import {
  BLUETOOTH_UNAVAILABLE_CODE,
  EMPTY_PRINT_DATA_CODE,
  INVALID_PRINTER_MAC_CODE,
  KIOSK_UNAVAILABLE_CODE,
} from '../../src/client/lib/hardware/androidBridge';

describe('Capacitor & PosHardwarePlugin contract parity', () => {
  it('points Capacitor webDir to dist and declares all 4 required native methods in PosHardwarePlugin.java', () => {
    expect(config.webDir).toBe('dist');
    const javaSrc = readFileSync('android-native/PosHardwarePlugin.java', 'utf8');
    for (const method of ['enableKioskMode', 'disableKioskMode', 'listPairedBluetoothPrinters', 'printEscPosRaw']) {
      expect(javaSrc).toContain(`public void ${method}(PluginCall call)`);
    }
    expect(javaSrc).toContain('00001101-0000-1000-8000-00805F9B34FB');
    expect(javaSrc).toContain('startLockTask');
  });

  it('keeps the plugin name, call option keys, reject codes, and package id aligned with androidBridge.ts and the Capacitor appId', () => {
    const javaSrc = readFileSync('android-native/PosHardwarePlugin.java', 'utf8');
    const receiverSrc = readFileSync('android-native/PosDeviceAdminReceiver.java', 'utf8');

    expect(javaSrc).toMatch(/@CapacitorPlugin\(\s*name = "PosHardware"/);
    expect(javaSrc).toContain('call.getString("macAddress")');
    expect(javaSrc).toContain('call.getString("base64Bytes")');
    expect(javaSrc).toContain('result.put("printers", printers)');

    for (const code of [
      BLUETOOTH_UNAVAILABLE_CODE,
      EMPTY_PRINT_DATA_CODE,
      INVALID_PRINTER_MAC_CODE,
      KIOSK_UNAVAILABLE_CODE,
      'BLUETOOTH_DISCONNECTED',
      'BLUETOOTH_PERMISSION_DENIED',
    ]) {
      expect(javaSrc).toContain(`"${code}"`);
    }

    expect(javaSrc).toContain(`package ${config.appId};`);
    expect(receiverSrc).toContain(`package ${config.appId};`);
  });
});
