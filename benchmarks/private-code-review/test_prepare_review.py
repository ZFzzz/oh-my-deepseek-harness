"""Test the offline 8-dimension prepare_review.py preprocessor across Java, JS/TS, Vue 2/3, and Flutter/Dart."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[2]
PREPARE = ROOT / 'standalone-skills/private-code-review/scripts/prepare_review.py'
VERIFY = ROOT / 'standalone-skills/private-code-review/scripts/verify_coverage.py'
RENDER = ROOT / 'standalone-skills/private-code-review/scripts/render_report.py'


MULTI_STACK_PATCH = """\
diff --git a/OrderService.java b/OrderService.java
--- a/OrderService.java
+++ b/OrderService.java
@@ -10,4 +10,17 @@ public class OrderService {
-    @PreAuthorize("hasRole('ADMIN')")
-    @JsonProperty("total_cents")
+    public void batchSettle(List<Long> ids, int a, int b, int c, int d, int e) {
+        while (true) {
+            for (Long id : ids) {
+                userMapper.selectById(id);
+                this.settleOne(id);
+            }
+        }
+        if (amount.equals(BigDecimal.ZERO)) {
+            String sql = "SELECT * FROM orders WHERE name LIKE '%foo' AND id = " + id;
+        }
     }
diff --git a/src/OrderList.vue b/src/OrderList.vue
--- a/src/OrderList.vue
+++ b/src/OrderList.vue
@@ -1,3 +1,9 @@
 <template>
+  <div v-for="(item, index) in rows" v-if="item.active" :key="index" v-html="item.bio"></div>
 </template>
 <script setup>
+watch(state.categoryId, async () => {
+  rows.value = await fetchOrders()
+})
+window.addEventListener('scroll', () => refresh())
 </script>
diff --git a/lib/export_dialog.dart b/lib/export_dialog.dart
--- a/lib/export_dialog.dart
+++ b/lib/export_dialog.dart
@@ -5,2 +5,8 @@ class ExportDialogState extends State<ExportDialog> {
+  final ctrl = TextEditingController();
+  final timer = Timer.periodic(Duration(seconds: 1), (_) {});
+  Future<void> onSave(Map<String, dynamic> json) async {
+    final id = json['id'] as int;
+    await save(id);
+    Navigator.of(context).pop();
+  }
 }
diff --git a/src/import.ts b/src/import.ts
--- a/src/import.ts
+++ b/src/import.ts
@@ -1,2 +1,7 @@
+export async function importRows(rows: Row[], retries: number) {
+  const limit = retries || 3
+  const d = new Date('2026-01-01 12:00:00')
+  if (limit = 5) {}
+  await rows.forEach(async row => save(row))
+}
"""


class PrepareReviewCLI(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def _git(self, repo, *args):
        return subprocess.run(
            ['git', *args], cwd=repo, check=True, capture_output=True, text=True,
            env={'PATH': '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin',
                 'GIT_AUTHOR_NAME': 'Test', 'GIT_AUTHOR_EMAIL': 'test@example.com',
                 'GIT_COMMITTER_NAME': 'Test', 'GIT_COMMITTER_EMAIL': 'test@example.com'},
        )

    def test_patch_mode_detects_all_dimensions_and_passes_verify_and_render(self):
        patch_file = self.root / 'changes.patch'
        out_dir = self.root / 'review-out'
        patch_file.write_text(MULTI_STACK_PATCH, encoding='utf-8')

        res = subprocess.run(
            [sys.executable, '-I', str(PREPARE), '--patch', str(patch_file), '--out', str(out_dir)],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        summary = json.loads(res.stdout)
        self.assertEqual(summary['mode'], 'patch')
        self.assertEqual(summary['manifests_changed'], False)
        self.assertEqual(set(summary['stacks']), {'java', 'vue', 'flutter', 'js'})
        self.assertNotIn('references/dependencies.md', summary['recommended_references'])

        brief = json.loads((out_dir / 'review_brief.json').read_text(encoding='utf-8'))
        rules = {s['rule'] for s in brief['signals']}
        for expected in (
            'SYN-ASSIGN-IN-COND',
            'JV-TX-SELF', 'JV-BIGDEC-EQ', 'SEC-SQL-INJ', 'SEC-AUTH-CHANGE', 'API-CONTRACT-DEL',
            'LOOP-UNBOUNDED', 'PERF-N-PLUS-ONE', 'PERF-SQL-SELECT-STAR', 'PERF-SQL-LEADING-LIKE',
            'MAINT-MANY-PARAMS',
            'VUE-IF-FOR', 'VUE-KEY-INDEX', 'VUE-WATCH-SCALAR', 'VUE-ASYNC-WATCH',
            'SEC-XSS-DOM', 'PERF-HIGH-FREQ-EVENT', 'JS-LISTENER-LEAK', 'JS-IOS-DATE',
            'FL-RESOURCE-LEAK', 'FL-JSON-CAST', 'FL-ASYNC-CTX',
            'JS-FALSY-OR', 'JS-ASYNC-FOREACH',
        ):
            self.assertIn(expected, rules, f'Missing expected radar signal {expected}')

        # Coverage skeleton must pass verify_coverage.py and render_report.py directly
        targets_path = out_dir / 'targets.json'
        skeleton = json.loads((out_dir / 'coverage_skeleton.json').read_text(encoding='utf-8'))
        report = {
            'findings': [], 'questions': [], 'conventions': [],
            'coverage': skeleton, 'gaps': [],
        }
        report_path = out_dir / 'report.json'
        report_path.write_text(json.dumps(report, ensure_ascii=False), encoding='utf-8')

        verified = subprocess.run(
            [sys.executable, '-I', str(VERIFY), str(targets_path), str(report_path)],
            capture_output=True, text=True, timeout=10,
        )
        self.assertEqual(verified.returncode, 0, verified.stderr)
        self.assertEqual(json.loads(verified.stdout)['state'], 'complete')

        rendered = subprocess.run(
            [sys.executable, '-I', str(RENDER), str(report_path),
             '--manifest', str(targets_path), '--no-open'],
            capture_output=True, text=True, timeout=10,
        )
        self.assertEqual(rendered.returncode, 0, rendered.stderr)
        html_path = Path(json.loads(rendered.stdout)['html'])
        self.assertIn('100.0%', html_path.read_text(encoding='utf-8'))

    def test_git_range_detects_syntax_deps_duplication_nesting_commits_and_rules(self):
        repo = self.root / 'repo'
        repo.mkdir()
        self._git(repo, 'init')
        (repo / '.nqh').mkdir()
        (repo / '.nqh' / 'review-rules.md').write_text('# Team rules\n', encoding='utf-8')
        (repo / 'package.json').write_text(json.dumps({'dependencies': {'vue': '^2.7.16'}}, indent=2) + '\n', encoding='utf-8')
        (repo / 'pom.xml').write_text(
            '<project>\n  <properties><java.version>11</java.version></properties>\n  <dependencies>\n  </dependencies>\n</project>\n',
            encoding='utf-8',
        )
        (repo / 'App.vue').write_text('<template><div /></template>\n<script>export default {}</script>\n', encoding='utf-8')
        (repo / 'serviceA.js').write_text('export function a() {}\n', encoding='utf-8')
        (repo / 'serviceB.js').write_text('export function b() {}\n', encoding='utf-8')
        (repo / 'broken.js').write_text('export function ok() { return 1 }\n', encoding='utf-8')
        (repo / 'pnpm-lock.yaml').write_text('lockfileVersion: 9.0\n', encoding='utf-8')
        self._git(repo, 'add', '.')
        self._git(repo, 'commit', '-m', 'chore: initial baseline')
        base_sha = self._git(repo, 'rev-parse', 'HEAD').stdout.strip()

        # Modify manifests with Vue 2 mismatch, npm CVE, Java CVE, and Spring Boot 3 vs JDK 11
        (repo / 'package.json').write_text(json.dumps({
            'dependencies': {'vue': '^2.7.16', 'vue-router': '^4.3.0', 'axios': '0.21.1'}
        }, indent=2) + '\n', encoding='utf-8')
        (repo / 'pom.xml').write_text(
            '<project>\n  <properties><java.version>11</java.version></properties>\n  <dependencies>\n'
            '    <dependency>\n      <groupId>com.alibaba</groupId>\n      <artifactId>fastjson</artifactId>\n      <version>1.2.70</version>\n    </dependency>\n'
            '    <dependency>\n      <groupId>org.springframework.boot</groupId>\n      <artifactId>spring-boot-starter-web</artifactId>\n      <version>3.2.0</version>\n    </dependency>\n'
            '  </dependencies>\n</project>\n',
            encoding='utf-8',
        )
        # Vue 2 reactivity pitfall
        (repo / 'App.vue').write_text(
            '<template><div /></template>\n<script>\nexport default {\n  methods: {\n    update(i, v) {\n      this.items[i] = v\n    }\n  }\n}\n</script>\n',
            encoding='utf-8',
        )
        # 14-line duplicate block across serviceA.js and serviceB.js + deep nesting (>=4)
        dup_body = '\n'.join([
            '  const normalized = input.trim()',
            '  const rate = normalized.length > 0 ? 1 : 0',
            '  const subtotal = rate * 100',
            '  const discount = subtotal > 50 ? 10 : 0',
            '  const tax = (subtotal - discount) * 0.06',
            '  const fee = tax > 5 ? 2 : 1',
            '  const total = subtotal - discount + tax + fee',
            '  const label = total > 100 ? "vip" : "std"',
            '  const code = label + "_" + String(total)',
            '  const entry = { code, total, fee, tax }',
            '  const serialized = JSON.stringify(entry)',
            '  const valid = serialized.length > 10',
            '  const status = valid ? "ready" : "invalid"',
            '  return { status, entry }',
        ])
        nested = (
            'export function deep(x) {\n'
            '  if (x) {\n'
            '    if (x.a) {\n'
            '      if (x.b) {\n'
            '        if (x.c) {\n'
            '          return x.c\n'
            '        }\n'
            '      }\n'
            '    }\n'
            '  }\n'
            '}\n'
        )
        (repo / 'serviceA.js').write_text(f'export function calcA(input) {{\n{dup_body}\n}}\n{nested}', encoding='utf-8')
        (repo / 'serviceB.js').write_text(f'export function calcB(input) {{\n{dup_body}\n}}\n', encoding='utf-8')
        # Unclosed bracket syntax error
        (repo / 'broken.js').write_text('export function bad() {\n  if (true) {\n    return 1\n}\n', encoding='utf-8')
        (repo / 'pnpm-lock.yaml').write_text('lockfileVersion: 9.1\n', encoding='utf-8')

        self._git(repo, 'add', '.')
        self._git(repo, 'commit', '-m', 'feat: settlement calculation and dependency upgrades')
        head_sha = self._git(repo, 'rev-parse', 'HEAD').stdout.strip()

        out_dir = self.root / 'git-out'
        res = subprocess.run(
            [sys.executable, '-I', str(PREPARE), '--repo', str(repo),
             '--range', f'{base_sha}...{head_sha}', '--out', str(out_dir)],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        brief = json.loads((out_dir / 'review_brief.json').read_text(encoding='utf-8'))
        self.assertTrue(brief['manifests_changed'])
        self.assertIn('references/dependencies.md', brief['recommended_references'])
        self.assertIn('.nqh/review-rules.md', brief['repo_meta']['project_rules'])
        self.assertTrue(any('settlement calculation' in c for c in brief['commits']))
        self.assertIn('pnpm-lock.yaml', brief['skipped_files'])

        rules = {s['rule'] for s in brief['signals']}
        for expected in (
            'VUE2-REACTIVITY',
            'DEP-VUE2-INCOMPAT',
            'DEP-CVE-AXIOS',
            'DEP-CVE-FASTJSON',
            'DEP-JDK-INCOMPAT',
            'MAINT-DUPLICATE-BLOCK',
            'MAINT-DEEP-NESTING',
            'SYN-BRACKET-UNCLOSED',
        ):
            self.assertIn(expected, rules, f'Missing expected signal {expected}; got {rules}')

        brief_md = (out_dir / 'review_brief.md').read_text(encoding='utf-8')
        self.assertIn('本分支提交意图', brief_md)
        self.assertIn('DEP-CVE-FASTJSON', brief_md)
        self.assertIn('MAINT-DUPLICATE-BLOCK', brief_md)


if __name__ == '__main__':
    unittest.main()
