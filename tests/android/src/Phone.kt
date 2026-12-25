package com.easylog.app

import android.Manifest.permission.ACCESS_BACKGROUND_LOCATION
import android.Manifest.permission.ACCESS_FINE_LOCATION
import android.app.Application
import android.app.KeyguardManager
import android.app.NotificationManager
import android.bluetooth.BluetoothDevice
import android.content.Intent
import android.location.Location
import android.location.LocationManager
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ServiceController
import org.robolectric.shadows.ShadowBluetoothDevice
import java.time.Duration

/** A locked phone in a pocket. It hands Bluetooth events and positions to the app as Android does. */
class Phone {
    val app: Application = RuntimeEnvironment.getApplication()
    val web = MainActivity.AndroidWebInterface(app)
    /** What Android answers when the service wants to record, if it refuses. */
    var refusal: RuntimeException? = null
    private val gps = app.getSystemService(LocationManager::class.java)
    private var service: ServiceController<EasyLogTrackingService>? = null
    private var latitude = -33.8688

    init {
        forgetApp()
        shadowOf(app).grantPermissions(ACCESS_FINE_LOCATION, ACCESS_BACKGROUND_LOCATION)
        shadowOf(gps).setProviderEnabled(LocationManager.GPS_PROVIDER, true)
        shadowOf(app.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(true)
    }

    /** What the web app sends when it opens and after every change. */
    fun setUpCars(vararg cars: JSONObject, passengerMode: Boolean = false) {
        web.syncPreferences(cars[0].getString("name"), cars[0].getString("vehicleReg"), passengerMode)
        web.syncCars(JSONArray(cars.toList()).toString())
    }

    fun connect(device: BluetoothDevice) = receive(BluetoothDevice.ACTION_ACL_CONNECTED, device)

    fun disconnect(device: BluetoothDevice) = receive(BluetoothDevice.ACTION_ACL_DISCONNECTED, device)

    private fun receive(action: String, device: BluetoothDevice) {
        CarBluetoothReceiver().onReceive(app, Intent(action).putExtra(BluetoothDevice.EXTRA_DEVICE, device))
        generateSequence { shadowOf(app).nextStartedService }.forEach { intent -> startService(intent) }
    }

    private fun startService(intent: Intent?) {
        val running = service ?: Robolectric.buildService(EasyLogTrackingService::class.java).create().also { service = it }
        refusal?.let { shadowOf(running.get()).setThrowInStartForeground(it) }
        running.get().onStartCommand(intent, 0, 1)
        if (shadowOf(running.get()).isStoppedBySelf) service = null
    }

    /** Android stops the app to get memory. Only what is saved stays. */
    fun killApp() {
        val killed = service!!.get()
        gps.removeUpdates(killed)
        killed.onDestroy() // only stops the timer here, a killed app is not told
        service = null
        forgetApp()
    }

    /** Android starts the service again, without an intent. */
    fun restartService() = startService(null)

    private fun forgetApp() {
        EasyLogTrackingService.currentDistanceKm = 0.0
        EasyLogTrackingService.isTrackingActive = false
        EasyLogTrackingService.isDisconnectGraceActive = false
        EasyLogTrackingService.currentConnectedDeviceName = ""
        EasyLogTrackingService.currentConnectedDeviceMac = ""
        MainActivity.instance = null
    }

    fun wait(time: Duration) {
        shadowOf(Looper.getMainLooper()).idleFor(time)
        if (service?.let { shadowOf(it.get()).isStoppedBySelf } == true) service = null
    }

    /** Drives north at 50 km/h, with a position every two seconds. The service counts 98.5 % of it, from the first position on. */
    fun drive(km: Double, accuracy: Float = 5f) = repeat((km * 1000 / 28).toInt()) {
        wait(Duration.ofSeconds(2))
        latitude += 28 / 110_922.0
        report(position(accuracy))
    }

    /** Waits at a traffic light. */
    fun stand() = report(position(speed = 0f))

    private fun report(position: Location) {
        shadowOf(gps).simulateLocation(position)
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** Where the car is. `metresOff` and `age` make it a position that is wrong or old. */
    fun position(accuracy: Float = 5f, metresOff: Double = 0.0, age: Duration = Duration.ZERO, speed: Float = 14f) = Location(LocationManager.GPS_PROVIDER).apply {
        latitude = this@Phone.latitude - metresOff / 110_922.0
        longitude = 151.2093
        this.accuracy = accuracy
        this.speed = speed
        time = 1_790_000_000_000 + SystemClock.elapsedRealtime() - age.toMillis()
        elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos() - age.toNanos()
    }

    fun setLastKnownPosition(provider: String, position: Location) = shadowOf(gps).setLastKnownLocation(provider, position)

    /** The trips that the web app would take over now, as "registration: kilometres". */
    fun trips(): List<String> {
        val trips = JSONArray(web.getCompletedNativeTrips())
        return (0 until trips.length()).map { trips.getJSONObject(it) }.map { "${it.getString("vehicleReg")}: ${it.getDouble("distanceKm")}" }
    }

    /** The titles of the notifications that are on the screen. */
    fun notifications(): List<String> = shadowOf(app.getSystemService(NotificationManager::class.java)).allNotifications
        .map { it.extras.getCharSequence("android.title").toString() }
}

fun device(name: String, address: String, alias: String? = null): BluetoothDevice =
    ShadowBluetoothDevice.newInstance(address).also {
        shadowOf(it).setName(name)
        if (alias != null) shadowOf(it).setAlias(alias)
    }

/** A car as the web app sends it. */
fun car(name: String, vehicleReg: String, address: String = ""): JSONObject =
    JSONObject().put("name", name).put("macAddress", address).put("vehicleReg", vehicleReg)
