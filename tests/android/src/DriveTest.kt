package com.easylog.app

import android.Manifest.permission.ACCESS_BACKGROUND_LOCATION
import android.bluetooth.BluetoothDevice
import android.location.LocationManager
import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.Duration

private val parked = Duration.ofSeconds(36) // the service waits 35 seconds for the car

@RunWith(RobolectricTestRunner::class)
class DriveTest {
    private lateinit var phone: Phone
    private lateinit var camry: BluetoothDevice
    private lateinit var mazda: BluetoothDevice
    private lateinit var headphones: BluetoothDevice
    private val cars = arrayOf(car("TOYOTA CAMRY", "ABC123"), car("MAZDA CX-5", "XYZ789"))
    private val isRecording get() = EasyLogTrackingService.isTrackingActive

    @Before
    fun switchOn() {
        phone = Phone()
        camry = device("TOYOTA CAMRY", "00:11:22:33:44:55")
        mazda = device("MAZDA CX-5", "00:11:22:33:44:66")
        headphones = device("WH-1000XM5", "00:11:22:33:44:77")
    }

    @Test
    fun `a drive is logged 35 seconds after the car is switched off`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(5.0)
        phone.disconnect(camry)
        phone.wait(Duration.ofSeconds(34))
        assertEquals(emptyList<String>(), phone.trips())
        phone.wait(Duration.ofSeconds(2))
        assertEquals(listOf("ABC123: 4.9"), phone.trips())
        assertEquals(listOf("🚗 Trip Finished: 4.9 km Logged"), phone.notifications())
    }

    @Test
    fun `starting the engine cuts Bluetooth for a moment, and the drive goes on`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(1.0)
        phone.disconnect(camry)
        phone.wait(Duration.ofSeconds(20))
        phone.connect(camry)
        phone.drive(1.0)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 1.9"), phone.trips())
    }

    @Test
    fun `an engine start without a drive is not logged`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.wait(Duration.ofSeconds(10))
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(emptyList<String>(), phone.trips())
    }

    @Test
    fun `passenger mode starts no drive, and one that is running ends with the car`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(1.0)
        phone.setUpCars(*cars, passengerMode = true)
        phone.disconnect(camry)
        phone.wait(Duration.ofSeconds(20))
        phone.connect(camry)
        phone.drive(1.0)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 1.9"), phone.trips())

        phone.connect(camry)
        assertFalse(isRecording)
    }

    @Test
    fun `a drive goes on when Android has stopped the app and starts it again`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(12.0)
        val before = EasyLogTrackingService.currentDistanceKm
        phone.killApp()
        assertEquals(emptyList<String>(), phone.trips())

        phone.restartService()
        assertEquals(before, EasyLogTrackingService.currentDistanceKm, 0.0)
        phone.drive(3.0)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 14.7"), phone.trips())
    }

    @Test
    fun `the way that the car drives until Android starts the app again counts`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(5.0)
        phone.killApp()
        phone.drive(2.0)
        phone.restartService()
        phone.stand()
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 6.8"), phone.trips())
    }

    @Test
    fun `what was recorded until Android stopped the app is logged when the car is switched off`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(12.0)
        phone.killApp()
        phone.disconnect(camry)
        assertEquals(listOf("ABC123: 11.8"), phone.trips())
        assertEquals("nothing is logged twice", listOf("ABC123: 11.8"), phone.trips())
    }

    @Test
    fun `what was recorded until the phone was restarted is logged, too`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(5.0)
        phone.killApp()
        Settings.Global.putInt(phone.app.contentResolver, Settings.Global.BOOT_COUNT, 2)
        assertEquals(listOf("ABC123: 4.9"), phone.trips())
    }

    @Test
    fun `an interrupted drive that nothing goes on with is logged after half an hour`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(5.0)
        phone.killApp()
        phone.wait(Duration.ofMinutes(29))
        assertEquals(emptyList<String>(), phone.trips())
        phone.wait(Duration.ofMinutes(2))
        assertEquals(listOf("ABC123: 4.9"), phone.trips())
    }

    @Test
    fun `a drive is over when Android stops the app after the car was switched off`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(5.0)
        phone.disconnect(camry)
        phone.killApp()
        phone.restartService()
        assertFalse(isRecording)
        assertEquals(listOf("ABC123: 4.9"), phone.trips())
    }

    @Test
    fun `every car has its own drives`() {
        phone.setUpCars(*cars)
        phone.connect(mazda)
        phone.drive(3.0)
        phone.disconnect(mazda)
        phone.wait(parked)
        phone.connect(camry)
        phone.drive(2.0)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("XYZ789: 2.9", "ABC123: 1.9"), phone.trips())
    }

    @Test
    fun `the driver changes to another car within the 35 seconds`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(3.0)
        phone.disconnect(camry)
        phone.wait(Duration.ofSeconds(20))
        phone.connect(mazda)
        phone.drive(2.0)
        phone.disconnect(mazda)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 2.9", "XYZ789: 2.0"), phone.trips())
    }

    @Test
    fun `a car is found by its address, by its name, and by the name that it has on the phone`() {
        val renamed = device("TOYOTA CAMRY", "00:11:22:33:44:55", alias = "Family car")
        for (setUp in listOf(car("Family car", "ABC123"), car("toyota camry", "ABC123"), car("Any name", "ABC123", "00:11:22:33:44:55"))) {
            phone.setUpCars(setUp)
            phone.connect(renamed)
            assertTrue("$setUp", isRecording)
            phone.disconnect(renamed)
            phone.wait(parked)
        }
    }

    @Test
    fun `a web app that only sends one car still records it`() {
        phone.setUpCars(*cars)
        phone.web.syncPreferences("TOYOTA CAMRY", "ABC123", false)
        phone.connect(mazda)
        assertFalse(isRecording)
        phone.connect(camry)
        assertTrue(isRecording)
    }

    @Test
    fun `a device that belongs to no car starts and ends nothing`() {
        phone.web.syncPreferences("", "", false)
        phone.connect(headphones)
        assertFalse("no car is set up", isRecording)

        phone.setUpCars(*cars)
        phone.connect(headphones)
        assertFalse(isRecording)
        phone.connect(camry)
        phone.drive(2.0)
        phone.disconnect(headphones)
        phone.wait(parked)
        assertTrue(isRecording)
    }

    @Test
    fun `an old or rough position is not the start of a drive`() {
        phone.setLastKnownPosition(LocationManager.NETWORK_PROVIDER, phone.position(accuracy = 1800f, metresOff = 1600.0))
        phone.setLastKnownPosition(LocationManager.GPS_PROVIDER, phone.position(metresOff = 1600.0, age = Duration.ofMinutes(10)))
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(1.0)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 0.9"), phone.trips())
    }

    @Test
    fun `a phone that never knows its place exactly records the drive, too`() {
        phone.setUpCars(*cars)
        phone.connect(camry)
        phone.drive(5.0, accuracy = 25f)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 4.9"), phone.trips())
    }

    @Test
    fun `without the location all the time, a closed app records nothing and says why`() {
        shadowOf(phone.app).denyPermissions(ACCESS_BACKGROUND_LOCATION)
        phone.setUpCars(*cars)
        phone.connect(camry)
        assertFalse(isRecording)
        assertEquals(listOf("EasyLog cannot record while it is closed"), phone.notifications())

        // On the screen, the app may use the location
        val screen = Robolectric.buildActivity(MainActivity::class.java).create().start()
        phone.connect(camry)
        assertTrue(isRecording)

        // The recording goes on behind other apps, also when Bluetooth is gone for a moment
        screen.stop()
        phone.drive(1.0)
        phone.disconnect(camry)
        phone.wait(Duration.ofSeconds(20))
        phone.connect(camry)
        phone.drive(1.0)
        assertTrue(isRecording)
    }

    @Test
    fun `the app does not crash when Android refuses the recording`() {
        phone.setUpCars(*cars)
        phone.refusal = SecurityException("Starting FGS with type location requires permissions")
        phone.connect(camry)
        assertFalse(isRecording)

        phone.refusal = null
        phone.connect(camry)
        phone.drive(2.0)
        phone.disconnect(camry)
        phone.wait(parked)
        assertEquals(listOf("ABC123: 1.9"), phone.trips())
    }

    @Test
    fun `a drive that ends while the web app saves the others stays`() {
        phone.setUpCars(*cars)
        fun drive() {
            phone.connect(camry)
            phone.drive(2.0)
            phone.disconnect(camry)
            phone.wait(parked)
        }
        drive()
        phone.web.getCompletedNativeTrips()
        drive()
        phone.web.clearCompletedNativeTrips()
        assertEquals(listOf("ABC123: 1.9"), phone.trips())
        phone.web.clearCompletedNativeTrips()
        assertEquals(emptyList<String>(), phone.trips())
    }
}
