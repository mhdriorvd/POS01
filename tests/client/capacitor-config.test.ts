import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import config from '../../capacitor.config';
import {
  BLUETOOTH_UNAVAILABLE_CODE,
  EMPTY_PRINT_DATA_CODE,
  INVALID_PRINTER_MAC_CODE,
  KIOSK_UNAVAILABLE_CODE,
  PRINTER_PAPER_OUT_CODE,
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
      PRINTER_PAPER_OUT_CODE,
      'BLUETOOTH_DISCONNECTED',
      'BLUETOOTH_PERMISSION_DENIED',
    ]) {
      expect(javaSrc).toContain(`"${code}"`);
    }

    expect(javaSrc).toContain(`package ${config.appId};`);
    expect(receiverSrc).toContain(`package ${config.appId};`);
  });

  it('keeps always-on screen, device-owner Lock Task auto-entry, and the paper-out status check in the native plugin', () => {
    const javaSrc = readFileSync('android-native/PosHardwarePlugin.java', 'utf8');

    expect(PRINTER_PAPER_OUT_CODE).toBe('PRINTER_PAPER_OUT');

    // Screen stays on for the whole app lifetime: set in load(), and never cleared by disableKioskMode.
    expect(javaSrc).toContain('public void load()');
    expect(javaSrc).toContain('addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)');
    expect(javaSrc).not.toContain('clearFlags');

    // Auto-entry only when Lock Task is permitted, on load and on resume, unless deliberately disabled.
    expect(javaSrc).toContain('isLockTaskPermitted(getContext().getPackageName())');
    expect(javaSrc).toMatch(/protected void handleOnResume\(\)[\s\S]*?autoEnterKioskIfPermitted/);
    expect(javaSrc).toContain('kioskSuppressed');

    // DLE EOT 4 (paper roll sensor), bounded wait, paper-end bits 5 and 6.
    expect(javaSrc).toContain('0x10, 0x04, 0x04');
    expect(javaSrc).toContain('0x60');
    expect(javaSrc).toContain('.available()');
  });
});
