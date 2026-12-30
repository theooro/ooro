import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('provision', Path(__file__).with_name('h616-provision.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SafetyTests(unittest.TestCase):
    def test_hardware_and_ooro_are_never_cleanup_targets(self):
        protected = module.HARDWARE | {'android', 'com.android.systemui', 'com.android.webview',
            'com.android.phone', 'com.android.bluetooth', 'com.android.shell',
            'com.android.networkstack.inprocess', 'com.android.location.fused',
            'com.ooro.screenplayer', 'com.ooro.deviceagent'}
        self.assertFalse(protected & (module.REMOVE | module.DISABLE))

    def test_only_explicit_competitors_are_removed(self):
        self.assertEqual(module.REMOVE, {'com.intelisatvapp', 'com.whale.screensaver'})

    def test_unknown_vendor_is_retained(self):
        self.assertEqual(module.classify('vendor.unknown.service')[0], 'Vendor / unverified')


if __name__ == '__main__':
    unittest.main()
