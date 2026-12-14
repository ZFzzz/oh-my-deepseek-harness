"""Exercise the standalone Skill's coverage verifier through its CLI."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


SCRIPT = (Path(__file__).resolve().parents[2]
          / 'standalone-skills/private-code-review/scripts/verify_coverage.py')


class CoverageCLI(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.targets_file = Path(temp.name, 'targets.json')
        self.report_file = Path(temp.name, 'report.json')
        self.first = {'path': 'src/first.js', 'side': 'new', 'from': 1, 'to': 2}
        self.second = {'path': 'src/second.js', 'side': 'new', 'from': 1, 'to': 1}

    def check(self, entries, state='complete', *, exhaustive=True, target='module-snapshot'):
        self.targets_file.write_text(json.dumps(dict(
            target='module-snapshot', exhaustive=exhaustive, ranges=[self.first, self.second])))
        self.report_file.write_text(json.dumps({'coverage': {
            'target': target, 'state': state, 'lines': entries}}))
        return subprocess.run([sys.executable, '-I', str(SCRIPT), str(self.targets_file), str(self.report_file)],
                              capture_output=True, text=True, timeout=10)

    def test_partial_report_counts_each_status_and_complete_rejects_it(self):
        last = dict(self.first, **{'from': 2}, status='read_only', note='Caller not supplied')
        first = dict(self.first, to=1, status='reviewed', note='Checked the default branch')
        unseen = dict(self.second, status='unreviewed', note='Source missing')
        result = self.check([last, first, unseen], 'partial')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), dict(
            state='partial', known_target_lines=3, reviewed=1, read_only=1, unreviewed=1))
        rejected = self.check([first, last, unseen])
        self.assertNotEqual(rejected.returncode, 0)
        self.assertIn('unchecked lines', rejected.stderr)

    def test_full_module_coverage_requires_all_files_and_the_same_snapshot(self):
        first = dict(self.first, status='reviewed', note='Checked the default branch')
        second = dict(self.second, status='reviewed', note='Checked the caller')
        complete = self.check([second, first])
        self.assertEqual(complete.returncode, 0, complete.stderr)
        self.assertEqual(json.loads(complete.stdout)['reviewed'], 3)
        for result, message in (
            (self.check([first]), 'off-target coverage lines'),
            (self.check([first, second], exhaustive=False), 'exhaustive target inventory'),
            (self.check([first, second], target='another-snapshot'), 'does not match manifest'),
        ):
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(message, result.stderr)


if __name__ == '__main__':
    unittest.main()
