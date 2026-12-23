package com.pos01.kasir;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * Native side of src/client/lib/hardware/androidBridge.ts (registerPlugin('PosHardware')).
 *
 * - Screen: FLAG_KEEP_SCREEN_ON is set once in load() and stays for the whole app lifetime.
 * - Kiosk: Lock Task (startLockTask / stopLockTask) and immersive system bars. Entered automatically on
 *   load and resume when Lock Task is permitted for this package (device owner), unless the JS side
 *   deliberately called disableKioskMode in this process. Otherwise only enableKioskMode enters it.
 * - Bluetooth Classic SPP: list paired devices and write raw ESC/POS bytes over RFCOMM. Before the job
 *   bytes are written the printer is asked for its paper sensor status (DLE EOT 4).
 *
 * Reject codes match the *_CODE constants in androidBridge.ts, plus BLUETOOTH_DISCONNECTED
 * (connect or write failed) and BLUETOOTH_PERMISSION_DENIED (Android 12+ runtime permission).
 */
@CapacitorPlugin(
    name = "PosHardware",
    permissions = {
        @Permission(
            alias = PosHardwarePlugin.BLUETOOTH_ALIAS,
            strings = { Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN }
        )
    }
)
public class PosHardwarePlugin extends Plugin {

    static final String BLUETOOTH_ALIAS = "bluetooth";

    private static final String CODE_BLUETOOTH_UNAVAILABLE = "BLUETOOTH_UNAVAILABLE";
    private static final String CODE_BLUETOOTH_DISCONNECTED = "BLUETOOTH_DISCONNECTED";
    private static final String CODE_BLUETOOTH_PERMISSION_DENIED = "BLUETOOTH_PERMISSION_DENIED";
    private static final String CODE_KIOSK_UNAVAILABLE = "KIOSK_UNAVAILABLE";
    private static final String CODE_INVALID_PRINTER_MAC = "INVALID_PRINTER_MAC";
    private static final String CODE_EMPTY_PRINT_DATA = "EMPTY_PRINT_DATA";
    private static final String CODE_PRINTER_PAPER_OUT = "PRINTER_PAPER_OUT";

    /** Standard Serial Port Profile (SPP) service UUID used by Bluetooth Classic thermal printers. */
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    /** Some printers truncate the receipt when the socket is closed before their buffer drains. */
    private static final long PRINT_DRAIN_DELAY_MS = 300L;

    /** DLE EOT 4: real-time status request for the roll paper sensor. */
    private static final byte[] PAPER_STATUS_REQUEST = { 0x10, 0x04, 0x04 };

    /** Bits 5 and 6 of the DLE EOT 4 reply are set when the roll paper end sensor sees no paper. */
    private static final int PAPER_END_MASK = 0x60;

    /** Many printers never answer DLE EOT 4, so the wait is bounded and printing proceeds on timeout. */
    private static final long PAPER_STATUS_TIMEOUT_MS = 300L;

    private static final long PAPER_STATUS_POLL_MS = 20L;

    /** Socket connect and write run here, never on the UI thread. */
    private final ExecutorService ioExecutor = Executors.newCachedThreadPool();

    /** One RFCOMM connection per printer at a time. */
    private final ConcurrentMap<String, Object> printerLocks = new ConcurrentHashMap<>();

    private final Object permissionLock = new Object();
    private final List<PendingAction> pendingActions = new ArrayList<>();
    private boolean permissionRequestInFlight = false;

    private volatile boolean kioskActive = false;

    /** Set by disableKioskMode so a deliberate exit is not undone on the next resume. */
    private volatile boolean kioskSuppressed = false;

    private static final class PendingAction {

        final PluginCall call;
        final Runnable action;

        PendingAction(PluginCall call, Runnable action) {
            this.call = call;
            this.action = action;
        }
    }

    // ---------------------------------------------------------------------
    // Kiosk
    // ---------------------------------------------------------------------

    @Override
    public void load() {
        final Activity activity = getActivity();
        if (activity == null) {
            return;
        }
        activity.runOnUiThread(() -> {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            autoEnterKioskIfPermitted(activity);
        });
    }

    @PluginMethod
    public void enableKioskMode(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Aktivitas Android tidak tersedia untuk mode kios.", CODE_KIOSK_UNAVAILABLE);
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                kioskSuppressed = false;
                allowlistForLockTaskIfDeviceOwner(activity);
                enterKiosk(activity);
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Gagal mengaktifkan mode kios: " + e.getMessage(), CODE_KIOSK_UNAVAILABLE, e);
            }
        });
    }

    @PluginMethod
    public void disableKioskMode(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Aktivitas Android tidak tersedia untuk mode kios.", CODE_KIOSK_UNAVAILABLE);
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                // Deliberate exit: do not re-enter Lock Task on the next resume in this process.
                // FLAG_KEEP_SCREEN_ON is left in place on purpose.
                kioskSuppressed = true;
                kioskActive = false;
                try {
                    activity.stopLockTask();
                } finally {
                    showSystemBars(activity);
                }
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Gagal menonaktifkan mode kios: " + e.getMessage(), CODE_KIOSK_UNAVAILABLE, e);
            }
        });
    }

    @Override
    protected void handleOnResume() {
        final Activity activity = getActivity();
        if (activity == null) {
            return;
        }
        activity.runOnUiThread(() -> {
            if (kioskActive) {
                // System bars can come back after a dialog (for example the Bluetooth permission prompt).
                hideSystemBars(activity);
            } else {
                autoEnterKioskIfPermitted(activity);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        ioExecutor.shutdown();
    }

    /**
     * Enters Lock Task and immersive mode without any user action, but only when Android already permits
     * this package to lock itself (the device owner path). When it is not permitted nothing happens and
     * the manual enableKioskMode call keeps working. Must run on the UI thread.
     */
    private void autoEnterKioskIfPermitted(Activity activity) {
        if (kioskSuppressed) {
            return;
        }
        try {
            // A device owner is allowlisted first, otherwise a fresh device owner would need one manual tap.
            allowlistForLockTaskIfDeviceOwner(activity);
            DevicePolicyManager dpm = (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm != null && dpm.isLockTaskPermitted(getContext().getPackageName())) {
                enterKiosk(activity);
            }
        } catch (RuntimeException e) {
            Logger.warn("PosHardware: automatic kiosk entry failed: " + e.getMessage());
        }
    }

    /** Must run on the UI thread. */
    private void allowlistForLockTaskIfDeviceOwner(Activity activity) {
        // When the app is the device owner (adb shell dpm set-device-owner), allowlist it so
        // startLockTask() enters Lock Task directly without the screen pinning confirmation.
        DevicePolicyManager dpm = (DevicePolicyManager) activity.getSystemService(Context.DEVICE_POLICY_SERVICE);
        if (dpm != null && dpm.isDeviceOwnerApp(activity.getPackageName())) {
            ComponentName admin = new ComponentName(activity, PosDeviceAdminReceiver.class);
            dpm.setLockTaskPackages(admin, new String[] { activity.getPackageName() });
        }
    }

    /** Must run on the UI thread. */
    private void enterKiosk(Activity activity) {
        activity.startLockTask();
        hideSystemBars(activity);
        kioskActive = true;
    }

    /** Must run on the UI thread. */
    @SuppressWarnings("deprecation")
    private void hideSystemBars(Activity activity) {
        Window window = activity.getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            window
                .getDecorView()
                .setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION |
                    View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                    View.SYSTEM_UI_FLAG_FULLSCREEN |
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                );
        }
    }

    /** Must run on the UI thread. */
    @SuppressWarnings("deprecation")
    private void showSystemBars(Activity activity) {
        Window window = activity.getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.show(WindowInsets.Type.systemBars());
            }
        } else {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    // ---------------------------------------------------------------------
    // Bluetooth Classic SPP
    // ---------------------------------------------------------------------

    @PluginMethod
    public void listPairedBluetoothPrinters(PluginCall call) {
        whenBluetoothPermitted(call, () -> resolvePairedPrinters(call));
    }

    @PluginMethod
    public void printEscPosRaw(PluginCall call) {
        final String rawMac = call.getString("macAddress");
        final String mac = rawMac == null ? "" : rawMac.trim().toUpperCase(Locale.ROOT);
        if (!BluetoothAdapter.checkBluetoothAddress(mac)) {
            call.reject("Alamat MAC printer tidak valid.", CODE_INVALID_PRINTER_MAC);
            return;
        }

        final byte[] payload = decodePayload(call.getString("base64Bytes"));
        if (payload == null || payload.length == 0) {
            call.reject("Data struk kosong atau bukan Base64 yang valid sehingga tidak dapat dicetak.", CODE_EMPTY_PRINT_DATA);
            return;
        }

        whenBluetoothPermitted(call, () -> submitPrintJob(call, mac, payload));
    }

    @PermissionCallback
    private void onBluetoothPermissionResult(PluginCall ignored) {
        final List<PendingAction> waiting;
        synchronized (permissionLock) {
            waiting = new ArrayList<>(pendingActions);
            pendingActions.clear();
            permissionRequestInFlight = false;
        }

        final boolean granted = hasBluetoothPermission();
        for (PendingAction pending : waiting) {
            if (granted) {
                pending.action.run();
            } else {
                pending.call.reject(
                    "Izin Bluetooth ditolak. Izinkan \"Perangkat di sekitar\" untuk aplikasi ini di pengaturan Android.",
                    CODE_BLUETOOTH_PERMISSION_DENIED
                );
            }
        }
    }

    /**
     * Runs the action once the Android 12+ runtime Bluetooth permission is granted. Calls that arrive
     * while the permission dialog is open wait for the same dialog instead of opening another one.
     */
    private void whenBluetoothPermitted(PluginCall call, Runnable action) {
        if (hasBluetoothPermission()) {
            action.run();
            return;
        }
        if (!isPermissionDeclared(BLUETOOTH_ALIAS)) {
            call.reject(
                "Izin BLUETOOTH_CONNECT dan BLUETOOTH_SCAN belum dideklarasikan di AndroidManifest.xml.",
                CODE_BLUETOOTH_PERMISSION_DENIED
            );
            return;
        }

        final boolean launchRequest;
        synchronized (permissionLock) {
            pendingActions.add(new PendingAction(call, action));
            launchRequest = !permissionRequestInFlight;
            permissionRequestInFlight = true;
        }
        if (launchRequest) {
            requestPermissionForAlias(BLUETOOTH_ALIAS, call, "onBluetoothPermissionResult");
        }
    }

    private boolean hasBluetoothPermission() {
        // Before Android 12 the legacy BLUETOOTH permissions are install-time only.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;
        }
        return getPermissionState(BLUETOOTH_ALIAS) == PermissionState.GRANTED;
    }

    private BluetoothAdapter getEnabledAdapterOrReject(PluginCall call) {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null) {
            call.reject("Tablet ini tidak mendukung Bluetooth.", CODE_BLUETOOTH_UNAVAILABLE);
            return null;
        }
        if (!adapter.isEnabled()) {
            call.reject("Bluetooth tablet belum aktif. Aktifkan Bluetooth lalu coba lagi.", CODE_BLUETOOTH_UNAVAILABLE);
            return null;
        }
        return adapter;
    }

    @SuppressLint("MissingPermission")
    private void resolvePairedPrinters(PluginCall call) {
        BluetoothAdapter adapter = getEnabledAdapterOrReject(call);
        if (adapter == null) {
            return;
        }

        JSArray printers = new JSArray();
        try {
            Set<BluetoothDevice> bonded = adapter.getBondedDevices();
            if (bonded != null) {
                // All paired devices are returned: thermal printers report many different device classes.
                for (BluetoothDevice device : bonded) {
                    String name = device.getName();
                    JSObject item = new JSObject();
                    item.put("name", name == null || name.trim().isEmpty() ? "Printer Bluetooth" : name.trim());
                    item.put("macAddress", device.getAddress());
                    printers.put(item);
                }
            }
        } catch (SecurityException e) {
            call.reject("Izin Bluetooth ditolak.", CODE_BLUETOOTH_PERMISSION_DENIED, e);
            return;
        }

        JSObject result = new JSObject();
        result.put("printers", printers);
        call.resolve(result);
    }

    private void submitPrintJob(PluginCall call, String mac, byte[] payload) {
        final BluetoothAdapter adapter = getEnabledAdapterOrReject(call);
        if (adapter == null) {
            return;
        }
        try {
            ioExecutor.execute(() -> writeToPrinter(adapter, mac, payload, call));
        } catch (RejectedExecutionException e) {
            call.reject("Layanan cetak sudah berhenti. Mulai ulang aplikasi lalu coba lagi.", CODE_BLUETOOTH_UNAVAILABLE, e);
        }
    }

    /** Runs on the ioExecutor thread. Resolves or rejects the call after the socket is closed. */
    @SuppressLint("MissingPermission")
    private void writeToPrinter(BluetoothAdapter adapter, String mac, byte[] payload, PluginCall call) {
        final Object printerLock = printerLocks.computeIfAbsent(mac, key -> new Object());
        String failureCode = null;
        String failureMessage = null;
        Exception failure = null;

        synchronized (printerLock) {
            BluetoothSocket socket = null;
            OutputStream out = null;
            InputStream input = null;
            try {
                BluetoothDevice device = adapter.getRemoteDevice(mac);
                // Discovery slows down and can break RFCOMM connects.
                adapter.cancelDiscovery();
                socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                socket.connect();
                out = socket.getOutputStream();
                input = socket.getInputStream();

                if (isPaperOut(input, out)) {
                    // Nothing is written, so the job stays retryable and a refill cannot print a stale duplicate.
                    failureCode = CODE_PRINTER_PAPER_OUT;
                    failureMessage = "Kertas printer habis. Isi ulang kertas lalu tekan Coba cetak ulang.";
                } else {
                    out.write(payload);
                    out.flush();
                    try {
                        Thread.sleep(PRINT_DRAIN_DELAY_MS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
            } catch (SecurityException e) {
                failureCode = CODE_BLUETOOTH_PERMISSION_DENIED;
                failureMessage = "Izin Bluetooth ditolak.";
                failure = e;
            } catch (IOException e) {
                failureCode = CODE_BLUETOOTH_DISCONNECTED;
                failureMessage = "Printer tidak terhubung. Pastikan printer menyala, dalam jangkauan, dan sudah dipasangkan.";
                failure = e;
            } catch (RuntimeException e) {
                failureCode = CODE_BLUETOOTH_DISCONNECTED;
                failureMessage = "Gagal mengirim data ke printer: " + e.getMessage();
                failure = e;
            } finally {
                closeQuietly(input);
                closeQuietly(out);
                closeQuietly(socket);
            }
        }

        if (failureCode == null) {
            call.resolve();
        } else {
            call.reject(failureMessage, failureCode, failure);
        }
    }

    /**
     * Sends DLE EOT 4 and reads one status byte, polling available() against a deadline so the read
     * can never block. Returns true only when a byte arrives in time and both paper-end bits are set.
     * Printers that do not answer (many do not) return false after the timeout and printing proceeds.
     */
    private static boolean isPaperOut(InputStream input, OutputStream out) throws IOException {
        // Drop anything the printer already sent on its own so it cannot be mistaken for the reply.
        while (input.available() > 0) {
            input.read();
        }

        out.write(PAPER_STATUS_REQUEST);
        out.flush();

        final long deadline = SystemClock.elapsedRealtime() + PAPER_STATUS_TIMEOUT_MS;
        while (input.available() == 0) {
            if (SystemClock.elapsedRealtime() >= deadline) {
                return false;
            }
            try {
                Thread.sleep(PAPER_STATUS_POLL_MS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }

        final int status = input.read();
        return status >= 0 && (status & PAPER_END_MASK) == PAPER_END_MASK;
    }

    private static byte[] decodePayload(String base64Bytes) {
        if (base64Bytes == null || base64Bytes.trim().isEmpty()) {
            return null;
        }
        try {
            return Base64.decode(base64Bytes, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static void closeQuietly(Closeable closeable) {
        if (closeable == null) {
            return;
        }
        try {
            closeable.close();
        } catch (IOException ignored) {
            // Nothing useful to do when the socket is already gone.
        }
    }
}
