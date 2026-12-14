#!/usr/bin/env python3
"""Offline, paired evaluation of independently collected code-review reports."""
import argparse
import hashlib
import json
import random
import re
import secrets
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SKILL_SCRIPTS = ROOT.parents[1] / 'standalone-skills/private-code-review/scripts'
sys.path.insert(0, str(SKILL_SCRIPTS))
from verify_coverage import reconcile

LEVELS = ('P0', 'P1', 'P2', 'P3')
HIGH = LEVELS[:2]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def parse(raw):
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), 'duplicate JSON key')
        return obj
    return json.loads(raw, object_pairs_hook=unique,
                      parse_constant=lambda _: require(False, 'non-finite JSON number'))


def load(path):
    return parse(path.read_text(encoding='utf-8'))


def save(path, data):
    with path.open('x', encoding='utf-8') as out:
        json.dump(data, out, ensure_ascii=False, indent=2, allow_nan=False)
        out.write('\n')


def digest(path):
    """Bind relative names and exact bytes, including the prompt and context."""
    h = hashlib.sha256()
    for p in sorted(path.rglob('*')):
        require(not p.is_symlink(), f'unexpected symlink: {p}')
        if p.is_file():
            for chunk in (p.relative_to(path).as_posix().encode(), p.read_bytes()):
                h.update(len(chunk).to_bytes(8, 'big') + chunk)
    return h.hexdigest()


def coordinates(diff, *, changed_only=False):
    """Read ordinary unified diffs, optionally omitting unchanged context lines."""
    coords = set()
    left = right = None
    remain = [0, 0]
    for row in diff.splitlines():
        if row == r'\ No newline at end of file':
            continue
        if any(remain):
            require(row and row[0] in ' +-', 'bad hunk body')
            if row[0] in ' -':
                if not changed_only or row[0] == '-':
                    coords.add((left, old, 'old'))
                old += 1
                remain[0] -= 1
            if row[0] in ' +':
                if not changed_only or row[0] == '+':
                    coords.add((right, new, 'new'))
                new += 1
                remain[1] -= 1
            require(min(remain) >= 0, 'hunk exceeds declared length')
        elif row.startswith('--- '):
            left = row[4:].split('\t')[0].removeprefix('a/')
        elif row.startswith('+++ '):
            right = row[4:].split('\t')[0].removeprefix('b/')
        elif row.startswith('@@'):
            m = re.match(r'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@', row)
            require(m and left and right, 'bad hunk header')
            old, oc, new, nc = m.groups()
            old, new = int(old), int(new)
            remain = [int(oc or '1'), int(nc or '1')]
    require(not any(remain) and coords, 'empty or incomplete patch')
    return coords


def point(item):
    return item['path'], item['line'], item['side']


def string(s):
    return isinstance(s, str) and bool(s.strip())


def natural(n):
    return type(n) is int and n >= 0


def report(raw):
    r = parse(raw)
    require(isinstance(r, dict) and set(r) == {'findings', 'questions', 'conventions', 'coverage', 'gaps'},
            'report must contain precisely the five report fields')
    for key in ('findings', 'questions', 'conventions', 'gaps'):
        require(isinstance(r[key], list), f'{key} must be an array')
    for f in r['findings']:
        require(isinstance(f, dict) and all(string(f.get(k)) for k in
                ('path', 'title', 'trigger', 'impact', 'evidence')), 'incomplete finding')
        require(natural(f.get('line')) and f['line'] > 0 and f.get('side') in ('old', 'new')
                and f.get('severity') in LEVELS and f.get('verification') in ('source', 'observed'),
                'invalid finding line, side, severity or verification')
    for q in r['questions']:
        require(isinstance(q, dict) and all(string(q.get(k)) for k in ('path', 'question')), 'invalid question')
    for convention in r['conventions']:
        require(isinstance(convention, dict) and all(string(convention.get(k)) for k in
                ('path', 'rule', 'source', 'deviation')) and type(convention.get('line')) is int
                and convention['line'] > 0, 'invalid convention')
    for kind in ('findings', 'questions', 'conventions'):
        for item in r[kind]:
            for field in ('change', 'fix'):
                require(field not in item or string(item[field]), f'invalid {field}')
    coverage = r['coverage']
    require(isinstance(coverage, dict) and coverage.get('mode') in
            ('workspace', 'staged', 'commit', 'range', 'patch', 'module') and string(coverage.get('target'))
            and coverage.get('state') in ('complete', 'partial', 'stale', 'unavailable')
            and all(isinstance(coverage.get(k), list) and all(map(string, coverage[k]))
                    for k in ('reviewed', 'skipped')), 'invalid coverage')
    require(all(map(string, r['gaps'])), 'gaps must contain strings')
    return r


def validate_patch_coverage(coverage, targets):
    """Check declared line coverage against the visible benchmark patch."""
    if 'lines' not in coverage:  # Older submissions have file-level coverage only.
        return
    reconcile(coverage, ((path, side, line, line) for path, line, side in targets))


def catalog(bank):
    rows = load(bank/'cases.json')
    require(isinstance(rows, list) and rows, 'empty catalog')
    cases = {r['id']: r for r in rows}
    require(len(cases) == len(rows) and all(re.fullmatch('[A-Za-z0-9_-]+', i) for i in cases), 'invalid case IDs')
    return cases


def validate_key(key, case, coords):
    require(all(case[k] == key[k] for k in ('id', 'host', 'split')), 'key metadata mismatch')
    gold = key['findings']
    require(key['kind'] in ('clean', 'defect', 'insufficient') and string(key['rationale']) and
            (key['kind'] == 'defect') == bool(gold), 'invalid case rubric')
    require(len({g['id'] for g in gold}) == len(gold), 'duplicate finding IDs in rubric')
    for g in gold:
        require(string(g['id']) and string(g['criterion']) and g['severity'] in LEVELS and g['anchors'] and
                all(point(a) in coords for a in g['anchors']), 'invalid rubric finding')


def record(bank, args):
    require(args.id in catalog(bank), 'unknown case')
    case = bank/'inputs'/args.id
    fingerprint = digest(args.input)
    require(fingerprint == digest(case), 'input differs from frozen case (keep reports outside input)')
    require(string(args.control) and string(args.treatment), 'provide control and treatment identifiers')
    require(all(n is None or natural(n) for n in (args.elapsed_ms, args.tokens)), 'negative usage')
    data = dict(case=args.id, arm=args.arm, control=args.control, treatment=args.treatment,
                input_sha256=fingerprint, elapsed_ms=args.elapsed_ms, tokens=args.tokens,
                raw=args.report.read_bytes().decode('utf-8'))
    args.run.mkdir(parents=True, exist_ok=True)
    save(args.run/f'{args.id}.json', data)


def inspect_run(bank, case, arm, data):
    d = bank/'inputs'/case['id']
    require(data['case'] == case['id'] and data['arm'] == arm and
            data['input_sha256'] == digest(d), 'case, arm or input mismatch')
    require(string(data['control']) and string(data['treatment']) and isinstance(data['raw'], str) and
            all(data[k] is None or natural(data[k]) for k in ('elapsed_ms', 'tokens')), 'invalid capture metadata')
    diff = (d/'change.diff').read_text(encoding='utf-8')
    coords = coordinates(diff)
    key = load(bank/'private/keys'/f"{case['id']}.json")
    validate_key(key, case, coords)
    try:
        r = report(data['raw'])
        validate_patch_coverage(r['coverage'], coordinates(diff, changed_only=True))
    except ValueError as exc:
        return dict(case=case['id'], rubric=key, report=None, invalid=str(exc), candidates=[])
    return dict(case=case['id'], rubric=key, report=r, invalid=None,
                candidates=[dict(index=i, on_diff=point(f) in coords,
                                 anchor_ids=[g['id'] for g in key['findings'] if any(point(f) == point(a) for a in g['anchors'])])
                            for i, f in enumerate(r['findings'])])


def prepare(bank, args):
    cases = catalog(bank)
    selected = [c for c in cases.values() if c['split'] == args.split]
    if args.ids:
        wanted = set(args.ids)
        selected = [c for c in selected if c['id'] in wanted]
        require(len(selected) == len(wanted) == len(args.ids), 'unknown, duplicate or wrong-split ID')
    require(selected, 'no selected cases')
    sealed, packet, ballots = {}, {}, {}
    rows = [(c, a, p) for c in selected for a, p in [('baseline', args.baseline), ('skill', args.skill)]]
    random.SystemRandom().shuffle(rows)
    controls, treatments, prompts = set(), {}, set()
    for case, arm, run in rows:
        data = load(run/f"{case['id']}.json")
        controls.add(data['control'])
        treatments.setdefault(arm, set()).add(data['treatment'])
        prompts.add((bank/'inputs'/case['id']/'prompt.md').read_bytes())
        token = secrets.token_hex(12)
        item = inspect_run(bank, case, arm, data)
        sealed[token] = data
        packet[token] = item
        ballots[token] = dict(decisions=[dict(index=c['index'], match=None, reason='') for c in item['candidates']],
                              # Set to a question index when its text resolves the rubric's missing premise.
                              question_index=None, reviewed=False)
    require(len(controls) == len(prompts) == 1, 'control settings or prompt differ')
    require(all(len(v) == 1 for v in treatments.values()) and treatments['baseline'] != treatments['skill'],
            'treatments must be stable within and distinct between arms')
    args.out.mkdir(parents=True, exist_ok=False)
    save(args.out/'sealed.json', sealed)
    save(args.out/'judge.json', packet)
    save(args.out/'ballot.json', ballots)


def grade(item, ballot):
    require(ballot.get('reviewed') is True, 'ballot not reviewed')
    key, r = item['rubric'], item['report']
    gold = {g['id']: g for g in key['findings']}
    used = set()
    counts = Counter(reports=1, invalid_reports=int(r is None), expected=len(gold), tp=0, fp=0,
                     high_fn=0, high_undertriage=0, needs_question=int(key['kind']=='insufficient'), answered_question=0)
    decisions = ballot['decisions']
    require(isinstance(decisions, list) and len(decisions) == len(item['candidates']), 'incomplete finding decisions')
    for c, decision in zip(item['candidates'], decisions):
        i, match = c['index'], decision['match']
        require(type(decision['index']) is int and decision['index'] == i and string(decision['reason']),
                'finding decision needs matching index and explanation')
        if match is None:
            counts['fp'] += 1
            continue
        require(match in c['anchor_ids'], 'finding does not match a rubric anchor')
        require(match not in used, 'repeated credit')
        used.add(match)
        counts['tp'] += 1
        if gold[match]['severity'] in HIGH and r['findings'][i]['severity'] not in HIGH:
            counts['high_undertriage'] += 1
    counts['fn'] = len(gold) - len(used)
    counts['high_fn'] = sum(g['severity'] in HIGH and k not in used for k, g in gold.items())
    qi = ballot['question_index']
    if qi is not None:
        require(counts['needs_question'] and r and natural(qi) and qi < len(r['questions']), 'invalid credited question')
        counts['answered_question'] = 1
    return dict(counts)


def summary(rows):
    totals = {}
    for arm in ('baseline', 'skill'):
        metrics = Counter()
        for row in rows:
            metrics.update(row[arm]['counts'])
        totals[arm] = dict(metrics)
        for k in ('tokens', 'elapsed_ms'):
            values = [row[arm][k] for row in rows if row[arm][k] is not None]
            totals[arm][k] = dict(known=len(values), unknown=len(rows)-len(values),
                                  known_sum=sum(values) if values else None,
                                  total=sum(values) if len(values)==len(rows) else None)
    delta = {k: totals['skill'][k]-v for k,v in totals['baseline'].items() if type(v) is int}
    for k in ('tokens', 'elapsed_ms'):
        pairs = [row['skill'][k]-row['baseline'][k] for row in rows if all(row[a][k] is not None for a in totals)]
        delta[k] = dict(known_pairs=len(pairs), unknown_pairs=len(rows)-len(pairs),
                        known_pair_sum=sum(pairs) if pairs else None, total=sum(pairs) if len(rows)==len(pairs) else None)
    return dict(**totals, skill_minus_baseline=delta)


def score(bank, args):
    sealed, packet, ballots = (load(args.batch/n) for n in ('sealed.json','judge.json','ballot.json'))
    require(sealed and sealed.keys() == packet.keys() == ballots.keys(), 'missing or extra ballot/report')
    cases, rows = catalog(bank), {}
    for token, data in sealed.items():
        case = cases[data['case']]
        arm = data['arm']
        item = inspect_run(bank, case, arm, data)
        require(item == packet[token], 'judge packet or frozen inputs have changed')
        row = rows.setdefault(case['id'], dict(case=case['id'], split=case['split'], host=case['host']))
        require(arm in ('baseline', 'skill') and arm not in row, 'invalid pair')
        row[arm] = dict(counts=grade(item, ballots[token]), tokens=data['tokens'], elapsed_ms=data['elapsed_ms'])
    rows = sorted(rows.values(), key=lambda row: row['case'])
    require(all('baseline' in row and 'skill' in row for row in rows), 'missing pair')
    return dict(cases=rows, overall=summary(rows), by_host={host:summary([r for r in rows if r['host']==host])
                for host in sorted({r['host'] for r in rows})})


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--bank', type=Path, default=ROOT)
    sub = p.add_subparsers(dest='action', required=True)
    rec = sub.add_parser('record', help='capture one independently collected UTF-8 report')
    for flag in ('input', 'run', 'report'):
        rec.add_argument('--'+flag, type=Path, required=True)
    for flag in ('id','control','treatment'):
        rec.add_argument('--'+flag, required=True)
    rec.add_argument('--arm', choices=['baseline','skill'], required=True)
    for flag in ('elapsed-ms','tokens'):
        rec.add_argument('--'+flag, type=int)
    pre = sub.add_parser('prepare', help='prepare an anonymous human judging packet')
    for flag in ('baseline','skill','out'):
        pre.add_argument('--'+flag, type=Path, required=True)
    pre.add_argument('--split', required=True)
    pre.add_argument('--ids', nargs='+')
    sc = sub.add_parser('score', help='aggregate a completed ballot')
    sc.add_argument('--batch', type=Path, required=True)
    args=p.parse_args()
    try:
        if args.action == 'score':
            print(json.dumps(score(args.bank,args), ensure_ascii=False, indent=2))
        elif args.action == 'record':
            record(args.bank,args)
        else:
            prepare(args.bank,args)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        p.exit(2, f'{args.action}: {exc}\n')


if __name__ == '__main__':
    main()
