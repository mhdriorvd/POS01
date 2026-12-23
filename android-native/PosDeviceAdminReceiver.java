package com.pos01.kasir;

import android.app.admin.DeviceAdminReceiver;

/**
 * Admin component required by "adb shell dpm set-device-owner". Once the app is the device owner,
 * PosHardwarePlugin allowlists the app for Lock Task so startLockTask() needs no user confirmation.
 */
public class PosDeviceAdminReceiver extends DeviceAdminReceiver {}
