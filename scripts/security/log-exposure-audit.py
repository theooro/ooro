#!/usr/bin/env python3
"""Read-only retained-log inventory. Output counts and fingerprints, never matching log text."""
import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

PARSER = re.compile(r'is not valid JSON|Unexpected token.{0,100}JSON|Expected (?:property name|double-quoted property)|Unterminated string in JSON', re.I)
SIGNED_KEYS = {'signature', 'token', 'x-amz-signature', 'x-amz-credential', 'access_token', 'refresh_token'}


def route_class(url):
    try:
        path = urlsplit(url).path.lower()
    except ValueError:
        return 'other_or_unknown'
    if '/auth/' in path and ('reset' in path or 'password' in path):
        return 'password_reset'
    if '/auth/' in path and 'login' in path:
        return 'login'
    if '/auth/' in path and 'refresh' in path:
        return 'session_refresh'
    if '/deviceos/' in path:
        return 'deviceos'
    return 'other_or_unknown'


def audit_stream(stream):
    digest = hashlib.sha256()
    counts = Counter()
    request_classes = {}
    lines = 0
    for raw in stream:
        digest.update(raw)
        lines += 1
        text = raw.decode('utf-8', errors='replace')
        try:
            record = json.loads(text)
        except (ValueError, TypeError):
            record = {}
        if not isinstance(record, dict):
            record = {}
        req = record.get('req') if isinstance(record.get('req'), dict) else {}
        url = req.get('url') if isinstance(req.get('url'), str) else ''
        req_id = record.get('reqId')
        if url and isinstance(req_id, str):
            # Keep only a coarse route class, never a URL or its credential-bearing query.
            if len(request_classes) >= 10_000:
                request_classes.clear()
            request_classes[req_id] = route_class(url)
        # Request targets need not be well-formed absolute URLs.
        query = url.partition('?')[2]
        if url and any(key.lower() in SIGNED_KEYS for key, _ in parse_qsl(query)):
            counts['signed_credential_url_lines'] += 1
        if PARSER.search(text):
            counts['potential_parser_disclosure_lines'] += 1
            counts['parser_route_' + request_classes.get(req_id, 'other_or_unknown')] += 1
    return {'lines_examined': lines, 'sha256': digest.hexdigest(), 'counts': dict(sorted(counts.items()))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--revision', required=True, help='Operator-attested deployed source revision; not independently verified here')
    parser.add_argument('--service', required=True, choices=['api', 'deviceos-api', 'web'])
    parser.add_argument('logs', nargs='+', type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r'[0-9a-fA-F]{7,40}', args.revision):
        parser.error('revision must be a source commit identifier')
    results = []
    for index, source in enumerate(args.logs):
        try:
            with source.open('rb') as stream:
                results.append({'source_index': index, **audit_stream(stream)})
        except OSError:
            # Do not echo a potentially sensitive filename or file contents on errors.
            results.append({'source_index': index, 'error': 'LOG_UNREADABLE'})
    print(json.dumps({'service': args.service, 'attested_revision': args.revision, 'deployment_verified': False,
                      'retention_coverage_verified': False, 'no_matches_proves_no_exposure': False, 'sources': results}, sort_keys=True))


if __name__ == '__main__':
    main()
