package com.easylog.app

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import org.json.JSONArray
import org.json.JSONObject

/**
 * CarBluetoothReceiver
 *
 * Listens for system-level Bluetooth connection & disconnection events directly from Android OS.
 * Completely independent of Tasker or any third-party app.
 *
 * Triggered automatically when the phone pairs with the car's hands-free/A2DP audio system.
 * Hands-off, in-pocket UX: Starts the foreground location service immediately without physical unlock.
 *
 * Only the devices of the cars that are set up in the web app count. Every other device is ignored.
 */
class CarBluetoothReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "EasyLog_BT_Receiver"
        const val PREFS_NAME = "easylog_native_prefs"
        const val KEY_PAIRED_CAR_NAME = "configured_car_bluetooth_name"
        const val KEY_VEHICLE_REGO = "configured_vehicle_rego"
        const val KEY_PASSENGER_MODE = "is_passenger_mode_active"

        // Every car that has a device: [{"name", "macAddress", "vehicleReg"}].
        // An older web app does not send this list, but only the name and the registration of one car.
        const val KEY_CARS = "configured_cars"

        fun configuredCars(context: Context): List<JSONObject> {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val cars = prefs.getString(KEY_CARS, null)?.let { JSONArray(it) } ?: JSONArray().put(
                JSONObject()
                    .put("name", prefs.getString(KEY_PAIRED_CAR_NAME, ""))
                    .put("vehicleReg", prefs.getString(KEY_VEHICLE_REGO, ""))
            )
            return (0 until cars.length()).mapNotNull { cars.optJSONObject(it) }.filter { it.optString("name").isNotBlank() }
        }
    }

    @SuppressLint("MissingPermission")
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val device = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
        }

        val deviceName = try {
            device?.name ?: device?.address ?: "Unknown Car Device"
        } catch (e: SecurityException) {
            "Bluetooth Device (Permission restricted)"
        }

        val deviceAddress = try {
            device?.address ?: ""
        } catch (e: SecurityException) {
            ""
        }

        // The name that the user has given the device on the phone. The set-up screen shows this one.
        val alias = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) device?.alias else null
        } catch (e: SecurityException) {
            null
        }
        val shownName = if (alias.isNullOrBlank()) deviceName else alias

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val isPassengerMode = prefs.getBoolean(KEY_PASSENGER_MODE, false)
        val car = findCar(context, deviceAddress, listOf(shownName, deviceName))
        val isCarOfDrive = deviceAddress.equals(EasyLogTrackingService.activeDrive(context)?.optString("macAddress"), ignoreCase = true)

        Log.d(TAG, "Bluetooth Action: $action on device: $shownName ($deviceAddress)")

        when (action) {
            BluetoothDevice.ACTION_ACL_CONNECTED -> {
                // The set-up screen offers the device that is connected now, so this is noted for every device
                prefs.edit()
                    .putBoolean("is_bluetooth_connected", true)
                    .putString("last_connected_device_name", shownName)
                    .putString("last_connected_device_mac", deviceAddress)
                    .putLong("last_connected_time", System.currentTimeMillis())
                    .apply()

                if (car == null) {
                    Log.d(TAG, "Connected device '$shownName' ($deviceAddress) belongs to no car. Skipping.")
                    return
                }

                val vehicleRego = car.optString("vehicleReg").ifEmpty { "MY-CAR" }
                val isSameDrive = EasyLogTrackingService.isTrackingActive && isCarOfDrive

                // Passenger mode only keeps a new drive from starting. The one that is running goes on when its car comes back.
                if (isPassengerMode && !isSameDrive) {
                    Log.i(TAG, "Passenger mode active. Skipping automatic trip tracking.")
                    // So does a trip that the driver has started by hand. Only the web app knows of it.
                    MainActivity.instance?.runOnUiThread {
                        MainActivity.instance?.notifyJsBluetoothConnected(shownName, deviceAddress, vehicleRego)
                    }
                    return
                }

                Log.i(TAG, "🚗 Car Bluetooth Connected! Starting GPS Drive Service...")

                if (isSameDrive || mayRecordDrive(context)) {
                    // Start the GPS Foreground Tracking Service immediately. It tells the web app.
                    val serviceIntent = Intent(context, EasyLogTrackingService::class.java).apply {
                        this.action = EasyLogTrackingService.ACTION_START_TRACKING
                        putExtra(EasyLogTrackingService.EXTRA_DEVICE_NAME, shownName)
                        putExtra(EasyLogTrackingService.EXTRA_DEVICE_MAC, deviceAddress)
                        putExtra(EasyLogTrackingService.EXTRA_VEHICLE_REGO, vehicleRego)
                    }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        context.startForegroundService(serviceIntent)
                    } else {
                        context.startService(serviceIntent)
                    }
                } else {
                    Log.w(TAG, "The location permission does not allow recording while the app is closed.")
                    EasyLogTrackingService.postLocationNeededNotification(context)
                    MainActivity.instance?.runOnUiThread {
                        MainActivity.instance?.notifyJsBluetoothConnected(shownName, deviceAddress, vehicleRego)
                    }
                }

                if (MainActivity.instance == null) {
                    // Launch MainActivity with flags allowing wake from lockscreen
                    val launchIntent = Intent(context, MainActivity::class.java).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        putExtra("action", "bluetooth_start")
                        putExtra("device", shownName)
                        putExtra("macAddress", deviceAddress)
                        putExtra("vehicle", vehicleRego)
                    }
                    try {
                        context.startActivity(launchIntent)
                    } catch (e: Exception) {
                        Log.w(TAG, "Could not start MainActivity from receiver (OS restricted in background; service is running)", e)
                    }
                }
            }

            BluetoothDevice.ACTION_ACL_DISCONNECTED -> {
                if (deviceAddress.equals(prefs.getString("last_connected_device_mac", ""), ignoreCase = true)) {
                    prefs.edit()
                        .putBoolean("is_bluetooth_connected", false)
                        .putLong("last_disconnected_time", System.currentTimeMillis())
                        .apply()
                }

                if (EasyLogTrackingService.isTrackingActive) {
                    if (!isCarOfDrive) return // headphones or a second car do not end the drive
                    Log.i(TAG, "🛑 Car Bluetooth link dropped (engine crank or car stopped). Requesting graceful stop with 35s reconnect grace period...")

                    // Request graceful stop from EasyLogTrackingService (handles 35s engine-crank grace window)
                    val serviceIntent = Intent(context, EasyLogTrackingService::class.java).apply {
                        this.action = EasyLogTrackingService.ACTION_STOP_TRACKING
                    }
                    context.startService(serviceIntent)
                    return
                }

                // Android had stopped the app during the drive. What was recorded until then is the drive.
                if (isCarOfDrive) EasyLogTrackingService.finishInterruptedDrive(context)

                // If EasyLogTrackingService is not running (e.g. tracking purely in browser/PWA inside MainActivity),
                // pass disconnect to MainActivity's JS bridge which also applies reconnect grace period
                if (car != null) {
                    MainActivity.instance?.runOnUiThread {
                        MainActivity.instance?.notifyJsBluetoothDisconnected()
                    }
                }
            }
        }
    }

    /** The car that a device belongs to. As in the web app, the address counts first, then the name, then a part of the name. */
    private fun findCar(context: Context, address: String, names: List<String>): JSONObject? {
        val cars = configuredCars(context)
        fun byName(isMatch: (String, String) -> Boolean) = cars.firstOrNull { car ->
            val carName = car.getString("name").trim().lowercase()
            names.any { isMatch(it.trim().lowercase(), carName) }
        }
        return cars.firstOrNull { car ->
            address.isNotEmpty() && listOf("macAddress", "name").any { address.equals(car.optString(it), ignoreCase = true) }
        } ?: byName { name, carName -> name == carName }
            ?: byName { name, carName -> minOf(name.length, carName.length) > 2 && (name in carName || carName in name) }
    }

    /**
     * Whether the service gets positions now. From Android 11 on, a service that starts while the app is closed only gets them
     * with "Allow all the time". From Android 14 on, the app crashes without it.
     */
    private fun mayRecordDrive(context: Context): Boolean {
        fun isGranted(permission: String) = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
        if (!isGranted(Manifest.permission.ACCESS_FINE_LOCATION)) return false
        val isAppOnScreen = MainActivity.instance?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) == true
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.R || isAppOnScreen || isGranted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    }
}
