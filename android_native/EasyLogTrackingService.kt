package com.easylog.app

import android.annotation.SuppressLint
import android.app.*
import android.content.Context
import android.content.Intent
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.*

/**
 * EasyLogTrackingService
 *
 * Runs as an Android Foreground Service with location access while driving.
 * Keeps GPS tracking alive in the background while the phone is locked or in pocket.
 * Stores trips persistently in SharedPreferences so trips are NEVER lost, even without
 * physical unlock of the device (hands-off, in-pocket UX). The running drive is stored as well:
 * if Android stops the app on the way, the service goes on with it, or logs it as far as it came.
 *
 * Includes built-in 35s engine-crank / starter voltage drop protection:
 * When starting the car, temporary Bluetooth drops during engine cranking are ignored
 * and tracking continues smoothly without errors or fragmented trips.
 */
class EasyLogTrackingService : Service(), LocationListener {

    companion object {
        const val ACTION_START_TRACKING = "com.easylog.app.START_TRACKING"
        const val ACTION_STOP_TRACKING = "com.easylog.app.STOP_TRACKING"
        const val ACTION_STOP_TRACKING_FORCE = "com.easylog.app.STOP_TRACKING_FORCE"
        const val EXTRA_DEVICE_NAME = "device_name"
        const val EXTRA_DEVICE_MAC = "device_mac"
        const val EXTRA_VEHICLE_REGO = "vehicle_rego"

        const val PREFS_NAME = "easylog_native_prefs"
        const val KEY_COMPLETED_TRIPS = "completed_native_trips"
        const val KEY_ACTIVE_TRIP = "active_native_trip"

        private const val CHANNEL_ID = "easylog_driving_channel"
        private const val NOTIFICATION_ID = 4040
        private const val TAG = "EasyLog_GPS_Service"

        // Engine start & ignition crank protection: 35 seconds grace period
        const val DEFAULT_CRANK_GRACE_PERIOD_MS = 35_000L

        // Limits for the positions that count: a rough or old one can be far away from the car
        private const val MAX_ACCURACY_M = 18.0f
        private const val MAX_START_AGE_NS = 30_000_000_000L

        // Android starts a service that it has stopped again soon, or not at all
        private const val MAX_INTERRUPTION_MS = 30 * 60_000L

        // The web app reads these on another thread
        @Volatile var currentDistanceKm: Double = 0.0
        @Volatile var isTrackingActive: Boolean = false
        @Volatile var isDisconnectGraceActive: Boolean = false
        @Volatile var currentConnectedDeviceName: String = ""
        @Volatile var currentConnectedDeviceMac: String = ""

        private fun prefsOf(context: Context) = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        private fun bootCount(context: Context) = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)

        /** The drive that is running, or the one that was running when Android stopped the app. */
        fun activeDrive(context: Context): JSONObject? = prefsOf(context).getString(KEY_ACTIVE_TRIP, null)?.let { JSONObject(it) }

        /** The trips that wait for the web app. An interrupted drive is one of them as soon as nothing will go on with it. */
        fun completedTrips(context: Context): String {
            val drive = activeDrive(context)
            if (drive != null) {
                val isPhoneRestarted = drive.getInt("bootCount") != bootCount(context)
                val isGivenUp = System.currentTimeMillis() - drive.getLong("savedMs") > MAX_INTERRUPTION_MS
                if (drive.getBoolean("isCarGone") || isPhoneRestarted || isGivenUp) finishInterruptedDrive(context)
            }
            return prefsOf(context).getString(KEY_COMPLETED_TRIPS, "[]") ?: "[]"
        }

        /** Logs the drive that was running when Android stopped the app. Does nothing while the service is recording. */
        @Synchronized
        fun finishInterruptedDrive(context: Context) {
            if (isTrackingActive) return
            val drive = activeDrive(context) ?: return
            completeDrive(context, drive, drive.getLong("savedMs") - drive.getLong("startMs"))
        }

        /** Moves the active drive to the completed trips. One step does both, so that a drive is never lost or logged twice. */
        @Synchronized
        private fun completeDrive(context: Context, drive: JSONObject, durationMs: Long) {
            val prefs = prefsOf(context)
            val edit = prefs.edit().remove(KEY_ACTIVE_TRIP)
            val distanceKm = drive.getDouble("exactKm")

            // Discard 0-distance false starts (e.g. key turned on then off within seconds without driving)
            if (distanceKm < 0.1 && durationMs < 60_000L) {
                edit.commit()
                Log.i(TAG, "🛑 Zero-distance ignition false start (<0.1 km, <60s) discarded without saving empty trip.")
                return
            }
            val trips = JSONArray(prefs.getString(KEY_COMPLETED_TRIPS, "[]")).put(drive)
            edit.putString(KEY_COMPLETED_TRIPS, trips.toString()).commit()
            Log.i(TAG, "🛑 Drive tracking stopped. Logged: $distanceKm km.")
            postTripFinishedNotification(context, distanceKm)
        }

        /** Changes the trips that still wait for the web app, or removes one with null. */
        @Synchronized
        private fun changeCompletedTrips(context: Context, change: (JSONObject) -> JSONObject?) {
            val prefs = prefsOf(context)
            val trips = JSONArray(prefs.getString(KEY_COMPLETED_TRIPS, "[]"))
            val changed = (0 until trips.length()).mapNotNull { change(trips.getJSONObject(it)) }
            prefs.edit().putString(KEY_COMPLETED_TRIPS, JSONArray(changed).toString()).commit()
        }

        /** Removes the trips that the web app has saved. One that was completed after it asked for them stays. */
        fun removeCompletedTrips(context: Context, savedTrips: String) {
            val saved = JSONArray(savedTrips)
            val ids = (0 until saved.length()).map { saved.getJSONObject(it).getString("id") }
            changeCompletedTrips(context) { trip -> trip.takeUnless { it.getString("id") in ids } }
        }

        private fun createNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Vehicle Drive Tracking",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Shows active GPS recording status while connected to your vehicle Bluetooth."
                    setShowBadge(false)
                }
                val nm = context.getSystemService(NotificationManager::class.java)
                nm?.createNotificationChannel(channel)
            }
        }

        private fun postTripFinishedNotification(context: Context, distanceKm: Double) {
            val distFormatted = String.format(Locale.US, "%.1f", distanceKm)
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                // An app that is open already goes on, and does not start anew
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("action", "verify_trips")
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                1,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            createNotificationChannel(context)
            val finishedNotification = NotificationCompat.Builder(context, CHANNEL_ID)
                .setContentTitle("🚗 Trip Finished: ${distFormatted} km Logged")
                .setContentText("Tap to verify trip purpose (Work vs Personal) for ATO compliance.")
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .build()

            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.notify(NOTIFICATION_ID + 1, finishedNotification)
        }

        /** Tells the driver why a drive is not recorded. A tap opens the page of the app in the phone's settings. */
        fun postLocationNeededNotification(context: Context) {
            val settingsIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val pendingIntent = PendingIntent.getActivity(
                context,
                2,
                settingsIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val text = "Tap here, then Permissions, then Location. Choose \"Allow all the time\" and precise location."

            createNotificationChannel(context)
            val notification = NotificationCompat.Builder(context, CHANNEL_ID)
                .setContentTitle("EasyLog cannot record while it is closed")
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentIntent(pendingIntent)
                .setAutoCancel(true)
                .build()

            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.notify(NOTIFICATION_ID + 2, notification)
        }
    }

    private var locationManager: LocationManager? = null
    private var powerManager: PowerManager? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private var latestStartId = 0
    private var isTracking = false
    private var driveId: String = ""
    private var totalDistanceKm = 0.0
    private var lastLocation: Location? = null
    private var isAfterInterruption = false
    private var startLocation: Location? = null
    private var startTimestamp: Long = 0
    private var startAddress: String = ""
    private var vehicleRego: String = "MY-CAR"
    private var deviceName: String = "Car Bluetooth"
    private var deviceMac: String = ""

    private val disconnectHandler = Handler(Looper.getMainLooper())
    private var pendingDisconnectRunnable: Runnable? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel(this)
        locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager

        try {
            wakeLock = powerManager?.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "EasyLog::BackgroundGpsWakeLock"
            )?.apply {
                setReferenceCounted(false)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to create wake lock", e)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStartId = startId
        // Android has stopped the app during a drive and starts the service again, without an intent
        if (intent == null) return resumeInterruptedDrive()
        val action = intent.action ?: return START_NOT_STICKY

        when (action) {
            ACTION_START_TRACKING -> {
                val reg = intent.getStringExtra(EXTRA_VEHICLE_REGO) ?: "MY-CAR"
                val dev = intent.getStringExtra(EXTRA_DEVICE_NAME) ?: "Car Bluetooth"
                val mac = intent.getStringExtra(EXTRA_DEVICE_MAC) ?: ""

                if (isTracking && !isDisconnectGraceActive) {
                    Log.i(TAG, "Drive already actively tracking for $vehicleRego ($currentConnectedDeviceName). Ignoring duplicate signal without error.")
                    return START_STICKY
                }

                // 1. If currently in engine-crank disconnect grace period, cancel the pending stop!
                // Bluetooth was lost and re-established as the car started.
                cancelPendingStop()
                val isSameCar = isTracking && (reg == vehicleRego || mac.equals(currentConnectedDeviceMac, ignoreCase = true))
                if (isSameCar) {
                    currentConnectedDeviceName = dev
                    currentConnectedDeviceMac = mac
                    Log.i(TAG, "🚗 Car Bluetooth re-established during engine start/crank grace period! Resuming drive seamlessly without error.")

                    saveActiveDrive()
                    updateTrackingNotification()
                } else {
                    // 2. The driver has changed to another car, or Android had stopped the app during the last drive.
                    if (isTracking) finishDrive() else finishInterruptedDrive(this)
                    vehicleRego = reg
                    deviceName = dev
                    deviceMac = mac
                }
                val isRecording = isSameCar || startForegroundTracking()

                // The web app reads the distance as soon as it hears of the car, so it hears of it last
                MainActivity.instance?.runOnUiThread {
                    MainActivity.instance?.notifyJsBluetoothConnected(dev, mac, reg)
                }
                if (!isRecording) return START_NOT_STICKY
            }
            ACTION_STOP_TRACKING -> {
                handleStopTracking(isForced = false)
            }
            ACTION_STOP_TRACKING_FORCE -> {
                handleStopTracking(isForced = true)
            }
        }

        return START_STICKY
    }

    /** Goes on with the drive from the saved state, unless the car was switched off in the meantime. */
    private fun resumeInterruptedDrive(): Int {
        val drive = activeDrive(this)
        if (drive == null || drive.getBoolean("isCarGone")) {
            finishInterruptedDrive(this)
            stopSelf(latestStartId)
            return START_NOT_STICKY
        }
        vehicleRego = drive.getString("vehicleReg")
        deviceName = drive.getString("deviceName")
        deviceMac = drive.getString("macAddress")
        return if (startForegroundTracking(drive)) START_STICKY else START_NOT_STICKY
    }

    private fun cancelPendingStop() {
        pendingDisconnectRunnable?.let { disconnectHandler.removeCallbacks(it) }
        pendingDisconnectRunnable = null
        isDisconnectGraceActive = false
    }

    private fun handleStopTracking(isForced: Boolean = false) {
        if (!isTracking) return

        if (!isForced) {
            if (isDisconnectGraceActive) {
                // Already holding grace period
                return
            }

            isDisconnectGraceActive = true
            saveActiveDrive()
            Log.i(TAG, "🛑 Bluetooth link dropped. Holding active drive for ${DEFAULT_CRANK_GRACE_PERIOD_MS / 1000}s engine start/crank grace period...")

            // Keep notification showing tracking during engine start
            val notification = buildTrackingNotification("Engine start / paused • Continuing tracking ($currentDistanceKm km)")
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            notificationManager?.notify(NOTIFICATION_ID, notification)

            pendingDisconnectRunnable = Runnable {
                isDisconnectGraceActive = false
                pendingDisconnectRunnable = null
                Log.i(TAG, "Engine-crank grace period expired. Finalizing completed drive.")
                stopForegroundTracking()
            }
            disconnectHandler.postDelayed(pendingDisconnectRunnable!!, DEFAULT_CRANK_GRACE_PERIOD_MS)
            return
        }

        // Forced stop
        cancelPendingStop()
        stopForegroundTracking()
    }

    /** Starts a new drive, or goes on with an interrupted one. Returns false when Android does not allow it. */
    private fun startForegroundTracking(interrupted: JSONObject? = null): Boolean {
        totalDistanceKm = interrupted?.getDouble("exactKm") ?: 0.0

        // Show ongoing notification immediately
        val notification = buildTrackingNotification("Connected to $deviceName ($vehicleRego) • Tracking Drive")
        try {
            startForeground(NOTIFICATION_ID, notification)
        } catch (e: RuntimeException) {
            Log.e(TAG, "Android does not let the service record this drive", e)
            finishInterruptedDrive(this)
            stopSelf(latestStartId)
            return false
        }

        driveId = interrupted?.getString("id") ?: UUID.randomUUID().toString()
        startTimestamp = interrupted?.getLong("startMs") ?: System.currentTimeMillis()
        startAddress = interrupted?.getString("startAddress") ?: ""
        startLocation = interrupted?.let { savedLocation(it, "startLat", "startLon") }
        lastLocation = interrupted?.let { savedLocation(it, "endLat", "endLon") }
        isAfterInterruption = interrupted != null

        currentConnectedDeviceName = deviceName
        currentConnectedDeviceMac = deviceMac
        currentDistanceKm = Math.round(totalDistanceKm * 100.0) / 100.0
        isTracking = true
        isTrackingActive = true // after the distance, so that the web app never takes the one of the last drive

        // Acquire WakeLock to prevent CPU sleep in pocket
        try {
            wakeLock?.acquire(4 * 60 * 60 * 1000L) // 4 hours maximum
        } catch (e: Exception) {
            Log.w(TAG, "WakeLock acquire error", e)
        }

        // Try to get immediate last known location from GPS or Network provider.
        // An old or rough one would count as driven distance, so the first exact position is the start then.
        try {
            val bestInitial = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                .mapNotNull { locationManager?.getLastKnownLocation(it) }
                .filter { isExact(it) && SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos < MAX_START_AGE_NS }
                .maxByOrNull { it.elapsedRealtimeNanos }

            if (bestInitial != null && startLocation == null) {
                lastLocation = bestInitial
                startAt(bestInitial)
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "SecurityException on last known location", e)
        }

        saveActiveDrive()
        startLocationUpdates()
        Log.i(TAG, "🚗 Foreground GPS tracking initiated for $vehicleRego ($deviceName).")
        return true
    }

    private fun isExact(location: Location) = location.hasAccuracy() && location.accuracy <= MAX_ACCURACY_M

    private fun startAt(location: Location) {
        startLocation = location
        val id = driveId
        resolveAddressAsync(location.latitude, location.longitude) { addr ->
            disconnectHandler.post {
                if (isTracking && driveId == id) {
                    startAddress = addr
                    saveActiveDrive()
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates() {
        try {
            val isGpsEnabled = locationManager?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true
            val isNetworkEnabled = locationManager?.isProviderEnabled(LocationManager.NETWORK_PROVIDER) == true

            // CRITICAL FIX: NEVER register both GPS and Network providers concurrently to the distance accumulator!
            // Dual registration caused interleaved fixes between satellite and cell towers (500m apart),
            // making tracked KMs skyrocket far higher than real-time distance.
            // Always prefer pure satellite GPS. Fallback to Network only if GPS hardware is completely off.
            if (isGpsEnabled) {
                locationManager?.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    2000L, // 2 seconds
                    3.0f,  // 3 meters
                    this
                )
                Log.i(TAG, "Using high-precision satellite GPS provider for distance tracking.")
            } else if (isNetworkEnabled) {
                locationManager?.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    3000L,
                    5.0f,
                    this
                )
                Log.w(TAG, "GPS satellite provider disabled on device; using coarse network provider fallback.")
            }
        } catch (e: SecurityException) {
            Log.e(TAG, "Location permission missing in service", e)
        } catch (e: Exception) {
            Log.e(TAG, "Error requesting location updates", e)
        }
    }

    override fun onLocationChanged(location: Location) {
        if (!isTracking) return

        // 1. Accuracy Filter: Discard poor accuracy fixes (>18 meters) to eliminate satellite multi-path drift
        if (!isExact(location)) {
            Log.d(TAG, "Skipping inaccurate GPS fix (accuracy: ${location.accuracy}m)")
            return
        }

        if (startLocation == null) startAt(location)

        if (lastLocation != null) {
            val deltaMeters = lastLocation!!.distanceTo(location)
            val timeDiffSec = (location.time - lastLocation!!.time) / 1000.0

            // 2. Stationary / Crawl Filter:
            // When waiting at traffic lights, idling, or in parking lots, GPS coordinates continuously jitter.
            // Check both hardware GPS speed and calculated implied speed.
            val currentSpeedMps = if (location.hasSpeed()) location.speed else if (timeDiffSec > 0) (deltaMeters / timeDiffSec).toFloat() else 0.0f
            // The first position after an interruption also tells how far the car has come meanwhile, even if it stands still now.
            val isStationary = currentSpeedMps < 0.95f && !isAfterInterruption // < 3.4 km/h
            isAfterInterruption = false

            // 3. Teleportation / Satellite Jump Filter:
            // Discard impossible speeds (> 160 km/h) caused by cell tower hops or satellite re-acquisition
            if (timeDiffSec > 0 && (deltaMeters / timeDiffSec) > 45.0) {
                Log.w(TAG, "Discarded GPS teleportation jump of $deltaMeters m (${(deltaMeters / timeDiffSec) * 3.6} km/h)")
                lastLocation = location
                return
            }

            if (isStationary) {
                // Vehicle stopped — smooth position reference without accumulating fake distance
                lastLocation = location
                return
            }

            // 4. Dynamic Movement Threshold & Jitter Suppression:
            // Movement must exceed the accuracy uncertainty (at least 15m or 85% of accuracy radius)
            // to prevent the zig-zag multi-path accumulation that causes tracked KMs to be higher than odometer.
            val minDisplacement = Math.max(15.0f, location.accuracy * 0.85f)
            if (deltaMeters >= minDisplacement) {
                // Apply subtle road-curvature compensation (0.985) to eliminate high-frequency micro-jitter
                val smoothedDistanceMeters = deltaMeters * 0.985
                totalDistanceKm += (smoothedDistanceMeters / 1000.0)
                lastLocation = location
                // Saved first: the web app takes a lower distance than before for the one of another drive
                saveActiveDrive()
                currentDistanceKm = Math.round(totalDistanceKm * 100.0) / 100.0
                updateTrackingNotification()
            }
        } else {
            lastLocation = location
        }
    }

    /** Ends the drive and logs it. The service can record another one after that. */
    private fun finishDrive() {
        completeDrive(this, driveJson(), System.currentTimeMillis() - startTimestamp)
        isTracking = false
        isTrackingActive = false
        isDisconnectGraceActive = false
        currentConnectedDeviceName = ""
        currentConnectedDeviceMac = ""

        try {
            locationManager?.removeUpdates(this)
        } catch (e: Exception) {
            Log.w(TAG, "Error removing location updates", e)
        }

        // The end address takes a few seconds, so it is added to the logged trip later
        val id = driveId
        lastLocation?.let { end ->
            resolveAddressAsync(end.latitude, end.longitude) { addr ->
                changeCompletedTrips(this) { trip -> if (trip.getString("id") == id) trip.put("endAddress", addr) else trip }
            }
        }

        // Release WakeLock
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (e: Exception) {
            Log.w(TAG, "WakeLock release error", e)
        }

        // Inform MainActivity that trip has ended (after grace period concluded)
        MainActivity.instance?.runOnUiThread {
            MainActivity.instance?.notifyJsBluetoothDisconnected()
        }
    }

    private fun stopForegroundTracking() {
        if (!isTracking) return
        finishDrive()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(latestStartId) // it stays if a car has just connected
    }

    override fun onDestroy() {
        pendingDisconnectRunnable?.let { disconnectHandler.removeCallbacks(it) }
        pendingDisconnectRunnable = null
        isDisconnectGraceActive = false
        super.onDestroy()
    }

    /** The drive as the web app gets it if it ends now, and below that what the service needs to go on with it. */
    private fun driveJson(): JSONObject {
        val now = System.currentTimeMillis()
        val isoFormat = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }

        return JSONObject().apply {
            put("id", driveId)
            put("vehicleReg", vehicleRego)
            put("deviceName", deviceName)
            put("macAddress", deviceMac)
            put("distanceKm", Math.round(totalDistanceKm * 10.0) / 10.0)
            put("startTime", isoFormat.format(Date(startTimestamp)))
            put("endTime", isoFormat.format(Date(now)))
            put("startLat", startLocation?.latitude ?: 0.0)
            put("startLon", startLocation?.longitude ?: 0.0)
            put("startAddress", if (startAddress.isNotEmpty()) startAddress else "Start Location")
            put("endLat", lastLocation?.latitude ?: 0.0)
            put("endLon", lastLocation?.longitude ?: 0.0)
            put("endAddress", "End Location")
            put("tripType", "work")
            put("notes", "Recorded hands-free via car Bluetooth ($deviceName)")

            put("exactKm", totalDistanceKm)
            put("startMs", startTimestamp)
            put("savedMs", now)
            put("lastFixMs", lastLocation?.time ?: 0L)
            put("isCarGone", isDisconnectGraceActive)
            put("bootCount", bootCount(this@EasyLogTrackingService))
        }
    }

    private fun saveActiveDrive() {
        prefsOf(this).edit().putString(KEY_ACTIVE_TRIP, driveJson().toString()).commit()
    }

    private fun savedLocation(drive: JSONObject, latKey: String, lonKey: String): Location? {
        val location = Location("saved").apply {
            latitude = drive.getDouble(latKey)
            longitude = drive.getDouble(lonKey)
            time = drive.getLong("lastFixMs")
        }
        return location.takeUnless { it.latitude == 0.0 && it.longitude == 0.0 }
    }

    /**
     * Resolves exact street address asynchronously using native Android Geocoder (Google Play Services)
     */
    private fun resolveAddressAsync(lat: Double, lon: Double, onResult: (String) -> Unit) {
        if (lat == 0.0 && lon == 0.0) {
            onResult("")
            return
        }

        Thread {
            try {
                val geocoder = Geocoder(this, Locale.getDefault())
                val list: List<Address>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    var resultList: List<Address>? = null
                    val latch = java.util.concurrent.CountDownLatch(1)
                    geocoder.getFromLocation(lat, lon, 1) { addrs ->
                        resultList = addrs
                        latch.countDown()
                    }
                    latch.await(3, java.util.concurrent.TimeUnit.SECONDS)
                    resultList
                } else {
                    @Suppress("DEPRECATION")
                    geocoder.getFromLocation(lat, lon, 1)
                }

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

                    val formatted = when {
                        street.isNotEmpty() && suburb.isNotEmpty() -> "$street, $suburb $state".trim()
                        street.isNotEmpty() -> "$street, $state".trim()
                        !addr.getAddressLine(0).isNullOrEmpty() -> addr.getAddressLine(0)
                        suburb.isNotEmpty() -> "$suburb, $state".trim()
                        else -> String.format(Locale.US, "%.4f°, %.4f°", lat, lon)
                    }
                    onResult(formatted)
                    return@Thread
                }
            } catch (e: Exception) {
                Log.w(TAG, "Geocoder reverse lookup error", e)
            }
            onResult(String.format(Locale.US, "%.4f°, %.4f°", lat, lon))
        }.start()
    }

    private fun buildTrackingNotification(subtitle: String): Notification {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val distFormatted = String.format(Locale.US, "%.1f", totalDistanceKm)

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("🚗 EasyLog Drive Active • ${distFormatted} km")
            .setContentText(subtitle)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    private fun updateTrackingNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val distFormatted = String.format(Locale.US, "%.1f", totalDistanceKm)
        val notification = buildTrackingNotification("Vehicle: $vehicleRego • ${distFormatted} km tracked")
        nm?.notify(NOTIFICATION_ID, notification)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
}
