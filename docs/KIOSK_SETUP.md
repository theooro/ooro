# OORO kiosk setup

The APK supports two deployment modes:

- Standard mode: immersive fullscreen and `FLAG_KEEP_SCREEN_ON`; the operator can still leave the app through normal OEM controls.
- Managed mode: provision the APK as Device Owner, allow it in Lock Task, and optionally select it as the HOME app. OORO does not force launcher replacement.

## Development provisioning

Use a factory-reset test device or emulator, install the debug APK, and confirm the receiver declared by this project:

```bash
adb install app/build/outputs/apk/debug/app-debug.apk
adb shell dpm set-device-owner com.ooro.screenplayer/.kiosk.OoroDeviceAdminReceiver
```

Device Owner provisioning is OEM- and Android-version-dependent and normally requires a clean device. If the command is rejected, use the device Settings flow or reset the test device before retrying.

## Home experience

The manifest declares `MAIN`, `HOME`, and `DEFAULT` categories so managed hardware can choose OORO as the preferred launcher. Set it through Settings → Apps → Default apps → Home app where the OEM exposes that control. No automatic launcher takeover is performed.

## Production guidance

Use a managed-device/MDM or OEM provisioning flow, keep release builds on HTTPS, disable demo pairing, and distribute signed APKs through the device-management channel. Do not commit signing keys or use the debug keystore for installed fleet devices.

## Separate TECNO KN3 provisioning-board record and T95 clarification

This historical hardware record is for the separate TECNO KN3 provisioning board, not the Allwinner Android 10 Screen Player staging target. The Screen Player target is documented in `docs/device/SCREEN_PLAYER_P0_ACCEPTANCE.md`; its operator-confirmed physical label identifies it as the assigned Allwinner staging test board. Keep model-specific provisioning conclusions scoped to the board on which they were observed.

The separate TECNO board inspected for provisioning reports:

```text
manufacturer: TECNO
model:        TECNO KN3
device:       TECNO-KN3
Android:      API 35 / Android 15
ABI:          arm64-v8a
fingerprint:  TECNO/KN3-IN/TECNO-KN3:15/AP3A.240905.015.A2/175012:user/release-keys
```

`T95` is not reported as an Android package, product model, or device codename by this TECNO board. Treat it as an external board/product label until a vendor invoice, enclosure label, or firmware screen identifies it. Do not select an APK or provisioning method based on the T95 label alone. These Android properties do not describe the separately assigned Allwinner Android 10 Screen Player staging target.

The TECNO board currently has no Device Owner and no enabled device admin. It must not be provisioned, installed, reset, or otherwise changed as part of a production acceptance run. Use a dedicated spare board or emulator for TECNO-specific provisioning tests.

## Android Enterprise enrollment path

The least-manual supported path is Android Enterprise fully-managed provisioning through an EMM using a QR code on the first-run/setup screen. Zero-touch is suitable only if the board was purchased through a participating reseller and assigned to the organisation; that is not confirmed for this TECNO board. If the OEM/EMM does not expose QR or zero-touch enrollment, use the OEM-supported managed provisioning flow on a clean spare board. An APK cannot grant itself Device Owner.

After enrollment, the EMM or OORO Device Owner configuration should set OORO as the persistent HOME activity, allow only `com.ooro.screenplayer` for Lock Task, disable non-required Lock Task features, and grant only the runtime permissions required by the deployment. OORO does not claim managed privileges in standard installs.

## Sleep, wake, reboot, and power

`SLEEP` means screen/device sleep through the managed Device Owner path; `WAKE` resumes the display and player; `REBOOT` restarts Android. None of these commands removes or restores mains power. OORO cannot boot a board that is fully powered off.

Before fleet rollout, verify on a dedicated spare board whether the TECNO firmware exposes `Power on after AC restore` or scheduled boot. If it does not, unattended recovery from a fully powered-off board requires an external, approved power controller/relay. This repository contains no evidence that the connected board supports automatic AC-restore boot.

## Reversible acceptance plan

1. Use a spare board or emulator; record `adb devices -l`, `dumpsys device_policy`, and package state.
2. Enroll it as a fully managed device with Android Enterprise QR/zero-touch or the OEM-supported equivalent.
3. Install the signed OORO release through the EMM, set the HOME role, and verify Lock Task and boot resume.
4. Pair the screen, publish a test manifest, and verify cached image/video playback offline.
5. Issue `SLEEP` and `WAKE`; verify each command transitions `QUEUED → DELIVERED → SUCCEEDED` or an explicit `FAILED/UNSUPPORTED` acknowledgement.
6. Exercise `REBOOT` only with a confirmed SUPER_ADMIN command on the spare, then verify boot resume and heartbeat recovery.
7. Remove the test enrollment using the EMM/OEM-supported method. Do not change Device Owner state on production boards.
