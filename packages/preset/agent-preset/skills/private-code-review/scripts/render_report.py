"""Render a local review report as a self-contained HTML document and open it."""

import argparse
from collections import Counter, defaultdict
from datetime import datetime
from html import escape
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from string import Template

# Isolated Python does not add the script directory to sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify_coverage import verify


STATUSES = {"reviewed": "已审", "read_only": "仅读", "unreviewed": "未审"}
STATES = {"complete": "覆盖完整", "partial": "覆盖未完成", "stale": "快照已变化", "unavailable": "无可审目标"}
MODES = {"workspace": "工作区", "staged": "暂存区", "commit": "提交", "range": "分支差异", "patch": "补丁", "module": "模块全文"}


FENCE_RE = re.compile(r'(?m)^(?:```|~~~)([^\n]*)\n(.*?)^(?:```|~~~)[ \t]*(?:\n|$)', re.S)


def validate_report(report):
    """Validate report.json structure with clear error messages while staying backwards-compatible."""
    if not isinstance(report, dict):
        raise ValueError('report root must be a JSON object')
    for key in ('findings', 'questions', 'conventions', 'gaps'):
        if not isinstance(report.get(key), list):
            raise ValueError(f'missing or invalid `{key}` array')
    coverage = report.get('coverage')
    if not isinstance(coverage, dict):
        raise ValueError('missing or invalid `coverage` object')
    if coverage.get('mode') not in MODES:
        raise ValueError(f'invalid coverage.mode: {coverage.get("mode")!r}')
    if not isinstance(coverage.get('target'), str) or not coverage['target'].strip():
        raise ValueError('missing or invalid coverage.target')
    for key in ('reviewed', 'skipped', 'lines'):
        if not isinstance(coverage.get(key), list):
            raise ValueError(f'missing or invalid coverage.{key} array')
    for idx, finding in enumerate(report['findings']):
        if not isinstance(finding, dict):
            raise ValueError(f'findings[{idx}] must be an object')
        if not isinstance(finding.get('path'), str) or not finding['path'].strip():
            raise ValueError(f'findings[{idx}]: missing path')
        if type(finding.get('line')) is not int or finding['line'] < 1:
            raise ValueError(f'findings[{idx}]: line must be an integer >= 1')
        if finding.get('side') not in ('old', 'new'):
            raise ValueError(f'findings[{idx}]: invalid side {finding.get("side")!r}')
        if finding.get('severity') not in ('P0', 'P1', 'P2', 'P3'):
            raise ValueError(f'findings[{idx}]: invalid severity {finding.get("severity")!r}')
        if finding.get('verification') not in ('source', 'observed'):
            raise ValueError(f'findings[{idx}]: invalid verification {finding.get("verification")!r}')
        for req in ('title', 'trigger', 'impact', 'evidence'):
            if not isinstance(finding.get(req), str) or not finding[req].strip():
                raise ValueError(f'findings[{idx}]: missing non-empty `{req}`')
        for opt in ('change', 'fix'):
            if opt in finding and not isinstance(finding[opt], str):
                raise ValueError(f'findings[{idx}]: `{opt}` must be a string')
    for idx, item in enumerate(report['conventions']):
        if not isinstance(item, dict):
            raise ValueError(f'conventions[{idx}] must be an object')
        if not isinstance(item.get('path'), str) or not item['path'].strip():
            raise ValueError(f'conventions[{idx}]: missing path')
        if type(item.get('line')) is not int or item['line'] < 1:
            raise ValueError(f'conventions[{idx}]: line must be an integer >= 1')
        for req in ('rule', 'deviation', 'source'):
            if not isinstance(item.get(req), str) or not item[req].strip():
                raise ValueError(f'conventions[{idx}]: missing non-empty `{req}`')
        for opt in ('change', 'fix'):
            if opt in item and not isinstance(item[opt], str):
                raise ValueError(f'conventions[{idx}]: `{opt}` must be a string')
    for idx, item in enumerate(report['questions']):
        if not isinstance(item, dict):
            raise ValueError(f'questions[{idx}] must be an object')
        if not isinstance(item.get('path'), str) or not item['path'].strip():
            raise ValueError(f'questions[{idx}]: missing path')
        if not isinstance(item.get('question'), str) or not item['question'].strip():
            raise ValueError(f'questions[{idx}]: missing non-empty `question`')
        for opt in ('change', 'fix'):
            if opt in item and not isinstance(item[opt], str):
                raise ValueError(f'questions[{idx}]: `{opt}` must be a string')
    for idx, gap in enumerate(report['gaps']):
        if not isinstance(gap, str):
            raise ValueError(f'gaps[{idx}] must be a string')


def extract_copyable_fix(value):
    """Extract fenced code/diff payload from a fix suggestion, or fall back to plain text."""
    if not isinstance(value, str) or not value.strip():
        return None
    blocks = [m.group(2).strip('\n') for m in FENCE_RE.finditer(value) if m.group(2).strip()]
    if blocks:
        return '\n\n'.join(blocks)
    return value.strip()


def rich_text(value):
    """Display plain text and fenced code without interpreting supplied HTML."""
    parts = FENCE_RE.split(value)
    output = []
    for index in range(0, len(parts), 3):
        if parts[index].strip():
            output.append(f'<div class="prose">{escape(parts[index].strip())}</div>')
        if index + 2 < len(parts):
            language, code = parts[index + 1].strip(), parts[index + 2]
            lines = []
            for line in code.splitlines():
                kind = ""
                if language == "diff":
                    if line.startswith("+") and not line.startswith("+++"):
                        kind = "added"
                    elif line.startswith("-") and not line.startswith("---"):
                        kind = "removed"
                    elif line.startswith("@@"):
                        kind = "hunk"
                lines.append(f'<span class="{kind}">{escape(line) or " "}</span>')
            output.append('<pre tabindex="0"><code>' + '\n'.join(lines) + '</code></pre>')
    return ''.join(output)


def field(label, value, copy_text=None):
    if copy_text:
        btn = f'<button type="button" class="copy-btn" data-copy="{escape(copy_text, quote=True)}">复制建议补丁</button>'
        return f'<section class="field"><div class="field-head"><h4>{label}</h4>{btn}</div>{rich_text(value)}</section>'
    return f'<section class="field"><h4>{label}</h4>{rich_text(value)}</section>'


def card(number, kind, title, location, body, badge=''):
    return (f'<details class="issue" data-kind="{kind}"><summary>'
            f'<span class="tag {kind}">{badge or kind}</span><span class="issue-head">'
            f'<span class="issue-title">{escape(title)}</span>'
            f'<span class="location">{escape(location)}</span></span>'
            f'<span class="number">#{number:02d}</span></summary>'
            f'<div class="issue-body">{body}</div></details>')


def issue_cards(report):
    cards = []
    snapshot_note = ('模块单快照：未提供新旧代码对照。' if report['coverage']['mode'] == 'module'
                     else '增量评审：未提供已知的新旧代码对照。')
    for finding in sorted(report['findings'], key=lambda item: item['severity']):
        severity = finding['severity']
        if severity not in ('P0', 'P1', 'P2', 'P3'):
            raise ValueError('invalid finding severity')
        location = f"{finding['path']}:{finding['line']} · {'旧侧' if finding['side'] == 'old' else '新侧'}"
        raw_fix = finding.get('fix')
        body = (field('本次实际变更（旧版 → 新版）', finding.get('change', snapshot_note))
                + field('建议修改（当前 → 建议）', raw_fix or '未提供单独修改建议或待补充验证依据。', copy_text=extract_copyable_fix(raw_fix))
                + field('问题代码与证据', finding['evidence'])
                + field('触发条件与原因', finding['trigger'])
                + field('实际影响与预期', finding['impact'])
                + field('验证依据', {'source': '源码推导', 'observed': '宿主提供的实测'}[finding['verification']]))
        cards.append(card(len(cards) + 1, severity, finding['title'], location, body))
    for item in report['conventions']:
        # Older reports kept the proposed change inside deviation. Preserve that text.
        raw_fix = item.get('fix')
        suggestion = raw_fix if raw_fix else item['deviation']
        body = (field('本次实际变更（旧版 → 新版）', item.get('change', snapshot_note))
                + field('建议修改（当前 → 建议）', suggestion if suggestion else '未提供单独修改建议或待补充验证依据。', copy_text=extract_copyable_fix(raw_fix))
                + field('偏离情况、原因与成本', item['deviation'])
                + field('规则依据', item['source']))
        cards.append(card(len(cards) + 1, 'quality', item['rule'], f"{item['path']}:{item['line']}", body, '工程质量'))
    for item in report['questions']:
        title = item['question'].split('\n', 1)[0]
        if len(title) > 90:
            title = title[:90] + '…'
        raw_fix = item.get('fix')
        body = (field('本次实际变更（旧版 → 新版）', item.get('change', snapshot_note))
                + field('建议修改（当前 → 建议）', raw_fix or '未提供单独修改建议或待补充验证依据。', copy_text=extract_copyable_fix(raw_fix))
                + field('待核对事实与问题', item['question']))
        cards.append(card(len(cards) + 1, 'question', title, item['path'], body, '待确认'))
    return ''.join(cards) or '<p class="empty">在已审范围未发现可证实的问题。</p>'


def build_markdown_summary(report, state, ratio):
    """Build a concise Markdown summary ready to paste into PR comments or chat."""
    coverage = report['coverage']
    sev = Counter(item['severity'] for item in report['findings'])
    ratio_text = f'{ratio:.1f}%' if ratio is not None else '—'
    lines = [
        f"## 代码评审摘要（`{coverage['target']}`）",
        f"- **模式**：{MODES[coverage['mode']]} · **覆盖**：{state}（{ratio_text}）",
        (f"- **统计**：P0 {sev['P0']} / P1 {sev['P1']} / P2 {sev['P2']} / P3 {sev['P3']}"
         f" · 工程质量 {len(report['conventions'])} · 待确认 {len(report['questions'])}"),
    ]
    if report['findings']:
        lines.extend(['', '### 缺陷清单'])
        for item in sorted(report['findings'], key=lambda row: row['severity']):
            impact_line = item['impact'].strip().splitlines()[0] if item['impact'].strip() else ''
            lines.append(f"- **{item['severity']}** `{item['path']}:{item['line']}` {item['title']} — {impact_line}")
    if report['conventions']:
        lines.extend(['', '### 工程质量'])
        for item in report['conventions']:
            lines.append(f"- `{item['path']}:{item['line']}` {item['rule']}")
    if report['questions']:
        lines.extend(['', '### 待确认'])
        for item in report['questions']:
            q_line = item['question'].strip().splitlines()[0]
            lines.append(f"- `{item['path']}` {q_line}")
    if not report['findings'] and not report['conventions'] and not report['questions']:
        lines.append('- 在已审范围未发现可证实的问题。')
    return '\n'.join(lines)


def coverage_files(lines):
    groups = defaultdict(list)
    for entry in lines:
        groups[entry['path']].append(entry)
    sections = []
    for path, entries in sorted(groups.items()):
        counts = Counter()
        rows = []
        for entry in sorted(entries, key=lambda row: (row['side'], row['from'])):
            start, end, status = entry['from'], entry['to'], entry['status']
            counts[status] += end - start + 1
            span = str(start) if start == end else f'{start}–{end}'
            side = '旧' if entry['side'] == 'old' else '新'
            rows.append(f'<tr><td>{side}</td><td>{span}</td><td><span class="status {status}">'
                        f'{STATUSES[status]}</span></td><td>{escape(entry["note"])}</td></tr>')
        totals = ' · '.join(f'{STATUSES[key]} {counts[key]:,}' for key in STATUSES)
        sections.append(f'<details class="file"><summary><span>{escape(path)}</span><small>{totals}</small></summary>'
                        '<div class="table-scroll"><table><thead><tr><th>侧</th><th>行号</th><th>状态</th><th>实际检查 / 缺口</th>'
                        '</tr></thead><tbody>' + ''.join(rows) + '</tbody></table></div></details>')
    return ''.join(sections) or '<p class="empty">未提供逐行明细。</p>'


def render(report, manifest=None):
    """Produce HTML; only independently verified coverage can show a percentage."""
    validate_report(report)
    coverage = report['coverage']
    lines = coverage.get('lines', [])
    if manifest is not None:
        counts = verify(manifest, report)
        total = counts['known_target_lines']
        verified = manifest['exhaustive'] and total > 0 and counts['state'] != 'stale'
        state = STATES[counts['state']]
        ratio = counts['reviewed'] / total * 100 if verified else None
        coverage_note = '目标清单已核对 · 无漏行或重复登记' if manifest['exhaustive'] else '目标清单范围不完整 · 仅统计已知行'
    else:
        counts = Counter()
        for entry in lines:
            counts[entry['status']] += entry['to'] - entry['from'] + 1
        total = sum(counts.values())
        state, ratio = '覆盖未经独立校验', None
        coverage_note = '未提供独立目标清单 · 以下为报告登记行数'
    severity_counts = Counter(item['severity'] for item in report['findings'])
    metrics = []
    for key, label, value in [(key, key, severity_counts[key]) for key in ('P0', 'P1', 'P2', 'P3')] + [
        ('quality', '工程质量', len(report['conventions'])), ('question', '待确认', len(report['questions']))]:
        metrics.append(f'<button class="metric {key}" data-filter="{key}" aria-pressed="false"><span>{label}</span><strong>{value}</strong></button>')
    stats = ''.join(f'<div><span>{label}</span><b>{value:,}</b></div>' for label, value in [
        ('目标行' if manifest and manifest['exhaustive'] else '已登记行', total),
        *((STATUSES[key], counts[key]) for key in STATUSES)])
    bar = ''
    if manifest is not None and total:
        bar = '<div class="bar" aria-hidden="true">' + ''.join(
            f'<span class="{key}" style="flex:{counts[key]}"></span>' for key in STATUSES if counts[key]) + '</div>'
    gaps = ''.join(f'<li>{rich_text(gap)}</li>' for gap in report['gaps']) or '<li>未登记额外限制。</li>'
    file_lists = ''.join(f'<details class="scope-list"><summary>{label}（{len(coverage[key])}）</summary><ul>'
                         + ''.join(f'<li>{escape(path)}</li>' for path in coverage[key]) + '</ul></details>'
                         for key, label in [('reviewed', '已读取文件'), ('skipped', '跳过文件')])
    template = Template(Path(__file__).with_name('report.html').read_text(encoding='utf-8'))
    return template.substitute(mode=MODES[coverage['mode']], target=escape(coverage['target']),
                               state=state, ratio=f'{ratio:.1f}%' if ratio is not None else '—',
                               coverage_note=coverage_note, metrics=''.join(metrics), stats=stats, bar=bar,
                               issues=issue_cards(report), issue_count=sum(severity_counts.values()) + len(report['conventions']) + len(report['questions']),
                               files=coverage_files(lines), gaps=gaps, file_lists=file_lists,
                               markdown_summary=escape(build_markdown_summary(report, state, ratio)))


def open_report(path):
    """Open only the generated local document with the platform file opener."""
    try:
        if sys.platform == 'win32':
            os.startfile(str(path))
        else:
            if sys.platform == 'darwin':
                command = ['open', str(path)]
            elif os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY'):
                command = ['xdg-open', str(path)]
            else:
                return 'unavailable'
            subprocess.run(command, check=True, capture_output=True, timeout=10)
        return 'requested'
    except (OSError, subprocess.SubprocessError):
        return 'failed'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('report', type=Path)
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--output-dir', type=Path, help='Defaults to review-reports beside the input report JSON')
    parser.add_argument('--no-open', action='store_true')
    args = parser.parse_args()
    try:
        report = json.loads(args.report.read_text(encoding='utf-8'))
        manifest = json.loads(args.manifest.read_text(encoding='utf-8')) if args.manifest else None
        html = render(report, manifest)
        output_dir = args.output_dir if args.output_dir is not None else args.report.resolve().parent / 'review-reports'
        output_dir.mkdir(parents=True, exist_ok=True)
        directory = Path(tempfile.mkdtemp(prefix=datetime.now().strftime('review-%Y%m%d-%H%M%S-'), dir=output_dir.resolve()))
        path = directory / 'report.html'
        path.write_text(html, encoding='utf-8')
        print(json.dumps({'html': str(path), 'open': 'disabled' if args.no_open else open_report(path)}, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f'Cannot generate report: {error}\n')


if __name__ == '__main__':
    main()
