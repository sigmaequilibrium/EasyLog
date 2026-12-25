package com.easylog.app

import android.Manifest
import android.annotation.SuppressLint
import android.annotation.TargetApi
import android.app.KeyguardManager
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.*
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

class MainActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "EasyLog_MainActivity"

        // The address of your EasyLog server. README.md says what it needs.
        private const val SERVER_URL = "https://easylog.app/"

        var instance: MainActivity? = null
    }

    private lateinit var webView: WebView
    private var isPageLoaded = false
    private val pendingScripts = mutableListOf<String>()

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val fineLocationGranted = permissions[Manifest.permission.ACCESS_FINE_LOCATION] ?: false
        val cameraGranted = permissions[Manifest.permission.CAMERA] ?: false
        val btConnectGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            permissions[Manifest.permission.BLUETOOTH_CONNECT] ?: false
        } else true

        if (fineLocationGranted && cameraGranted && btConnectGranted) {
            Toast.makeText(this, "EasyLog permissions active for Camera, Bluetooth, and GPS", Toast.LENGTH_SHORT).show()
        }

        requestBackgroundLocation()
    }

    private val backgroundLocationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            Log.i(TAG, "Background location permission granted.")
        }
    }

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        val uris = when {
            data?.clipData != null -> {
                val count = data.clipData!!.itemCount
                Array(count) { i -> data.clipData!!.getItemAt(i).uri }
            }
            data?.data != null -> arrayOf(data.data!!)
            else -> null
        }
        fileChooserCallback?.onReceiveValue(uris)
        fileChooserCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this

        // Enable execution and display over lock screen (hands-off, in-pocket UX)
        wakeAndDismissLockscreen()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.setGeolocationEnabled(true)
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    callback?.invoke(origin, true, false)
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    runOnUiThread {
                        request?.grant(request.resources)
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback

                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        type = "image/*"
                    }
                    // A page that asks for files by their ending, such as a backup, gives a type that no app on the phone knows
                    if (intent.type?.startsWith(".") == true) intent.type = "*/*"
                    try {
                        fileChooserLauncher.launch(intent)
                    } catch (e: Exception) {
                        fileChooserCallback = null
                        return false
                    }
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    isPageLoaded = true
                    injectNativeBridge()

                    // If a Bluetooth connection or a notification launched the activity, dispatch it now
                    pendingScripts.forEach { runInWebApp(it) }
                    pendingScripts.clear()
                }
            }

            // Expose Native Android API to JavaScript via window.AndroidBridge
            addJavascriptInterface(AndroidWebInterface(this@MainActivity), "AndroidBridge")
        }

        setContentView(webView)
        requestRequiredPermissions()

        // When Android opens the app again later, it passes on the intent of the last time. That one is done.
        val isOpenedAgain = savedInstanceState != null || (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
        if (!isOpenedAgain) handleIntent(intent)

        webView.loadUrl(SERVER_URL)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        wakeAndDismissLockscreen()
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.getStringExtra("action") ?: intent.action
        val device = intent.getStringExtra("device")
        val macAddress = intent.getStringExtra("macAddress") ?: ""
        val vehicle = intent.getStringExtra("vehicle") ?: ""

        if (action == "bluetooth_start" && !device.isNullOrEmpty()) {
            notifyJsBluetoothConnected(device, macAddress, vehicle)
        } else if (action == "verify_trips") {
            runInWebApp("window.dispatchEvent(new CustomEvent('open-verification-queue'));")
        }
    }

    private fun wakeAndDismissLockscreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            val keyguardManager = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
            keyguardManager?.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                android.view.WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD or
                android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
    }

    private fun requestRequiredPermissions() {
        val needed = mutableListOf<String>()

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_SCAN)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        // Saving a file in the Downloads folder needs this up to Android 9
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            }
        }

        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else if (CarBluetoothReceiver.configuredCars(this).isNotEmpty()) {
            requestBackgroundLocation()
        }
    }

    /**
     * Asks for "Allow all the time". From Android 11 on, a drive that starts while the app is closed cannot be recorded without it.
     * Android only accepts this question after the one for the location while the app is open.
     */
    private fun requestBackgroundLocation() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        fun isGranted(permission: String) = ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
        if (isGranted(Manifest.permission.ACCESS_FINE_LOCATION) && !isGranted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
            backgroundLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    /** Runs a script in the web app. It waits until the page has loaded and the web app listens, which is a moment later. */
    private fun runInWebApp(script: String) {
        if (!isPageLoaded) {
            pendingScripts.add(script)
            return
        }
        webView.evaluateJavascript(
            """
            (function run() {
                if (!window.EasyLogNative) return setTimeout(run, 200);
                $script
            })();
            """.trimIndent(),
            null
        )
    }

    fun notifyJsBluetoothConnected(deviceName: String, deviceAddress: String = "", vehicleRego: String = "") {
        // The name comes from the other device. As a quoted string it cannot break the script or add to it.
        val name = JSONObject.quote(deviceName)
        val address = JSONObject.quote(deviceAddress)
        val vehicle = JSONObject.quote(vehicleRego)
        runInWebApp("window.EasyLogNative.onBluetoothConnected($name, $vehicle, $address);")
    }

    fun notifyJsBluetoothDisconnected() {
        runInWebApp("window.EasyLogNative.onBluetoothDisconnected();")
    }

    private fun injectNativeBridge() {
        webView.evaluateJavascript(
            """
            window.isAndroidNativeApp = true;
            """.trimIndent(),
            null
        )
    }

    override fun onDestroy() {
        super.onDestroy()
        if (instance == this) instance = null
    }

    /**
     * Native Bridge methods callable from React/TypeScript: window.AndroidBridge.*
     */
    class AndroidWebInterface(private val context: Context) {

        // The trips that the web app has asked for and not cleared yet
        private var givenTrips = "[]"

        @JavascriptInterface
        fun isNative(): Boolean = true

        /** One car and the passenger mode. This is all that an older web app sends, so it replaces the list of syncCars. */
        @JavascriptInterface
        fun syncPreferences(carName: String, vehicleRego: String, passengerMode: Boolean) {
            val prefs = context.getSharedPreferences(CarBluetoothReceiver.PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(CarBluetoothReceiver.KEY_PAIRED_CAR_NAME, carName)
                .putString(CarBluetoothReceiver.KEY_VEHICLE_REGO, vehicleRego)
                .putBoolean(CarBluetoothReceiver.KEY_PASSENGER_MODE, passengerMode)
                .remove(CarBluetoothReceiver.KEY_CARS)
                .apply()
        }

        /** All cars that have a Bluetooth device: [{"name", "macAddress", "vehicleReg"}]. Called after syncPreferences. */
        @JavascriptInterface
        fun syncCars(carsJson: String) {
            val prefs = context.getSharedPreferences(CarBluetoothReceiver.PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(CarBluetoothReceiver.KEY_CARS, JSONArray(carsJson).toString()).apply()
        }

        @JavascriptInterface
        fun getPairedDevices(): String {
            return try {
                val bluetoothManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
                val adapter = bluetoothManager?.adapter ?: BluetoothAdapter.getDefaultAdapter()
                val bonded = adapter?.bondedDevices ?: emptySet()
                val list = JSONArray()
                for (dev in bonded) {
                    val obj = JSONObject()
                    val devName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !dev.alias.isNullOrEmpty()) {
                        dev.alias
                    } else {
                        dev.name ?: "Bluetooth Device"
                    }
                    obj.put("name", devName)
                    obj.put("macAddress", dev.address ?: "")
                    list.put(obj)
                }
                list.toString()
            } catch (e: SecurityException) {
                "[]"
            } catch (e: Exception) {
                "[]"
            }
        }

        @JavascriptInterface
        fun getActiveConnectedDevice(): String {
            return try {
                // 1. Check if EasyLogTrackingService is already actively tracking a connected device
                if (EasyLogTrackingService.isTrackingActive && EasyLogTrackingService.currentConnectedDeviceName.isNotEmpty()) {
                    val obj = JSONObject().apply {
                        put("name", EasyLogTrackingService.currentConnectedDeviceName)
                        put("macAddress", EasyLogTrackingService.currentConnectedDeviceMac)
                    }
                    return obj.toString()
                }

                // 2. Check SharedPreferences for active Bluetooth connection state
                val prefs = context.getSharedPreferences(CarBluetoothReceiver.PREFS_NAME, Context.MODE_PRIVATE)
                val isConnected = prefs.getBoolean("is_bluetooth_connected", false)
                val lastDev = prefs.getString("last_connected_device_name", "")
                val lastMac = prefs.getString("last_connected_device_mac", "")
                if (isConnected && !lastDev.isNullOrEmpty()) {
                    val obj = JSONObject().apply {
                        put("name", lastDev)
                        put("macAddress", lastMac ?: "")
                    }
                    return obj.toString()
                }

                "{}"
            } catch (e: Exception) {
                "{}"
            }
        }

        @JavascriptInterface
        fun getTrackedDistanceKm(): Double {
            return EasyLogTrackingService.currentDistanceKm
        }

        @JavascriptInterface
        fun isTripActive(): Boolean {
            return EasyLogTrackingService.isTrackingActive
        }

        @JavascriptInterface
        fun getCompletedNativeTrips(): String {
            givenTrips = EasyLogTrackingService.completedTrips(context)
            return givenTrips
        }

        @JavascriptInterface
        fun clearCompletedNativeTrips() {
            EasyLogTrackingService.removeCompletedTrips(context, givenTrips)
        }

        /**
         * Saves a file in the Downloads folder, because a WebView does not do that by itself. The file comes in pieces with
         * the same id: a logbook with photos is too large for one text. Returns false when it could not be saved.
         */
        @JavascriptInterface
        fun saveFile(id: String, name: String, base64: String, isLast: Boolean): Boolean {
            // Nothing shows up in the Downloads folder before the file is complete
            val file = File(context.cacheDir, "download-${File(id).name}")
            return try {
                file.appendBytes(Base64.decode(base64, Base64.DEFAULT))
                if (isLast) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        saveInMediaStore(name, file)
                    } else {
                        saveInDownloadsFolder(File(name), file)
                    }
                    file.delete()
                }
                true
            } catch (e: Exception) {
                Log.e(TAG, "Could not save $name", e)
                file.delete()
                false
            }
        }

        @TargetApi(Build.VERSION_CODES.Q)
        private fun saveInMediaStore(name: String, file: File) {
            // A type that does not fit the name makes Android change the name
            val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(File(name).extension) ?: "application/octet-stream"
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, type)
            }
            val saved = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
            try {
                context.contentResolver.openOutputStream(saved)!!.use { out -> file.inputStream().use { it.copyTo(out) } }
            } catch (e: Exception) {
                context.contentResolver.delete(saved, null, null)
                throw e
            }
        }

        @Suppress("DEPRECATION")
        private fun saveInDownloadsFolder(name: File, file: File) {
            val folder = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            folder.mkdirs()
            // A file that has this name already stays
            val names = generateSequence(1) { it + 1 }.map { "${name.nameWithoutExtension} ($it).${name.extension}" }
            val saved = (sequenceOf(name.name) + names).map { File(folder, it) }.first { !it.exists() }
            file.copyTo(saved)
            MediaScannerConnection.scanFile(context, arrayOf(saved.path), null, null)
        }

        /**
         * Resolves exact street address synchronously/on-demand via native Google Play Services Geocoder
         */
        @JavascriptInterface
        fun reverseGeocode(lat: Double, lon: Double): String {
            if (lat == 0.0 && lon == 0.0) return ""
            return try {
                val geocoder = Geocoder(context, Locale.getDefault())
                @Suppress("DEPRECATION")
                val list: List<Address>? = geocoder.getFromLocation(lat, lon, 1)
                if (!list.isNullOrEmpty()) {
                    val addr = list[0]
                    val streetNum = addr.subThoroughfare ?: ""
                    val streetName = addr.thoroughfare ?: ""
                    val street = if (streetNum.isNotEmpty() && streetName.isNotEmpty()) {
                        "$streetNum $streetName"
                    } else {
                        streetName.ifEmpty { streetNum }
                    }
                    val suburb = addr.locality ?: addr.subAdminArea ?: ""
                    val state = addr.adminArea ?: ""

                    when {
                        street.isNotEmpty() && suburb.isNotEmpty() -> "$street, $suburb $state".trim()
                        street.isNotEmpty() -> "$street, $state".trim()
                        !addr.getAddressLine(0).isNullOrEmpty() -> addr.getAddressLine(0)
                        suburb.isNotEmpty() -> "$suburb, $state".trim()
                        else -> ""
                    }
                } else {
                    ""
                }
            } catch (e: Exception) {
                ""
            }
        }
    }
}
