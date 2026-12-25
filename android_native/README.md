# EasyLog Native Android App (Google Play Store)

This directory contains the Android native source files to package **EasyLog** for the **Google Play Store** with **native, hands-free Bluetooth car detection — completely separate from Tasker or any third-party automation tools**.

The app opens the EasyLog web app from your own server. So host EasyLog first: [Host it](../README.md#host-it).

---

## How It Works in Native Android (Play Store)

Unlike web browsers that cannot run background listeners when the phone is asleep in a pocket, a native Android app can notice Bluetooth connections and record the location in the background, if the driver allows it:

1. **System Broadcast Receiver (`CarBluetoothReceiver.kt`):**
   - Registers for Android OS system broadcasts:
     - `android.bluetooth.BluetoothDevice.ACTION_ACL_CONNECTED`
     - `android.bluetooth.BluetoothDevice.ACTION_ACL_DISCONNECTED`
   - Android OS automatically wakes this receiver when your phone connects to your car's audio/hands-free Bluetooth.
   - Only the devices that you have allocated to a car in EasyLog start a drive. Headphones and other devices are ignored.
   - **No Tasker and no Samsung Routines required.** You allow the location once and allocate each car's device once.

2. **Foreground GPS Service (`EasyLogTrackingService.kt`):**
   - When your car connects, Android starts a lightweight Foreground Service.
   - Shows a notification: *"🚗 EasyLog Drive Active • 12.3 km"*
   - Saves the running drive on the way. If Android stops the app, the service goes on with the drive when it runs again. Otherwise the drive is logged as far as it was recorded.

3. **Two-Way JavaScript Bridge (`MainActivity.kt`):**
   - Communicates directly with the EasyLog UI via `window.EasyLogNative.onBluetoothConnected(deviceName, vehicleReg, macAddress)` and `window.EasyLogNative.onBluetoothDisconnected()`.
   - Can also dispatch standard DOM events:
     `window.dispatchEvent(new CustomEvent('android_bluetooth_connected', { detail: { device: 'My Car' } }))`
   - The web app calls the functions of `window.AndroidBridge`. It sends the cars with their devices, reads the running and the finished drives, looks up addresses, and saves exports in the Downloads folder.
   - Each side copes without a function that the other one does not have yet. So an older app works with a newer web app, and the other way round.

---

## File Overview

| File | Purpose |
|---|---|
| `AndroidManifest.xml` | Play Store permissions (`BLUETOOTH_CONNECT`, `FOREGROUND_SERVICE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`) and component registrations. |
| `CarBluetoothReceiver.kt` | Android BroadcastReceiver listening for Bluetooth connection/disconnection. |
| `EasyLogTrackingService.kt` | Persistent background GPS tracking service with ongoing driving notification. |
| `DriveDistance.kt` | Counts the kilometres of a drive from the positions, by the same rule as the web app. |
| `MainActivity.kt` | Android Activity with hardware-accelerated WebView, Geolocation prompt handler, and JavaScriptInterface bridge. |

---

## The Server Address

`SERVER_URL` at the top of `MainActivity.kt` is the address that the app opens. It is `https://easylog.app/` until you enter the address of your own server.

The address has to start with `https://`, and the phone has to trust the certificate of the server. With a self-signed certificate the app shows an empty page.

---

## Packaging Options for Google Play Store

### Option A: Android Studio Native WebView (Zero Dependencies)
1. Open Android Studio → **New Project** → **Empty Views Activity**. Choose:
   - Name: `EasyLog`. The manifest needs the theme `Theme.EasyLog`, which gets its name from this.
   - Package name: `com.easylog.app`
   - Language: Kotlin
   - Minimum SDK: API 24 or higher
2. Copy `MainActivity.kt`, `CarBluetoothReceiver.kt`, `EasyLogTrackingService.kt` and `DriveDistance.kt` into `app/src/main/java/com/easylog/app/`. Replace the `MainActivity.kt` that is there.
3. Copy `AndroidManifest.xml` into `app/src/main/`. Replace the one that is there.
4. Enter the address of your server in `MainActivity.kt`: see [The Server Address](#the-server-address).
5. Start the app on your phone and follow [First Start](#first-start). Make a test drive before you publish.
6. Build Signed App Bundle (.aab) and upload to Google Play Console.

Google Play needs an application ID that no other app uses. If `com.easylog.app` is taken, change only `applicationId` in `app/build.gradle.kts`. Google Play also asks why the app records the location in the background, and checks your answer before it publishes the app.

### Option B: Capacitor / Ionic Wrapper
If wrapping via `@capacitor/android`:
- Add a custom Capacitor plugin or BroadcastReceiver in `android/app/src/main/java/.../` using the code in `CarBluetoothReceiver.kt`.
- Dispatch native events to `window.dispatchEvent(new CustomEvent('android_bluetooth_connected', { detail: { device: name, macAddress: address } }))`. EasyLog ignores a device that belongs to no car. An event without a device starts a trip for your primary car.
- When the car is gone, dispatch `new CustomEvent('android_bluetooth_disconnected')`.

---

## First Start

1. The app asks for the camera, the location, Bluetooth and notifications. Allow them.
2. Then it asks for the location all the time. Choose **Allow all the time**, with the precise location. From Android 11 on, a drive that starts while the app is closed cannot be recorded without it. A notification tells you if it is missing.
3. Allocate the Bluetooth device of each car in EasyLog.

---

## Tests

The tests in `tests/android/` run these files on your computer, without a phone. You need JDK 21 and Gradle 8.14. In the main folder of EasyLog:

```bash
gradle -p tests/android test
```

The tests cannot show how a real phone behaves. Only a test drive can.
