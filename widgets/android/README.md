# Boon Baby Sales (Android widget app)

A small native app (`in.boonbaby.widget`) with one setup screen and a home-screen widget showing today's sales
per shop, the website and the total. Same design and API as the iPhone widget (`../scriptable/boonbaby-sales.js`).

- Reads `GET https://ops.boonbaby.in/api/widget/today-sales` with `Authorization: Bearer bbw_...` (never `?key=`).
- Key stored with `EncryptedSharedPreferences` (Android keystore). Never logged. App backup is off.
- Refresh: WorkManager every 15 minutes (network required), plus on widget add, the refresh icon, and Save.
- Offline: the last good figures, greyed, with "offline · updated HH:mm". A 401 deletes the saved figures.
- Large size (about 4x4) adds sales/returns per shop and today against yesterday.
- HTTPS only (cleartext disabled), permissions INTERNET and ACCESS_NETWORK_STATE only, no analytics.
- Deep link `boonbaby-widget://setup?key=bbw_...` (the "Open in Android app" button in ops) fills in the key.

Users install it from ops: Settings & security > Widget keys > "Download the Android app". The APK is served from
`apps/ops/public/downloads/boonbaby-sales-widget.apk`.

## Toolchain (Windows, portable)

Everything lives in `C:\my_pc\android-toolchain` (outside the repo); nothing is installed system-wide:

- `jdk-17.0.21.1+2` (Temurin JDK 17)
- `sdk` (command-line tools, platform-tools, `platforms;android-34`, `build-tools;34.0.0`)
- `gradle-home` (Gradle's download cache; optional)

## Build

From Git Bash:

```bash
export JAVA_HOME="/c/my_pc/android-toolchain/jdk-17.0.21.1+2"
export ANDROID_HOME='C:\my_pc\android-toolchain\sdk'
export GRADLE_USER_HOME='C:\my_pc\android-toolchain\gradle-home'
cd widgets/android
./gradlew testReleaseUnitTest assembleRelease
cp app/build/outputs/apk/release/app-release.apk ../../apps/ops/public/downloads/boonbaby-sales-widget.apk
```

PowerShell: set the same three variables with `$env:NAME = "..."`, then run `.\gradlew.bat`.

Check the result:

```bash
B=/c/my_pc/android-toolchain/sdk/build-tools/34.0.0
$B/apksigner.bat verify --print-certs app/build/outputs/apk/release/app-release.apk
$B/aapt.exe dump badging app/build/outputs/apk/release/app-release.apk | head -3
```

Then deploy ops as usual so the new APK is served.

## New version

1. In `app/build.gradle.kts`, add 1 to `versionCode` and set `versionName` (e.g. `"1.1"`). Android refuses
   to install an APK over the old one unless `versionCode` is higher.
2. Build, copy the APK into `apps/ops/public/downloads/` and deploy ops.
3. On the phone: download from ops again and install over the existing app. The key and settings are kept.

## Signing key (back it up)

- Keystore: `C:\my_pc\android-toolchain\boonbaby-widget-release.jks` (alias `boonbaby-widget`).
- Password: `C:\my_pc\android-toolchain\keystore-password.txt` (store and key use the same password).
- `widgets/android/keystore.properties` (gitignored) points the build at them:

  ```properties
  storeFile=C:/my_pc/android-toolchain/boonbaby-widget-release.jks
  storePassword=...
  keyAlias=boonbaby-widget
  keyPassword=...
  ```

**Back up the keystore and its password** (e.g. in the password manager, plus an offline copy). Every update
must be signed with the same key. If it is lost, updates cannot be installed over the old app: every phone has
to uninstall the app and set it up again with a new build. Never commit the `.jks`, the password or
`keystore.properties`; `.gitignore` excludes them. Without `keystore.properties` the release build is unsigned.

## Not covered by tests

`./gradlew testReleaseUnitTest` covers the rupee formatting (Indian grouping), IST times and dates, the
yesterday percentage and the key format check. The widget, setup screen and refresh have not been run in
an emulator; check them on a phone after each change.
