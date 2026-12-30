import importlib.util
import io
import json
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('audit', Path(__file__).with_name('log-exposure-audit.py'))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class RetainedLogAuditTests(unittest.TestCase):
    def test_identifies_possible_exposure_without_returning_credentials_or_urls(self):
        secret = 'synthetic-secret-never-output'
        records = [
            {'reqId': 'r1', 'req': {'url': '/api/auth/admin/login'}},
            {'reqId': 'r1', 'err': {'message': f'Unexpected token in JSON: password {secret}'}},
            {'req': {'url': f'/api/deviceos/storage?signature={secret}'}},
        ]
        summary = audit.audit_stream(io.BytesIO(('\n'.join(json.dumps(row) for row in records)).encode()))
        self.assertEqual(summary['counts']['potential_parser_disclosure_lines'], 1)
        self.assertEqual(summary['counts']['parser_route_login'], 1)
        self.assertEqual(summary['counts']['signed_credential_url_lines'], 1)
        self.assertNotIn(secret, json.dumps(summary))
        self.assertNotIn('/api/', json.dumps(summary))
        self.assertEqual(len(summary['sha256']), 64)

    def test_safe_fixed_parser_errors_are_not_reported_as_v8_body_disclosure(self):
        summary = audit.audit_stream(io.BytesIO(b'{"err":{"message":"Invalid JSON body"}}\n'))
        self.assertEqual(summary['counts'], {})
        self.assertEqual(summary['lines_examined'], 1)

    def test_invalid_or_non_object_logs_are_bounded_and_never_echoed(self):
        summary = audit.audit_stream(io.BytesIO(b'[]\nnull\n\xff\n'))
        self.assertEqual(summary['lines_examined'], 3)
        self.assertEqual(summary['counts'], {})
        broken_url = json.dumps({'reqId': 'bad', 'req': {'url': 'http://[?signature=synthetic'}}).encode()
        self.assertEqual(audit.audit_stream(io.BytesIO(broken_url))['counts']['signed_credential_url_lines'], 1)


if __name__ == '__main__':
    unittest.main()
