#!/usr/bin/env python3
"""Read-only eight-hour board health collection; does not certify rendered playback."""
import argparse
import datetime
import json
import subprocess
import time

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--serial', required=True)
p.add_argument('--output', required=True)
p.add_argument('--hours', type=float, default=8)
a = p.parse_args()
commands = {
    'memory': 'cat /proc/meminfo | head -5',
    'cpu': 'cat /proc/stat | head -1; cat /proc/loadavg',
    'storage': 'df /data',
    'temperature': 'for z in /sys/class/thermal/thermal_zone*; do cat "$z/type" "$z/temp"; done',
    'foreground': 'dumpsys activity activities | grep mResumedActivity',
    'player_memory': 'dumpsys meminfo com.ooro.screenplayer | grep -E "TOTAL|No process"',
    'network': 'dumpsys connectivity | grep "Active default network"',
    'boot': 'getprop sys.boot_completed; cat /proc/uptime',
    'crash_count': 'dumpsys dropbox | grep -E "data_app_crash|data_app_anr|system_app_crash|SYSTEM_TOMBSTONE"',
}
end = time.monotonic() + a.hours * 3600
with open(a.output, 'a', buffering=1) as out:
    while time.monotonic() < end:
        row = {'utc': datetime.datetime.now(datetime.timezone.utc).isoformat()}
        for name, command in commands.items():
            try:
                result = subprocess.run(['adb', '-s', a.serial, 'shell', command], capture_output=True, text=True, timeout=15)
                row[name] = result.stdout.strip() if result.returncode == 0 else 'unavailable'
            except subprocess.TimeoutExpired:
                row[name] = 'timeout'
        out.write(json.dumps(row) + '\n')
        time.sleep(min(60, max(0, end-time.monotonic())))
    out.write(json.dumps({'collection_complete': True, 'playback_verified': False}) + '\n')
