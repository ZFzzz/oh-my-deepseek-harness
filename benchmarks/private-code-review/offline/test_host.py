"""The loopback fixture checks data flow and refusal behavior without a model."""
from argparse import Namespace
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

from host import material

OFFLINE = Path(__file__).resolve().parent
BANK = OFFLINE.parent
SKILL = BANK.parent.parent / 'standalone-skills/private-code-review'


class Loopback(unittest.TestCase):
    def call(self, *args, env=None):
        return subprocess.run([sys.executable, '-I', str(OFFLINE / 'host.py'), *args],
                              capture_output=True, text=True, env=env, timeout=10)

    def test_vue_only_patch_loads_javascript_review_rules(self):
        patch = b"""--- a/src/Quote.vue
+++ b/src/Quote.vue
@@ -1 +1 @@
-<template>{{ quote?.amount }}</template>
+<template>{{ (quote?.total).amount }}</template>
"""
        _, _, rules = material(Namespace(case=None, skill=SKILL), BytesIO(patch))
        self.assertIn('JS-23', rules['references/javascript.md'])
        self.assertIn('FE-01', rules['references/frontend.md'])
        self.assertIn('VUE-08', rules['references/vue.md'])
        self.assertNotIn('references/java.md', rules)
        self.assertNotIn('references/flutter.md', rules)

    def test_vue_composable_and_plain_javascript_load_applicable_rules(self):
        args = Namespace(case=None, skill=SKILL)
        for suffix, source, vue_expected in (
            ('ts', 'import { ref } from "vue"', True),
            ('js', "import { useRoute } from 'vue-router'", True),
            ('ts', "import { defineStore } from 'pinia'", True),
            ('js', 'const amount = 1', False),
        ):
            with self.subTest(source=source):
                patch = f"--- /dev/null\n+++ b/src/example.{suffix}\n@@ -0,0 +1 @@\n+{source}\n"
                _, _, rules = material(args, BytesIO(patch.encode()))
                self.assertIn('references/frontend.md', rules)
                self.assertEqual('references/vue.md' in rules, vue_expected)

    def test_requires_consent_and_loopback_before_reading_case(self):
        args = ('--case', 'inputs/missing', '--skill', 'missing')
        self.assertIn('--allow-local-model', self.call(*args).stderr)
        env = dict(os.environ, PCR_ENDPOINT='http://example.invalid:80/v1/chat/completions', PCR_MODEL='fixture')
        result = self.call(*args, '--allow-local-model', env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('literal loopback', result.stderr)
        self.assertEqual(result.stdout, '')

    def test_same_review_input_and_only_skill_arm_gets_rules(self):
        requests = []
        fixture = dict(findings=[], questions=[], conventions=[], coverage={
            'mode': 'patch', 'target': 'fixture', 'state': 'complete', 'reviewed': [], 'skipped': []}, gaps=[])

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                response = json.dumps({'choices': [{'finish_reason': 'stop', 'message': {
                    'content': json.dumps(fixture)}}]}).encode()
                self.send_response(200)
                self.send_header('Content-Length', str(len(response)))
                self.end_headers()
                self.wfile.write(response)

            def log_message(self, *_):
                pass

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            worker = Thread(target=server.serve_forever)
            worker.start()
            try:
                env = dict(os.environ, PCR_ENDPOINT=f'http://127.0.0.1:{server.server_port}/v1/chat/completions',
                           PCR_MODEL='fixture', HTTP_PROXY='http://127.0.0.1:1', NO_PROXY='')
                result = self.call('--case', str(BANK / 'inputs/r02'), '--skill', str(SKILL),
                                   '--allow-local-model', env=env)
            finally:
                server.shutdown()
                worker.join()

        self.assertEqual(result.returncode, 0, result.stderr)
        pair = json.loads(result.stdout)
        self.assertEqual(pair['baseline']['report'], pair['skill']['report'])
        self.assertIsNone(pair['skill']['total_tokens'])
        baseline, skill = requests
        self.assertEqual(baseline.pop('messages')[1], skill['messages'][1])
        self.assertIn('references/flutter.md', skill.pop('messages')[0]['content'])
        self.assertEqual(baseline, skill)
        self.assertNotIn('tools', baseline)


if __name__ == '__main__':
    unittest.main()
