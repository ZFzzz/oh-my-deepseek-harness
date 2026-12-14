"""Check local report generation, coverage integrity and escaped source text."""

import importlib.util
import json
from pathlib import Path
import subprocess
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


SCRIPT = (Path(__file__).resolve().parents[2]
          / 'standalone-skills/private-code-review/scripts/render_report.py')


class HTMLReport(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.report_path = self.root / 'report.json'
        self.manifest_path = self.root / 'targets.json'
        span = {'path': 'src/example.js', 'side': 'new', 'from': 1, 'to': 2}
        self.manifest = {'target': 'snapshot-1', 'exhaustive': True, 'ranges': [span]}
        self.report = {'findings': [], 'conventions': [], 'questions': [], 'gaps': [],
                       'coverage': {'mode': 'module', 'target': 'snapshot-1', 'state': 'complete',
                                    'reviewed': [span['path']], 'skipped': [],
                                    'lines': [dict(span, status='reviewed', note='Checked both branches')]}}

    def generate(self, manifest=True):
        self.report_path.write_text(json.dumps(self.report), encoding='utf-8')
        self.manifest_path.write_text(json.dumps(self.manifest), encoding='utf-8')
        args = [sys.executable, '-I', str(SCRIPT), str(self.report_path),
                '--output-dir', str(self.root / 'output'), '--no-open']
        if manifest:
            args += ['--manifest', str(self.manifest_path)]
        return subprocess.run(args, capture_output=True, text=True, timeout=10)

    def html(self, manifest=True):
        result = self.generate(manifest)
        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads(result.stdout)
        self.assertEqual(metadata['open'], 'disabled')
        return Path(metadata['html']).read_text(encoding='utf-8')

    def test_full_and_empty_findings(self):
        html = self.html()
        self.assertIn('100.0%', html)
        self.assertIn('在已审范围未发现可证实的问题', html)
        self.assertIn('Checked both branches', html)
        self.html()
        self.assertEqual(len(list((self.root / 'output').iterdir())), 2)

    def test_installation_example_without_output_dir(self):
        installed = self.root / 'installed skill' / 'private-code-review'
        shutil.copytree(SCRIPT.parent.parent, installed, ignore=shutil.ignore_patterns('__pycache__'))
        input_dir = self.root / 'report inputs'
        shutil.copytree(installed / 'examples', input_dir)
        renderer = installed / 'scripts/render_report.py'
        result = subprocess.run(
            [sys.executable, '-I', str(renderer), str(input_dir / 'report.json'),
             '--manifest', str(input_dir / 'targets.json'), '--no-open'],
            cwd=self.root, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads(result.stdout)
        html_path = Path(metadata['html'])
        self.assertEqual(html_path.parent.parent, input_dir.resolve() / 'review-reports')
        html = html_path.read_text(encoding='utf-8')
        self.assertIn('100.0%', html)
        self.assertIn('安装验收专用虚构示例', html)
        self.assertIn('重试次数设置为 0 时仍然重试', html)
        self.assertIn('实际变更', html)
        self.assertIn('建议修改', html)
        self.assertIn('当前代码从空值合并改回逻辑或', html)
        self.assertIn('仅缺失值使用默认次数', html)
        self.assertLess(html.index('实际变更', html.index('重试次数设置为 0 时仍然重试')),
                        html.index('建议修改', html.index('重试次数设置为 0 时仍然重试')))
        self.assertLess(html.index('建议修改', html.index('重试次数设置为 0 时仍然重试')),
                        html.index('问题代码与证据', html.index('重试次数设置为 0 时仍然重试')))

    def test_partial_and_unverified_coverage(self):
        self.report['coverage']['state'] = 'partial'
        self.report['coverage']['lines'][0]['status'] = 'read_only'
        self.assertIn('0.0%', self.html())
        self.manifest['exhaustive'] = False
        self.assertNotIn('0.0%', self.html())
        self.assertIn('覆盖未经独立校验', self.html(manifest=False))

    def test_rejects_false_complete_and_wrong_snapshot(self):
        self.report['coverage']['lines'][0]['status'] = 'read_only'
        self.assertNotEqual(self.generate().returncode, 0)
        self.report['coverage']['lines'][0]['status'] = 'reviewed'
        self.manifest['target'] = 'different'
        self.assertNotEqual(self.generate().returncode, 0)

    def test_all_sections_escape_values_and_highlight_diff(self):
        self.report['findings'].append(dict(
            path='src/example.js', line=1, side='new', severity='P2',
            title='<script>bad()</script>', trigger='Input', impact='Expected result',
            evidence='~~~js\nconst x = "<img>";\n~~~', verification='source',
            fix='~~~diff\n-const x = 1\n+const x = 2\n~~~\nVerify this result'))
        self.report['conventions'].append(dict(
            path='src/example.js', line=2, rule='Reuse helper', source='Project rule',
            change='~~~diff\n-oldConvention()\n+newConvention()\n~~~',
            fix='~~~diff\n-oldConvention()\n+helper()\n~~~\nVerify callers',
            deviation='Original: oldConvention(). Cause: local shortcut. Cost: duplicate logic'))
        self.report['questions'].append(dict(path='src/example.js', question='Confirm requirement',
                                             change='<actual>', fix='~~~diff\n-old()\n+new()\n~~~'))
        self.report['gaps'].append('Tests not run')
        html = self.html()
        for expected in ('&lt;script&gt;bad()&lt;/script&gt;', '&lt;img&gt;',
                         'class="added"', 'class="removed"', 'Verify this result', 'Reuse helper',
                         'Confirm requirement', 'Tests not run', 'Checked both branches',
                         '偏离情况、原因与成本', 'Original: oldConvention()',
                         '&lt;actual&gt;'):
            self.assertIn(expected, html)
        finding_at = html.index('&lt;script&gt;bad()')
        self.assertLess(html.index('实际变更', finding_at), html.index('建议修改', finding_at))
        self.assertLess(html.index('建议修改', finding_at), html.index('问题代码与证据', finding_at))
        self.assertLess(html.index('实际变更', html.index('Reuse helper')),
                        html.index('建议修改', html.index('Reuse helper')))
        self.assertLess(html.index('建议修改', html.index('Reuse helper')),
                        html.index('偏离情况、原因与成本', html.index('Reuse helper')))
        self.assertLess(html.index('实际变更', html.index('Confirm requirement')),
                        html.index('建议修改', html.index('Confirm requirement')))
        self.assertLess(html.index('建议修改', html.index('Confirm requirement')),
                        html.index('待核对事实与问题', html.index('Confirm requirement')))
        self.assertNotIn('<script>bad()</script>', html)
        self.assertNotIn('<img>', html)

    def test_change_and_fix_fallbacks_preserve_legacy_content(self):
        self.report['findings'].append(dict(
            path='src/example.js', line=1, side='new', severity='P1', title='Old finding',
            trigger='Legacy cause', impact='Legacy impact', evidence='~~~js\nold()\n~~~',
            verification='source'))
        self.report['conventions'].append(dict(
            path='src/example.js', line=2, rule='Legacy convention', source='Rule',
            deviation='~~~diff\n-oldStyle()\n+recommendedStyle()\n~~~\nLegacy rationale'))
        html = self.html()
        self.assertIn('模块单快照：未提供新旧代码对照。', html)
        self.assertIn('未提供单独修改建议或待补充验证依据。', html)
        self.assertIn('Legacy rationale', html)
        self.assertIn('建议修改', html)
        self.report['coverage']['mode'] = 'patch'
        html = self.html()
        self.assertIn('增量评审：未提供已知的新旧代码对照。', html)

    def test_open_failure_preserves_report(self):
        spec = importlib.util.spec_from_file_location('report_renderer', SCRIPT)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with patch.object(module.sys, 'platform', 'darwin'), patch.object(
                module.subprocess, 'run', side_effect=OSError('No opener')):
            self.assertEqual(module.open_report(self.root / 'report.html'), 'failed')
        with patch.object(module.sys, 'platform', 'linux'), patch.dict(module.os.environ, {}, clear=True):
            self.assertEqual(module.open_report(self.root / 'report.html'), 'unavailable')


if __name__ == '__main__':
    unittest.main()
