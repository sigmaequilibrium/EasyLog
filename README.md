# EasyLog

EasyLog is a mileage logbook for your car that runs in the browser. It records trips by GPS or from photos of the odometer. Your car's Bluetooth can start and end a trip. The logbook stays on your device, and you can export it as a CSV file.

## Run it

You need [Bun](https://bun.sh) 1.4 and Node.js 20.12 or newer.

```bash
bun install
cp .env.example .env    # then add your Gemini API key to .env
bun run dev
```

Then open http://localhost:3000.

The key is for reading odometer photos and for work or personal suggestions. Without a key you type the odometer reading yourself. Suggestions then come from simple rules in the app.

Browsers only allow GPS and the camera on `localhost` or over HTTPS. To use EasyLog on your phone, host it with HTTPS.

## Host it

```bash
bun run build
npm start
```

The build puts the app in `dist/` and the server in `dist-server/`. Run `npm start` in this folder, because the server looks for `dist/` and `.env` there. The built server only needs the production packages: `bun install --production`.

Settings, in `.env` or as environment variables:

- `GEMINI_API_KEY`: your key for the Gemini API.
- `PORT`: the port of the server, normally 3000. On Cloud Run it is always 3000.

The server has no login. Anyone who can open it can use your Gemini key for photos and suggestions.

## Test it

```bash
bun run lint            # checks the types
bun run test            # tests functions and the server
bunx playwright install chromium    # once, the browser for the next command
bun run test:browser    # builds the app and uses it like a driver
gradle -p tests/android test    # tests the Kotlin files of the Android app
```

The tests never contact an outside service. They use the ports 3310 to 3312. Set `TEST_PORT` to another first port if one of them is taken.

The last command needs JDK 21 and Gradle 8.14, but no phone and no Android SDK. The first time, it downloads the code of Android 14.

GitHub runs all of this for every pull request and every push to `main`: [ci.yml](.github/workflows/ci.yml).

## Where things are

| Folder or file | What it holds |
|---|---|
| `App.tsx`, `components/` | The app's screens |
| `services/` | The logbook, GPS, Bluetooth, addresses, calibration, backups and suggestions |
| `services/logbook.ts` | The only code that changes the stored trips and snapshots |
| `services/driveDistance.ts` | Counts the kilometres of a GPS trip. The Android app counts by the same rule in `android_native/DriveDistance.kt` |
| `services/dataSharing.ts` | The list of what leaves the device |
| `public/notification-click.js` | The part of the service worker that opens the app when you tap an alert |
| `server.ts` | The web server, with address lookup and the Gemini requests |
| `tests/unit/`, `tests/browser/`, `tests/android/` | The tests |
| `tests/support/drives.txt` | Drives that the web app and the Android app have to count the same |
| `android_native/` | Kotlin sources for an Android app around EasyLog |

How to build the Android app: [android_native/README.md](android_native/README.md).

The version number is in `package.json`, and the app shows the same number at the bottom of the page. Tap it to see what leaves the device, when and to whom.

The build tool for offline use, `vite-plugin-pwa`, still asks for an old `glob` package with known weaknesses. So `package.json` overrides it with version 14. Remove the override once the tool asks for that version itself.
