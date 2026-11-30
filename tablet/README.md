# SeniorNett Kiosk

The tablet's launcher. A WebView onto `https://seniornett/` with a rail of the
other apps that tablet is allowed to open, and the device policy that keeps it
that way.

It replaces Fully Kiosk Browser, which was a third-party app configured by hand
through its own settings with nothing captured in git.

## Why it is not part of `mobile/`

`mobile/` is the chat app carers install on their own phones: minSdk 26,
debug-signed, updated whenever. This is an appliance — minSdk 30 for the device
policy calls, and release-signed with a key that can **never** change, because
a device owner's identity is its package plus its signing certificate. Sharing
one project would couple two release channels with opposite risk profiles.

## Two things that must not change

**The signing key.** A debug-signed APK cannot be replaced in place by a
release-signed one, and uninstalling a device owner means a factory reset. The
first APK that ever reaches a tablet has to be signed with the real key.

**`domStorageEnabled`.** The chat's private key lives in the WebView's
localStorage. Turning that off, or clearing storage on a schedule, destroys the
tablet's chat identity — and no backup can recover messages encrypted to it.

## Development

Debug builds are marked `testOnly`, which is the only thing that lets
`adb shell dpm remove-active-admin` take ownership back off a test device.
Release builds must never carry that flag.

```sh
./gradlew assembleDebug
adb install -t -r app/build/outputs/apk/debug/app-debug.apk
adb shell dpm set-device-owner ch.seniornett.kiosk/.KioskDeviceAdminReceiver
```

Device owner can only be set on a device with no accounts configured — in
practice, straight after a factory reset. There is no way around that.

Once the policy applies, `adb install` stops working: `DISALLOW_INSTALL_APPS`
is the point. On a test device, remove the admin first.
