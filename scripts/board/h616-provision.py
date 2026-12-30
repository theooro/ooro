#!/usr/bin/env python3
"""Conservative, journaled H616 user-0 cleanup. Never clears application data."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import time

REMOVE = {'com.intelisatvapp', 'com.whale.screensaver'}
DISABLE = {'com.liajt.otaapk', 'cm.aptoidetv.pt', 'com.apkpure.aegon',
           'org.xbmc.kodi', 'com.netflix.mediaclient', 'com.amazon.avod.thirdpartyclient',
           'com.google.android.youtube.tv', 'com.ionitech.airscreen',
           'com.andoridxh.store', 'com.www.intallapp', 'com.adups.fota',
           'com.android.chensen.fota'}
HARDWARE = {'com.softwinner.awmanager', 'com.softwinner.settingsassist',
            'com.android.nfx', 'com.allwinnertech.gmsintegration',
            'com.allwinnertech.packageoverride'}


def classify(package):
    if package in REMOVE:
        return 'Competing signage', 'Passenger screen takeover risk'
    if package in {'com.softwinner.awlogsettings', 'com.softwinner.dragonbox', 'com.softwinner.agingdragonbox', 'com.ftest', 'com.android.traceur'}:
        return 'Vendor diagnostics / retained', 'Factory or diagnostic role; retain pending dependency verification'
    if package in {'com.android.music', 'com.android.gallery3d', 'com.softwinner.TvdVideo', 'com.google.android.katniss', 'net.lightflash.wallpapersn', 'com.android.dreams.web', 'com.android.dreams.basic'}:
        return 'Consumer / retained', 'Not needed for OORO; retained pending further validation; screensaver activation disabled'
    if package.startswith('com.ooro.'):
        return 'OORO', 'Retain application and pairing data'
    if package in DISABLE:
        if package in {'com.liajt.otaapk', 'com.adups.fota', 'com.android.chensen.fota'}:
            return 'Vendor update', 'Nonessential vendor update channel'
        return 'Consumer/store/casting', 'Unneeded for dedicated passenger playback'
    if package in HARDWARE or any(x in package for x in ('bluetooth', 'telephony', 'network', 'location', 'phone', 'webview')):
        return 'Hardware/connectivity', 'Retain hardware, networking and rendering dependencies'
    if package.startswith(('android', 'com.android.', 'com.google.')):
        return 'Essential Android / retained dependency', 'Conservative retention; no removal inferred from name'
    return 'Vendor / unverified', 'Retain until dependencies and purpose are verified'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serial', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    os.umask(0o077)
    args.output.mkdir(parents=True, exist_ok=True)
    journal = args.output / 'journal.json'
    if journal.exists():
        parser.error('Use a fresh output directory; existing restoration journal is protected')

    def adb(*cmd):
        result = subprocess.run(['adb', '-s', args.serial, *cmd], capture_output=True, text=True, timeout=40)
        if result.returncode:
            raise RuntimeError(result.stderr.strip() or result.stdout.strip())
        return result.stdout.strip()

    def shell(*cmd):
        return adb('shell', shlex.join(cmd))

    identity = {key: shell('getprop', key) for key in
                ('ro.product.model', 'ro.board.platform', 'ro.hardware', 'ro.build.version.release',
                 'ro.build.version.security_patch', 'ro.adb.secure', 'ro.debuggable', 'service.adb.tcp.port')}
    if identity['ro.hardware'] != 'sun50iw9p1' or identity['ro.product.model'] != 'MBOX':
        parser.error('Unrecognized board; audit this model before extending the supported identity')
    if shell('getprop', 'sys.boot_completed') != '1':
        parser.error('Android has not completed boot')
    inventory = shell('pm', 'list', 'packages', '-f', '-i', '--user', '0')
    packages = sorted(set(re.findall(r'=([\w.]+)\s+installer=', inventory)))
    rows = []
    for package in packages:
        details = shell('dumpsys', 'package', package).split('Hidden system packages:')[0]
        state = re.search(r'User 0:.*?enabled=(\d+)', details)
        # pidof returns nonzero for an idle package; use ps instead below.
        category, purpose = classify(package)
        memory = shell('dumpsys', 'meminfo', package)
        pss = re.search(r'TOTAL\s+(\d+)', memory)
        rows.append({'package': package, 'enabled': int(state[1]) if state else None,
                     'category': category, 'purpose': purpose,
                     'pss_kb': int(pss[1]) if pss else None,
                     'boot_receiver': 'android.intent.action.BOOT_COMPLETED' in details,
                     'installer': re.search(r'installerPackageName=(\S+)', details)[1] if re.search(r'installerPackageName=(\S+)', details) else None})
    processes = shell('ps', '-A', '-o', 'PID,NAME')
    for row in rows:
        row['running_processes'] = [line.strip() for line in processes.splitlines() if line.split() and (line.split()[-1] == row['package'] or line.split()[-1].startswith(row['package'] + ':'))]
    state = {'identity': identity, 'inventory': rows, 'changes': [], 'started': time.time(),
             'before_memory': shell('cat', '/proc/meminfo'), 'before_storage': shell('df', '/data')}
    def save():
        journal.write_text(json.dumps(state, indent=2) + '\n')
    save()
    restore = args.output / 'restore.sh'
    restore.write_text('#!/bin/sh\nset -eu\n')
    def change(command, undo):
        # Persist restoration before issuing the mutation, including interrupted actions.
        state['changes'].append({'command': command, 'undo': undo, 'result': 'pending'})
        with restore.open('a') as stream:
            stream.write(shlex.join(['adb', '-s', args.serial, 'shell', shlex.join(undo)]) + '\n')
        save()
        state['changes'][-1]['result'] = shell(*command)
        save()
    if args.apply:
        for row in rows:
            package = row['package']
            if package not in REMOVE | DISABLE:
                continue
            if row['enabled'] is None:
                raise RuntimeError('Missing original state: ' + package)
            verb = {0: 'default-state', 1: 'enable', 2: 'disable', 3: 'disable-user', 4: 'disable-until-used'}[row['enabled']]
            undo = ['pm', verb, '--user', '0', package]
            if package in REMOVE:
                # install-existing restores the preserved APK for user 0; -k retains data.
                change(['pm', 'uninstall', '-k', '--user', '0', package], ['cmd', 'package', 'install-existing', '--user', '0', package])
                with restore.open('a') as stream:
                    stream.write(shlex.join(['adb', '-s', args.serial, 'shell', shlex.join(undo)]) + '\n')
            else:
                change(['pm', 'disable-user', '--user', '0', package], undo)
        for key in ('screensaver_enabled', 'screensaver_activate_on_sleep', 'screensaver_activate_on_dock'):
            old = shell('settings', 'get', 'secure', key)
            undo = ['settings', 'delete', 'secure', key] if old == 'null' else ['settings', 'put', 'secure', key, old]
            change(['settings', 'put', 'secure', key, '0'], undo)
        old_home = shell('cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.HOME').splitlines()[-1]
        if 'com.ooro.screenplayer' in packages and re.fullmatch(r'[\w.]+/[\w.]+', old_home):
            change(['cmd', 'package', 'set-home-activity', '--user', '0', 'com.ooro.screenplayer/.MainActivity'], ['cmd', 'package', 'set-home-activity', '--user', '0', old_home])
            shell('am', 'start', '-n', 'com.ooro.screenplayer/.MainActivity')
    state['after_memory'] = shell('cat', '/proc/meminfo')
    state['after_storage'] = shell('df', '/data')
    save()
    print(f"Recorded {len(rows)} packages and {len(state['changes'])} changes in {journal}")


if __name__ == '__main__':
    main()
