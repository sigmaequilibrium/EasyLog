package com.easylog.app

import android.Manifest.permission.ACCESS_BACKGROUND_LOCATION
import android.Manifest.permission.ACCESS_COARSE_LOCATION
import android.Manifest.permission.ACCESS_FINE_LOCATION
import android.Manifest.permission.BLUETOOTH_CONNECT
import android.Manifest.permission.BLUETOOTH_SCAN
import android.Manifest.permission.CAMERA
import android.Manifest.permission.POST_NOTIFICATIONS
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.WebChromeClient
import org.json.JSONArray
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.util.ReflectionHelpers
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Duration
import java.util.Base64
import javax.xml.parsers.DocumentBuilderFactory

private const val OPEN_QUEUE = "open-verification-queue"

@RunWith(RobolectricTestRunner::class)
class AppTest {
    private lateinit var phone: Phone
    private val atStart = arrayOf(CAMERA, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, BLUETOOTH_CONNECT, BLUETOOTH_SCAN, POST_NOTIFICATIONS)

    @Before
    fun switchOn() {
        phone = Phone()
    }

    private fun open(intent: Intent = Intent(), savedState: Bundle? = null): ActivityController<MainActivity> =
        Robolectric.buildActivity(MainActivity::class.java, intent).create(savedState)

    private fun finishLoading() = shadowOf(NoLayout.webView).webViewClient.onPageFinished(NoLayout.webView, "")

    private val lastScript: String? get() = shadowOf(NoLayout.webView).lastEvaluatedJavascript

    private fun asksFor(app: ActivityController<MainActivity>) = shadowOf(app.get()).lastRequestedPermission?.requestedPermissions?.toList()

    /** What a tap on the notification about a finished drive opens. */
    private fun tapAfterDrive(): Intent {
        val camry = device("TOYOTA CAMRY", "00:11:22:33:44:55")
        phone.setUpCars(car("TOYOTA CAMRY", "ABC123"))
        phone.connect(camry)
        phone.drive(1.0)
        phone.disconnect(camry)
        phone.wait(Duration.ofSeconds(36))
        val notification = shadowOf(phone.app.getSystemService(NotificationManager::class.java)).allNotifications.single()
        return shadowOf(notification.contentIntent).savedIntent
    }

    @Test
    fun `a device name with quotes and backslashes reaches the web app as it is`() {
        val app = open()
        finishLoading()
        for (name in listOf("Kid's car", "Dad\\", "\"Bob\"", "</script>\nVan")) {
            app.get().notifyJsBluetoothConnected(name, "00:11:22:33:44:55", "ABC123")
            val values = lastScript!!.substringAfter(".onBluetoothConnected(").substringBefore(");")
            assertEquals(listOf(name, "ABC123", "00:11:22:33:44:55"), JSONArray("[$values]").let { a -> List(a.length()) { a.getString(it) } })
        }
    }

    @Test
    fun `in passenger mode, the web app still hears that the car is back`() {
        phone.setUpCars(car("TOYOTA CAMRY", "ABC123"), passengerMode = true)
        open()
        finishLoading()
        phone.connect(device("TOYOTA CAMRY", "00:11:22:33:44:55"))
        assertFalse(EasyLogTrackingService.isTrackingActive)
        assertTrue(lastScript!!.contains(".onBluetoothConnected(\"TOYOTA CAMRY\", \"ABC123\", \"00:11:22:33:44:55\")"))
    }

    @Test
    fun `a tap on a finished drive opens the trips to verify`() {
        val tap = tapAfterDrive()
        val app = open(tap)
        assertNull("the web app has not loaded yet", lastScript)
        finishLoading()
        assertTrue(lastScript!!.contains(OPEN_QUEUE))

        app.get().notifyJsBluetoothDisconnected()
        app.newIntent(tap)
        assertTrue("the app is open already", lastScript!!.contains(OPEN_QUEUE))
        assertTrue("without this, Android would start it anew", tap.flags and Intent.FLAG_ACTIVITY_SINGLE_TOP != 0)
    }

    @Test
    fun `opening the app again later does not repeat the last tap`() {
        val tap = tapAfterDrive()
        open(tap, savedState = Bundle())
        finishLoading()
        assertFalse(lastScript!!.contains(OPEN_QUEUE))
        open(tap.addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        finishLoading()
        assertFalse(lastScript!!.contains(OPEN_QUEUE))
    }

    @Test
    fun `the app asks for the location all the time, as soon as it may use the location`() {
        shadowOf(phone.app).denyPermissions(ACCESS_FINE_LOCATION, ACCESS_BACKGROUND_LOCATION)
        val app = open().start().resume()
        assertEquals(atStart.toList(), asksFor(app))

        shadowOf(phone.app).grantPermissions(*atStart)
        val question = shadowOf(app.get()).lastRequestedPermission
        app.get().onRequestPermissionsResult(question.requestCode, question.requestedPermissions, IntArray(atStart.size) { PackageManager.PERMISSION_GRANTED })
        assertEquals(listOf(ACCESS_BACKGROUND_LOCATION), asksFor(app))
    }

    @Test
    fun `a later start asks for the location all the time once a car is set up`() {
        shadowOf(phone.app).grantPermissions(*atStart)
        shadowOf(phone.app).denyPermissions(ACCESS_BACKGROUND_LOCATION)
        assertNull(asksFor(open()))
        phone.setUpCars(car("TOYOTA CAMRY", "ABC123"))
        assertEquals(listOf(ACCESS_BACKGROUND_LOCATION), asksFor(open()))
    }

    private fun piece(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    /** The files that Android has put in the Downloads folder, with their contents. */
    private fun newDownloads(): List<ByteArrayOutputStream> = (1..2).map { number ->
        ByteArrayOutputStream().also {
            shadowOf(phone.app.contentResolver).registerOutputStream(Uri.parse("${MediaStore.Downloads.EXTERNAL_CONTENT_URI}/$number"), it)
        }
    }

    private fun savedNames() = shadowOf(phone.app.contentResolver).insertStatements
        .map { it.contentValues.getAsString(MediaStore.MediaColumns.DISPLAY_NAME) }

    @Test
    fun `a file goes to the downloads as it is, when all its pieces are there`() {
        val bytes = ByteArray(256) { it.toByte() }
        val (first, second) = newDownloads()
        assertTrue(phone.web.saveFile("1", "EasyLog 2026.csv", piece(bytes), false))
        assertTrue(phone.web.saveFile("2", "Backup.json", piece("{}".toByteArray()), true))
        assertTrue(phone.web.saveFile("1", "EasyLog 2026.csv", piece(bytes), true))
        assertEquals(listOf("Backup.json", "EasyLog 2026.csv"), savedNames())
        assertEquals("{}", first.toString())
        assertArrayEquals(bytes + bytes, second.toByteArray())
        assertEquals("nothing stays behind", emptyList<String>(), phone.app.cacheDir.list()!!.toList())
    }

    @Test
    fun `a file that cannot be saved is reported, and no part of it appears`() {
        assertTrue(phone.web.saveFile("1", "EasyLog.csv", piece("Date".toByteArray()), false))
        assertFalse(phone.web.saveFile("1", "EasyLog.csv", "not base64: %", true))
        assertEquals(emptyList<String>(), savedNames())
        assertEquals(emptyList<String>(), phone.app.cacheDir.list()!!.toList())
    }

    @Test
    fun `up to Android 9, a file does not replace one with the same name`() {
        ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", Build.VERSION_CODES.P)
        try {
            assertTrue(phone.web.saveFile("1", "EasyLog.csv", piece("old".toByteArray()), true))
            assertTrue(phone.web.saveFile("2", "EasyLog.csv", piece("new".toByteArray()), true))
        } finally {
            ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
        }
        val files = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).listFiles()!!
        assertEquals(mapOf("EasyLog.csv" to "old", "EasyLog (1).csv" to "new"), files.associate { it.name to it.readText() })
    }

    @Test
    fun `the driver can choose a backup file, which the web app asks for by its ending`() {
        val app = open()
        val question = object : WebChromeClient.FileChooserParams() {
            override fun getMode() = MODE_OPEN
            override fun getAcceptTypes() = arrayOf(".json")
            override fun isCaptureEnabled() = false
            override fun getTitle() = null
            override fun getFilenameHint() = null
            override fun createIntent() = Intent(Intent.ACTION_GET_CONTENT).setType(acceptTypes.first())
        }
        shadowOf(NoLayout.webView).webChromeClient!!.onShowFileChooser(NoLayout.webView, {}, question)
        assertEquals("*/*", shadowOf(app.get()).nextStartedActivityForResult.intent.type)
    }

    @Test
    fun `the manifest names the classes in full, so that the name of the project does not matter`() {
        val manifest = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("../../android_native/AndroidManifest.xml"))
        assertFalse(manifest.documentElement.hasAttribute("package"))
        for (kind in listOf("activity", "receiver", "service")) {
            val name = manifest.getElementsByTagName(kind).item(0).attributes.getNamedItem("android:name").nodeValue
            Class.forName(name)
        }
    }
}
