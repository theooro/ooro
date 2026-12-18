# OORO DeviceOS readiness and recovery

## Findings (read-only inspection, 2026-11-20)

| Area | Finding |
| --- | --- |
| Connected board | ADB serial `6c001040f441c941d94`; Android reports manufacturer `Google`, model `MBOX`, device `walleye`; vendor properties identify Allwinner H616 / MBOX firmware `10.1.A36_20250815-0947`; Android 10 / API 29. Confirm the vendor's commercial board identity before fleet labeling. |
| Bootloader / verified boot | `ro.boot.flash.locked=1`, `ro.boot.verifiedbootstate=green`; bootloader string is `unknown`. No unlock or flash was attempted. |
| Root | Shell UID 2000 is unprivileged. `/system/xbin/su` is setuid root; `su 0 id` returned UID 0. A read-only `run-as com.ooro.deviceagent su 0 id` also returned UID 0, but `run-as` only works because the currently installed agent is debuggable. Production-agent unattended root authorization has not been established. SELinux reports `Permissive`; do not treat this as a production security posture. |
| Device Owner / Lock Task | Android 10's `dpm` does not implement `list-owners`. `dumpsys device_policy` showed no owner/admin; Lock Task state was `NONE` and the allowlist empty. Device Owner and silent install are therefore unverified and not available to the current agent. |
| Storage / firmware | `/data` had approximately 10 GB free in the earlier audit. Vendor/product mounts were read-only. The partition map includes boot, recovery, super, vbmeta and vendor/product-related partitions. A later read-only probe found `/system/media/boot.mp4` (not `/system/boot.mp4`); the firmware's actual selected animation and safe update mechanism remain unverified. |
| OTA | `com.adups.fota` and vendor FOTA properties are present. This establishes a vendor OTA client, not an operator-accessible or documented firmware publishing path. OEM confirmation is required before using it. |
| Installed OORO apps | `com.ooro.screenplayer` and `com.ooro.deviceagent` are installed. The agent is debuggable; do not use this build as a production management trust anchor. No package was installed or changed during this assessment. |
| Signing | There is no production signing configuration or key in the repository. Both release variants now require signing secrets from the protected build environment. Existing app signer continuity must be confirmed before an in-place production transition. |

No physical-device state was changed. No enrollment, reset, reboot, migration, firmware action, release upload, deployment, or installation was performed.

## Implemented in the current workspace

- DeviceOS enrollment uses a one-time, expiring pairing code scoped to an already paired display. Device credentials are Keystore-backed on Android and revocable/rotatable at the API.
- Device-to-server communication is outbound over the configured HTTPS API. Release downloads use expiring authenticated URLs; the device checks size, SHA-256, APK package/version/SDK metadata and signing certificate before install.
- Admin APIs and the DeviceOS console cover device inventory, approved APK registration, release approval, deployment targeting/scheduling, pause/resume, install progress and audit events.
- APK installation uses Android `PackageInstaller`, but campaign selection and the installer now fail closed unless the agent reports Device Owner silent-install eligibility and an authorized administrator records a successful staging verification bound to the firmware fingerprint and agent version. A heartbeat that changes that identity removes the verification. Non-eligible devices cannot receive or install campaign targets. The agent package and Screen Player are protected from remote uninstall.
- WorkManager reconciliation, durable install state, retry handling, deployment health checks and update-in-place preserve the app's private data. The Screen Player remains a separate package and is not cleared by DeviceOS updates. Android commits the replacement before the agent's post-install health check; this workspace does **not** implement automatic post-commit rollback or keep the old APK active until health passes. Failed pre-commit installs leave Android's current package intact. Post-commit recovery currently requires a separately approved, same-signer higher-version recovery release. This gap blocks a claim of fully protected production rollout until an OEM/EMM-supported rollback route is validated.
- Release builds now fail closed without an HTTPS API URL and protected signing credentials. Signing is supplied at build time; no key material is stored in Git.
- No boot-animation upload, approval, or device command is enabled. The connected firmware's `/system/boot.mp4` path and writable override behavior have not been safely established. Enabling it needs OEM documentation for this exact firmware and validation on a disposable MBOX unit. The shell's root access alone does not prove production-agent root access or a safe animation transaction path.

## Remaining capability assessment (2026-11-20)

### Root and boot animation — BLOCKED

No OEM documentation was found for firmware `10.1.A36_20250815-0947` / board `GH313R1A36T95Q1` that specifies a supported animation format, lookup order, file path, size limit, ownership/mode, SELinux label, or recovery procedure. `/system/boot.mp4` is an observed file, not evidence that replacing it is supported. The device's setuid `su` and permissive SELinux on a test-key image are diagnostic findings only; they do not establish production root access or a supported interface. No exploit, root script, undocumented write, or boot-animation command was used. The feature remains disabled.

Evidence required to reopen this item: (1) written OEM instructions for this exact firmware/build and board revision covering MP4/ZIP format, lookup precedence, maximum dimensions/duration/size, exact path, metadata/context and atomic update/restore procedure; (2) OEM confirmation of a signed firmware or privileged-agent route and its trust model; (3) a documented boot/recovery path; and (4) an approved disposable spare running the same firmware to validate replacement and restoration. If the OEM supports only an OEM-signed image, OORO must obtain the signing process/image from the OEM and an authorized operator must apply it using the OEM procedure. Device Owner alone does not grant arbitrary system-partition access.

Generic Allwinner customization material describes differing MP4 and ZIP conventions across products and does not document this MBOX build; it is not applicable evidence for this device: [KickPi Android boot customization](https://doc.kickpi.cn/products/android_customization/android_logo_bootanimation/). The [Allwinner H616 user manual](https://www.mangopi.org/_media/h616_user_manual_v1.0.pdf) does not specify this firmware's boot-animation interface.

### Device Owner and installer capability

The current MBOX remains ineligible: the observed device has no Device Owner and Lock Task is `NONE`. Android fully-managed QR provisioning is intended for a new or factory-reset device. On supported Android setup flows, an operator starts provisioning from the welcome/setup experience (commonly by tapping the welcome screen six times), connects Wi-Fi, and scans the EMM provisioning QR code; exact behavior depends on the OEM's Android Setup Wizard. Zero-touch enrollment is available only when the device is eligible and assigned through a participating reseller/zero-touch account. See Google's [fully managed device requirements](https://developers.google.com/android/work/requirements/fully-managed-device) and [Android Management API provisioning guide](https://developers.google.com/android/management/provision-device).

**Factory-reset implication:** Device Owner provisioning generally requires a new or factory-reset device. A reset erases local apps/data, pairing state, credentials, cached creatives, manifests, queued proof records and local configuration. Do not reset the current device. Before testing, the operator and OORO support must establish whether each needed record is recoverable from backend storage; the test device must be disposable and paired/enrolled afresh after reset. OEM/EMM confirmation of MBOX Setup Wizard compatibility and the chosen EMM's enrollment/token credentials are **BLOCKED**.

The agent reports `deviceOwner`, SDK, build fingerprint, and silent-install eligibility. Device campaign selection and the installer reject work unless Device Owner eligibility is reported and an authorized administrator records a staging verification. That verification is audit logged and bound to build fingerprint, SDK, agent version, manufacturer and model; a changed identity invalidates it. The device list reports unavailable, eligible/unverified, or verified state. A fresh heartbeat and current eligible capability are required by the verification API. This is an operational staging attestation, not hardware-backed remote attestation. Approval must cite actual staging evidence; never mark the existing MBOX verified based on its `su` result.

### Release identity and recovery

The production signing key must come from the existing release owner/secret manager. Do not generate, replace, export into Git, or email a production key. Obtain the keystore through the approved secret-management channel and have the release owner provide the expected SHA-256 signer certificate for each installed package and any documented key-rotation lineage. Verify candidate artifacts with:

```bash
apksigner verify --verbose --print-certs path/to/app.apk
sha256sum path/to/app.apk
```

On an approved test device, pull the installed APK identified by `adb shell pm path com.ooro.deviceagent` (and separately `com.ooro.screenplayer`), then run the same `apksigner verify --print-certs` against the pulled file. Compare the signer certificate digest exactly with the approved release artifact before an update. If package paths return multiple split APKs, inspect all relevant signing certificates. A mismatch is a hard stop; do not uninstall or clear app data to bypass Android's signer check. Production identity is **BLOCKED** until the release owner supplies the existing key and confirms the installed signer.

Android 10 includes rollback framework APIs, but `RollbackManager` and session rollback controls are system APIs and the rollback service enforces privileged permissions/module policy. The public Device Owner `PackageInstaller` flow in this agent does not establish rollback availability for ordinary APKs. The device OEM's Android 10 build may also omit, disable, or restrict rollback support. See [AOSP PackageInstaller session rollback controls](https://android.googlesource.com/platform/frameworks/base/%2B/14f9c1a33b4d/core/java/android/content/pm/PackageInstaller.java), [AOSP RollbackManagerService policy](https://android.googlesource.com/platform/frameworks/base/%2B/cd9cf09965e8f0d400384dd5c9a15cfbd9ddda31/services/core/java/com/android/server/rollback/RollbackManagerServiceImpl.java), and [AOSP RollbackManager API](https://android.googlesource.com/platform/frameworks/base/%2B/master/core/java/android/content/rollback/RollbackManager.java). Automatic rollback is **not implemented or claimed**.

Recovery after a committed but unhealthy update is therefore operator-driven: pause the campaign, preserve logs and app data, confirm the installed package/version/certificate, then upload and approve a separately reviewed higher-version recovery APK signed by the same approved certificate. Stage it to one verified device and confirm health and Screen Player continuity before resuming any rollout. Keep a known-good APK/checksum and recovery instructions available before campaign creation. The rollout UI and campaign creation API explicitly report that automatic rollback is unavailable and describe this operator recovery path. OEM/EMM rollback support remains **UNVERIFIED** and is not relied upon.

## Approved spare acceptance plan — NOT RUN

Every step involving device behavior is **UNVERIFIED** until performed on an approved disposable spare. No step below was executed in this task.

1. **Identity and authorization — BLOCKED:** Asset owner records serial, board revision, firmware fingerprint, Android build, boot/verified-boot state and installed package versions. OEM confirms this firmware is supported and spare is approved for reset. No connected/production device may be substituted.
2. **Release material — BLOCKED:** Release owner supplies the existing signing identity and expected Screen Player/agent signer digests. Compare installed APK certificates, approved APK package/version/minSdk/signer/checksum, and protected build output. Keep encrypted recovery copies and checksums.
3. **Enrollment — BLOCKED on OEM/EMM:** Confirm MBOX Setup Wizard supports the selected EMM's fully managed QR or reseller-assigned zero-touch flow. Obtain EMM tenant/admin credentials and provisioning QR. With explicit spare reset authorization, record that factory reset erases local cached content, credentials, pairing and proofs. Reset only this disposable spare through documented OEM/setup procedure; provision during initial setup; verify Device Owner with the EMM and Android device policy state, verify Lock Task allowlist if used, then enroll DeviceOS to the already paired display. Confirm fresh heartbeat and reported installer capability. Do not infer eligibility from `su`.
4. **Capability verification — UNVERIFIED:** Admin records a staging evidence reference only after a successful unattended PackageInstaller operation on this same board/firmware/agent combination. Confirm the server exposes `verified=true`; change a non-production build/agent identity in a controlled test and confirm verification invalidates. Confirm a non-owner device cannot receive targets and cannot create a campaign target.
5. **Signed app canary — BLOCKED until steps 1–4 and signing:** Upload a harmless approved app update or approved Screen Player release with unchanged package identity and signer. Verify registry allowlist, signer, version, minSdk, SHA-256, storage preflight, one-device cohort, schedule/cancel, outbound authenticated polling, audit events and install progress. Ensure pairing and private app data survive update-in-place.
6. **Failure handling — UNVERIFIED:** On spare only, test an interrupted artifact download, checksum/signature mismatch, insufficient storage, installer rejection and an unhealthy post-install build. Confirm interrupted downloads can retry from a safe staged state, invalid APK never reaches PackageInstaller, low storage and installer failures report precise reasons, and rollout pauses/does not widen. For a committed unhealthy build, follow the operator same-signer higher-version recovery release procedure; do not claim automatic rollback.
7. **Reboot and offline playback — UNVERIFIED:** With a currently authorized creative cached, reboot the spare using the approved operator procedure. Disconnect network and verify Screen Player launches and plays the last valid authorized creative according to existing manifest expiry rules. Verify pairing identity, device credentials, cached assets, manifest authorization data, configuration and queued proofs survive app update/reboot/offline operation. Do not weaken validation to pass.
8. **Network restoration — UNVERIFIED:** Restore connectivity. Verify authenticated heartbeat and command reconciliation, deployment health result, queued proof upload exactly once/idempotently, audit trail and current creative manifest synchronization. Check no duplicate pairing identity or lost proofs.
9. **Recovery sign-off — BLOCKED:** OEM/EMM documents any supported rollback/firmware restore; operator signs off recovery time and access. If there is no tested automatic rollback, record manual recovery acceptance explicitly. Only then approve a separately staged one-device canary; fleet expansion needs independent operator approval.

## OEM root and animation reassessment (2026-11-20) — BLOCKED pending procedure

The operator reports that the OEM confirmed rooting and boot-animation changes are supported. No OEM document, procedure text, support ticket, or download was supplied or located in this workspace. Internet searches found no procedure for the exact MBOX build. Generic Allwinner guidance describes different products and is not sufficient to implement or authorize a write. Therefore no root or boot-animation command, installer, asset format, path, or transaction behavior was implemented. The feature remains disabled; this is not a rejection of the OEM statement, but an evidence gap that prevents safely translating it into code.

### Current state rechecked read-only

The connected device serial remains `6c001040f441c941d94`. ADB returned Android 10/API 29, `ro.build.display.id=10.1.A36`, `ro.fota.version=10.1.A36_20250815-0947`, and `ro.fota.device=GH313R1A36T95Q1`. It also reports Allwinner `sun50iw9p1`, `ro.bootimage.build.fingerprint=Allwinner/eros_p1/eros-p1:10/QP1A.191105.004/hhh08150946:userdebug/test-keys`, Android product `eros-p1`, MBOX model, `ro.product.device=walleye`, and `ro.revision=0`. `ro.product.firmware=H313-Q-v1.0` conflicts with the H616 FOTA/SoC properties. Thus `ro.revision=0` is not enough to establish the physical board revision, and firmware/product identity still needs supplier confirmation against the enclosure/PCB marking and OEM support record.

Read-only boot state remains `ro.boot.flash.locked=1`, `ro.boot.vbmeta.device_state=locked`, and `ro.boot.verifiedbootstate=green`; `ro.bootloader=unknown`. ADB shell is UID 2000. `/system/xbin/su` exists with setuid bits and SELinux label `su_exec`; `su 0 id` succeeds as UID 0 in the shell's `u:r:su:s0` domain. The OS is `userdebug`/`test-keys` and SELinux is permissive. This verifies only that this diagnostic shell can invoke that binary on this image. It does not establish an OEM-supported production root method, production agent authorization, or policy that should be built into remote management. No command altered the device.

### Data wipe on unlock

The device is currently locked. No exact OEM unlock instructions were supplied, so whether this particular OEM procedure unlocks, wipes, requires an unlock token, or is even supported on this revision is **not confirmed**. For planning, treat unlocking as a destructive factory reset: AOSP's bootloader guidance requires user data wipe on bootloader state transitions ([device state](https://source.android.com/docs/security/features/verifiedboot/device-state), [lock/unlock requirements](https://source.android.com/docs/core/architecture/bootloader/locking_unlocking)). This general Android requirement is not a substitute for the OEM procedure. Never attempt unlock on the connected device; obtain OEM confirmation and use only an authorized disposable spare after externally backing up any data that must be retained.

### Required OEM evidence before implementation

The OEM must provide a controlled document or signed support response that explicitly identifies `MBOX` / product `eros-p1`, board/PCB revision, SoC and the exact `10.1.A36_20250815-0947` firmware (including the `GH313R1A36T95Q1` / `H313-Q-v1.0` identity discrepancy). It must specify:

1. Whether bootloader unlock is supported on this board and build, the exact authorized unlock/root method, whether confirmation is physical or credential-gated, and the exact data-wipe/warranty/verified-boot consequences.
2. Whether root is provisioned in firmware or obtained via an OEM-signed image/agent, which process/domain is authorized, how a production-signed OORO agent proves that capability, and whether relocking/recovery is supported. The observed `su` binary is not an acceptable authorization spec.
3. Boot-animation asset format (including codec/container), resolution/frame rate/duration/size limits, signature mechanism and trusted signing key, exact active lookup path and precedence, required owner/mode/SELinux label, and whether the path is writable on this system-as-root/dynamic-partition layout.
4. OEM-approved transactional procedure: staging location, same-filesystem atomic activation or supported service/API, fsync/verification requirements, recoverable original backup, how failure is detected before reboot, and restoration/recovery from a bad animation or boot loop. Include approved recovery image/tool, exact hardware steps, and whether the procedure erases user data.
5. A supported firmware/board matrix and a disposable spare with matching identity for validating both activation and restoration. If the document covers a different firmware version or a different PCB revision, obtain explicit OEM written compatibility confirmation before code changes.

Once supplied, implement only that documented interface behind an exact hardware/firmware capability allowlist and authenticated, role-authorized, expiry/idempotency-protected, audited commands. Validate the signed asset and firmware compatibility before staging; preserve and verify a backup; activate atomically only through the documented OEM mechanism; and retain an OEM-defined recovery route. Do not expose a generic shell/write command or accept arbitrary paths. Until then the server and agent expose no boot-animation operation and must reject such a request if one is introduced upstream.

### Repeat root and animation evidence (read-only; 2026-11-20)

The commands below were run only against the connected serial shown above; they did not alter the device. No `KingRoot` or other rooting APK was supplied, so no such artifact was downloaded or analyzed.

**`su` observations:** Three consecutive `su 0 id` invocations from the UID-2000 ADB shell returned:

```text
uid=0(root) gid=0(root) groups=0(root),1004(input),1007(log),1011(adb),1015(sdcard_rw),1028(sdcard_r),3001(net_bt_admin),3002(net_bt),3003(inet),3006(net_bw_stats),3009(readproc),3011(uhid) context=u:r:su:s0
```

`/system/xbin/su` is a 32-bit ARM EABI5 stripped ELF shared object, owned by `root:root`, mode `06777` (`-rwsrwsrwx`), SELinux label `u:object_r:su_exec:s0`, size 11,140 bytes, SHA-256 `0d2fb4d9689c7d1e21b45afdc4781c6a08884c621275a26cf5f3c075cd73f8b3`. Its strings expose a small `su [WHO [COMMAND...]]` UID/GID switcher; no interactive manager UI is implied. The image reports `userdebug`, `test-keys`, and permissive SELinux. Package/process checks found no matching Magisk, KingRoot, SuperSU, Chainfire, BusyBox or similarly named manager package/daemon. These facts make a debug/test-image `su` facility plausible, but its build provenance and OEM support remain **UNVERIFIED** without the vendor build manifest, source/checksum/signing record, or support statement. Do not call it a vendor-supported root interface.

The prior audit used `run-as com.ooro.deviceagent su 0 id`; that only establishes behavior for the installed **debuggable** agent and debug `run-as` path. Current Package Manager flags still show `DEBUGGABLE`, and the production signing artifact/identity is unavailable. The agent source contains no `su` invocation or privileged helper. No approved spare and no production-signed agent APK were available, so production app-process root is **NOT VERIFIED** and must be treated as unsupported. Do not test it on this attached board. A production-root claim requires the exact OEM-supported agent provisioning/trust method and a matching approved spare acceptance run. The open setuid mode itself is a security risk that needs OEM explanation and disposition.

**Boot-animation observations:** The earlier path `/system/boot.mp4` does not exist on the latest check. The current asset is `/system/media/boot.mp4`: size `4,836,649` bytes, mode `0644`, owner `root:root`, SELinux label `u:object_r:system_file:s0`, SHA-256 `0174a13e99f651d516a3827e2a557662964afca1c213fce1d82a73b931eb4af6`. Offline `file`/`ffprobe` inspection of a read-only pulled copy identified an ISO MP4 container with H.264 video, 1920×1080, 25 fps, duration 9.64 seconds. The `bootanimation` executable is a stripped 32-bit ARM EABI5 ELF, SHA-256 `38127d3af8b781581b32dff693b0371680ed9f5c948b8d8d0a936da72902dc46`. Strings in this firmware's `/system/lib/libbootanimation.so` include `/system/media/boot.mp4`, along with other boot-animation candidate paths; the vendor init file also contains `chmod 0777 /system/media/boot.mp4`. This is evidence that the path is supported/considered by the image, not proof that this asset was selected on the most recent boot.

`/system/etc/init/bootanim.rc` declares `service bootanim /system/bin/bootanimation`; current properties show `ro.boottime.bootanim`, `init.svc.bootanim=stopped`, and `service.bootanim.exit=1`, so the service ran and exited. Current retained logcat had no matching asset-selection line. The installed library's path strings and init permission command do not show path precedence or conclusively identify which asset the boot-animation process consumed. Thus the active asset is **UNVERIFIED**, although `/system/media/boot.mp4` is the strongest candidate.

The root filesystem is mounted from `/dev/block/dm-0` as ext4 `rw`; `/vendor` and `/product` are mounted read-only from dm devices. `dm-0` reports name `system`, `ro=0`, and no UUID through sysfs; `dmsetup` is absent. `ro.boot.veritymode` is empty, while `ro.boot.vbmeta.avb_version=2.0`, vbmeta state is locked, and verified boot is green. These observations establish the current verified boot state but do not establish what would happen to a modified system file at write time or next boot. No write was attempted. With a locked bootloader and green verified boot, treat any system-file replacement as unsafe and potentially rejected or boot-breaking until OEM documentation proves a supported mechanism and a matching-spare test validates it. No remote animation update is enabled.

**Commands used (all read-only):**

```bash
adb -s 6c001040f441c941d94 shell 'id; for n in 1 2 3; do su 0 id; done'
adb -s 6c001040f441c941d94 shell 'getprop ro.fota.version; getprop ro.fota.device; getprop ro.build.fingerprint; getprop ro.build.type; getprop ro.build.tags; getprop ro.boot.flash.locked; getprop ro.boot.verifiedbootstate; getprop ro.boot.vbmeta.device_state'
adb -s 6c001040f441c941d94 shell 'ls -lZ /system/xbin/su /system/media/boot.mp4; sha256sum /system/xbin/su /system/media/boot.mp4; stat -c "%n size=%s mode=%a uid=%u gid=%g" /system/media/boot.mp4'
adb -s 6c001040f441c941d94 shell ps -A
adb -s 6c001040f441c941d94 shell pm list packages -f
adb -s 6c001040f441c941d94 shell dumpsys package com.ooro.deviceagent
adb -s 6c001040f441c941d94 shell 'grep -R -n -E "boot\.mp4|bootanimation|bootanim" /system/etc/init /vendor/etc/init /product/etc/init /odm/etc/init /system_ext/etc/init 2>/dev/null'
adb -s 6c001040f441c941d94 shell 'getprop; cat /proc/mounts; cat /sys/block/dm-0/dm/name; cat /sys/block/dm-0/dm/uuid; cat /sys/block/dm-0/ro'
adb -s 6c001040f441c941d94 logcat -b all -d -t 200 -v brief | rg -i 'BootAnimation|bootanimation|boot\.mp4|bootanim'
adb -s 6c001040f441c941d94 pull /system/xbin/su /tmp/ooro-mbox-su.bin
adb -s 6c001040f441c941d94 pull /system/bin/bootanimation /tmp/ooro-mbox-bootanimation.bin
adb -s 6c001040f441c941d94 pull /system/lib/libbootanimation.so /tmp/ooro-mbox-libbootanimation.so
adb -s 6c001040f441c941d94 pull /system/media/boot.mp4 /tmp/ooro-mbox-boot.mp4
file /tmp/ooro-mbox-su.bin /tmp/ooro-mbox-bootanimation.bin /tmp/ooro-mbox-boot.mp4
sha256sum /tmp/ooro-mbox-su.bin /tmp/ooro-mbox-bootanimation.bin /tmp/ooro-mbox-boot.mp4
strings /tmp/ooro-mbox-su.bin
strings /tmp/ooro-mbox-libbootanimation.so
ffprobe -v error -show_entries format=format_name,duration,size:stream=codec_name,width,height,r_frame_rate -of default=nw=1 /tmp/ooro-mbox-boot.mp4
```

The static pull and hashes are diagnostic copies in `/tmp`; no APK, firmware, asset, partition, or device setting was changed.

### Conditional spare-device root/animation acceptance — BLOCKED / NOT RUN

Do not begin until supplier/OEM resolves the board and firmware identity, supplies the matching written procedure and signed/recovery firmware, and OORO has an approved spare with the exact PCB revision/build. Unlocking/rooting is assumed to erase all user data; back up externally first. Do not experiment with the attached device.

1. Photograph/record enclosure and PCB revision; capture the exact firmware properties, verified-boot state, storage layout, and existing animation file/hash/metadata. OEM confirms in writing this matches its procedure.
2. Use only the OEM-prescribed backup method. Back up the full firmware partitions and required user data to separate media; verify each archive/image checksum and, where supported, test restore on a second disposable spare. OEM must document which partitions and keys are needed to recover the locked/green state.
3. Obtain the approved production agent signer and OEM-supported root mechanism. Install/provision only on this spare via the documented route. Verify the production-signed agent's narrowly scoped capability without granting arbitrary shell, filesystem, or command access. Confirm audit/authorization and reject wrong hardware/build, expired, replayed, and unauthorized commands.
4. Prepare animation artwork using the documented format/codec/resolution/duration/size limits. Validate the OEM asset signature and expected checksum, then confirm target firmware/board allowlist and free space. Preserve the original file plus metadata and checksum in a recoverable location before activation.
5. Stage and activate using only the documented OEM service/API. Verify staged and backup hashes, ownership/mode/context, flush/persistence, and atomic activation behavior. Inject documented failure cases on the spare only; show original restoration before reboot on a failed activation. If the OEM flow is not atomic, do not enable remote rollout until an OEM-supported equivalent is implemented and tested.
6. Reboot the spare using the documented operator procedure. Confirm the new animation visibly plays, record boot logs, verify Android reaches the launcher/player, and verify bootloader/verified-boot state and system integrity. Restore the original animation and repeat boot to prove rollback.
7. After each boot, verify Screen Player pairing/credentials, last authorized cached creative playback offline, manifest authorization/expiry behavior, proof queue retention, and exactly-once/idempotent proof upload after network restoration. Confirm no update or recovery path clears player data.
8. Test a failed-animation recovery using the OEM rescue procedure, then restore the signed known-good firmware and data backup. Record recovery duration and hashes. Only after independent operator sign-off can a separate authorized canary be considered; fleet support remains disabled until that acceptance passes.

### Spare-device proof attempt (2026-11-20) — BLOCKED AT PREFLIGHT

The requested proof was not started because the attached device list contains only:

```text
List of devices attached
6c001040f441c941d94    device usb:3-1 product:walley model:MBOX device:walleye transport_id:1
```

That serial is the already assessed/deployed MBOX, not a separately identified approved spare. There is no matching-spare serial or supplier-confirmed PCB revision, no production-signed DeviceOS APK/signer available for an app-process test, and no complete recovery image/data backup with verified hashes or demonstrated restore route. The existing diagnostic asset/su hashes above are not a firmware backup. Per the required gate, work stopped before root/app-process tests, boot tracing, reboot, unlock, or any write. No source code was changed and no device commands beyond `adb devices -l` were issued during this proof attempt. Fleet boot-animation commands remain disabled.

**Resume only after:** (1) an operator identifies and approves a separate disposable spare; (2) supplier confirms the exact PCB revision and this exact firmware; (3) the OEM supplies a supported root/animation procedure and explains unlock/wipe/AVB behavior; (4) a complete recovery backup is created through that procedure, hashes are independently verified, and restore is proven on a disposable unit; and (5) OORO has the exact production-signed agent and release signer identity. Then verify the spare identity and backup before any tracing or app-process test. Animation replacement is permitted only after actual file-open evidence, backup/recovery acceptance, and post-reboot persistence are all proven on that spare.

## Build and staging procedure

Use an isolated staging database and private staging artifact storage. Do not point the API at a shared or production database for these steps.

1. Obtain the production/staging signing identity from the release owner. Compare its certificate SHA-256 with the currently installed package before planning an upgrade. Never uninstall to work around a mismatch.
2. Inject the `OORO_ANDROID_SIGNING_*` variables described in [Android release readiness](../release/ANDROID_RELEASE.md) from the secret manager. Set `OORO_DEVICE_API_URL` to the approved HTTPS staging API.
3. Build/test both apps:

   ```bash
   apps/screen-android/gradlew -p apps/deviceos-android testDebugUnitTest assembleDebug
   apps/screen-android/gradlew -p apps/screen-android testDebugUnitTest
   apps/screen-android/gradlew -p apps/screen-android -PdeviceApiBaseUrl=https://<staging-api> testReleaseUnitTest assembleRelease
   apps/screen-android/gradlew -p apps/deviceos-android -PdeviceApiBaseUrl=https://<staging-api> assembleRelease
   ```

   For an operator-approved disposable staging board, a debug APK can be used only when its debug signer matches the installed test package:

   ```bash
   export OORO_DEVICE_API_URL=https://<staging-api>
   apps/screen-android/gradlew -p apps/deviceos-android -PdeviceApiBaseUrl="$OORO_DEVICE_API_URL" assembleDebug
   apps/screen-android/gradlew -p apps/screen-android -PdeviceApiBaseUrl="$OORO_DEVICE_API_URL" assembleDebug
   adb -s "$AUTHORIZED_TEST_SERIAL" install -r apps/deviceos-android/app/build/outputs/apk/debug/app-debug.apk
   ```

   Install the Screen Player APK the same way only if that staging test requires it. Verify the serial and installed signer first. Do not substitute the currently attached MBOX serial without a separate device-change approval.

4. Verify each release artifact with `apksigner verify --print-certs` and record package, version code, signer digest and SHA-256. A missing key, missing HTTPS URL, mismatched package/signer, or incompatible version is a stop condition.
5. Enroll a disposable, authorized staging device with an admin-generated DeviceOS enrollment code. Confirm its identity, SDK, storage and reported ownership before targeting it. Stage one harmless approved app to one device; verify download, install result, health report, app data preservation and Screen Player playback before widening the cohort.
6. For non-Device-Owner hardware, plan an operator-present install because Android may require confirmation. Do not label the rollout unattended unless a supported fully-managed enrollment and silent installation have passed on this exact firmware.
7. Update the DeviceOS agent only as an approved higher-version package signed by the same certificate, through the same channel. Keep its deployment observable and retain the last known-good release. If Android requires user action, schedule an operator-present window.

Do not apply migrations to a shared environment or deploy/publish from this checklist. Review and run approved migrations separately in a disposable staging environment first.

## Physical-device acceptance checklist

All items below are **UNVERIFIED for production** unless marked otherwise.

- [x] Read-only identity, Android version, bootloader lock, verified-boot state, shell root, installed OORO packages and available data storage recorded for the attached MBOX.
- [ ] Confirm serial and board identity against the asset register; identify whether this particular MBOX is a disposable test device or production device.
- [ ] Confirm the production agent signer matches the installed agent signer and that its app UID can obtain root without an interactive approval prompt.
- [ ] Confirm the exact boot-animation override path, accepted format, size limit, owner/mode/SELinux context, and rollback mechanism with the OEM for firmware `10.1.A36_20250815-0947`.
- [ ] Confirm actual Device Owner and Lock Task state with the OEM/EMM supported workflow; test on an approved spare before enrollment.
- [ ] Verify PackageInstaller unattended behavior for Device Owner and prompted behavior without Device Owner.
- [ ] Verify one-device staging, cancellation, expiry/replay rejection, low-storage handling, interrupted download recovery, install failure reporting and same-signer update.
- [ ] Validate post-commit app health rollback on supported hardware. Current agent has no automatic downgrade/rollback transaction; never assume an update can be rolled back just because a previous APK is retained.
- [ ] Verify pairing identity, manifest authorization, cached creative startup while offline, queued proof persistence, proof upload after reconnect, and playback through update and reboot.
- [ ] Verify agent self-update recovery, app data retention, reboot startup, and known-good reinstall/rollback on a disposable device.
- [ ] Verify vendor OTA support and recovery image/process with the OEM. Do not infer firmware update support from the presence of `com.adups.fota`.
- [ ] Only after all above pass: perform a separately approved canary and monitor logs/audit events before cohort expansion.

## Rollback and recovery

1. Pause the rollout in the DeviceOS console and stop adding targets. Keep the affected cohort small and retain the last known-good signed APK and its checksum.
2. Do not uninstall Screen Player or DeviceOS, clear app data, rotate/revoke credentials, factory-reset, reboot, or alter ownership as an improvised recovery step. Preserve pairing credentials, cached creatives, authorization data and queued proofs.
3. If an APK fails before PackageInstaller commits, Android should retain the prior installed package. Confirm installed version and signer, then report the failed target and error. If the new package installs but fails health checks, pause rollout and use a separately approved same-signer, higher-version recovery release. Automatic post-commit rollback is not implemented; Android package downgrades are blocked by default, and reinstalling an older build can be unsafe for app data.
4. If DeviceOS itself fails, use the documented OEM/EMM recovery method or an operator-present signed update. Keep the current device credential until connectivity is restored; do not revoke it pre-emptively. If a credential is confirmed compromised, revoke it in the console and re-enroll with a new one-time code after the device is reachable.
5. Boot animation recovery is not supported by this release. Do not send a boot-animation command. Once an OEM-supported path is documented and implemented, test backup restoration on a spare before approving any fleet command.
6. Record device identity, deployment/command ID, installed version and signer, timestamps, error codes, playback/proof status, and operator actions. Keep tokens and signing secrets out of the incident record.
