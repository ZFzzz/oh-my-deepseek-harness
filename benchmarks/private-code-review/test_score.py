"""Scorer unit/integration tests use invented submissions, never empirical agent runs."""
import copy
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import score as s


def blank():
    return dict(findings=[], questions=[], conventions=[], coverage=dict(mode="patch", target="fixture", state="complete", reviewed=[], skipped=[]), gaps=[])


def finding(line=1, side='new'):
    return dict(path='p.js', line=line, side=side, severity='P2', title='Example', trigger='When called',
                impact='Unexpected value', evidence='Expression changed', verification='source')


class Corpus(unittest.TestCase):
    def test_distribution_rubrics_coordinates_and_public_files(self):
        cases = s.catalog(s.ROOT)
        self.assertEqual({p.name for p in (s.ROOT/'inputs').iterdir()}, set(cases))
        self.assertEqual({p.stem for p in (s.ROOT/'private/keys').glob('*.json')}, set(cases))
        counts, prompts = Counter(), set()
        for i, row in cases.items():
            self.assertEqual(set(row), {'id','host','split'})
            d = s.ROOT/'inputs'/i
            self.assertEqual({p.name for p in d.iterdir()}, {'prompt.md','change.diff','context'})
            self.assertEqual({p.name for p in (d/'context').iterdir()}, {'brief.md','base'})
            prompts.add((d/'prompt.md').read_bytes())
            key = s.load(s.ROOT/'private/keys'/f'{i}.json')
            coords = s.coordinates((d/'change.diff').read_text())
            s.validate_key(key,row,coords)
            counts[row['host'],row['split'],key['kind']] += 1
            self.assertEqual({path for path,_,_ in coords}, {p.relative_to(d/'context/base').as_posix()
                             for p in (d/'context/base').rglob('*') if p.is_file()})
        self.assertEqual(len(prompts), 1)
        self.assertEqual(set(counts), {(a,b,c) for a in ('JS','Flutter','Java','cross-host') for b in
                         ('development','holdout') for c in ('defect','insufficient','clean')})

    @unittest.skipUnless(shutil.which('git'), 'optional git executable for patch and history checks')
    def test_patches_apply_and_history_is_traceable_in_checkout(self):
        for i in s.catalog(s.ROOT):
            d = s.ROOT/'inputs'/i
            with tempfile.TemporaryDirectory() as t:
                shutil.copytree(d/'context/base',t,dirs_exist_ok=True)
                subprocess.run(['git','apply','--check',str(d/'change.diff')],cwd=t,check=True,timeout=10)
        history = [k['history'] for path in (s.ROOT/'private/keys').glob('*.json') if (k:=s.load(path)).get('history')]
        self.assertTrue(history)
        for h in history:
            for field in ('path','test'):
                result = subprocess.check_output(['git','diff',h['commit']+'^',h['commit'],'--',':(top)'+h[field]],cwd=s.ROOT,timeout=10)
                self.assertTrue(result.strip())


class Parsing(unittest.TestCase):
    def test_actual_line_numbers_and_distinct_sides_paths_hunks(self):
        coords = s.coordinates('--- a/a\n+++ b/b\n@@ -12,2 +19,2 @@ name\n-old\n+new\n both\n'
                               '@@ -40 +47,0 @@\n-gone\n--- a/c\n+++ b/c\n@@ -0,0 +1 @@\n+++literal\n')
        self.assertEqual(coords,{('a',12,'old'),('b',19,'new'),('a',13,'old'),('b',20,'new'),('a',40,'old'),('c',1,'new')})
        with self.assertRaises(ValueError):
            s.coordinates('--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n')

    def test_report_schema_rejects_missing_fields_and_wrong_types(self):
        valid = dict(blank(),findings=[finding()],questions=[{'path':'p.js','question':'What input type?'}])
        self.assertEqual(s.report(json.dumps(valid)),valid)
        invalid = [[],dict(valid,gaps='unknown'),dict(valid,questions=[{}]),dict(valid,coverage=[None])]
        for k in valid:
            invalid.append({name:v for name,v in valid.items() if name!=k})
        for k in valid['findings'][0]:
            invalid.append(dict(valid,findings=[{name:v for name,v in finding().items() if name!=k}]))
        for k,v in [('line',True),('line',0),('side','context'),('severity','P4'),('impact',' ')]:
            invalid.append(dict(valid,findings=[dict(finding(), **{k:v})]))
        for bad in invalid:
            with self.assertRaises(ValueError):
                s.report(json.dumps(bad))
        with self.assertRaises(ValueError):
            s.parse('{"gaps":[],"gaps":[]}')

    def test_optional_change_and_fix_keep_older_reports_and_validate_all_opinions(self):
        opinions = {
            'findings': finding(),
            'questions': {'path': 'p.js', 'question': 'What input type?'},
            'conventions': {'path': 'p.js', 'line': 1, 'rule': 'Return types', 'source': 'REVIEW.md',
                            'deviation': 'Caller must convert the result'},
        }
        change = '```diff\n@@ -1 +1 @@\n-return 1\n+return "1"\n```'
        for kind, opinion in opinions.items():
            for item in (opinion, dict(opinion, change=change, fix='Return a number.')):
                report = dict(blank(), **{kind: [item]})
                self.assertEqual(s.report(json.dumps(report)), report)
            for field in ('change', 'fix'):
                for value in ('  ', None, []):
                    with self.subTest(kind=kind, field=field, value=value), self.assertRaisesRegex(ValueError, f'invalid {field}'):
                        item = dict(opinion, **{field: value})
                        s.report(json.dumps(dict(blank(), **{kind: [item]})))

    def test_patch_coverage_requires_each_change_once_on_its_actual_side(self):
        diff = '--- a/p.js\n+++ b/p.js\n@@ -10,2 +10,2 @@\n same\n-old\n+new\n'
        targets = s.coordinates(diff, changed_only=True)
        self.assertEqual(targets, {('p.js', 11, 'old'), ('p.js', 11, 'new')})
        old = {'path': 'p.js', 'side': 'old', 'from': 11, 'to': 11, 'status': 'reviewed', 'note': 'Checked old branch'}
        new = dict(old, side='new', note='Checked new branch')
        pending = dict(new, status='read_only', note='Caller not supplied')
        s.validate_patch_coverage(dict(state='complete', lines=[old, new]), targets)
        s.validate_patch_coverage(dict(state='partial', lines=[old, pending]), targets)
        for entries in ([old], [old, old], [old, dict(new, **{'from': 10, 'to': 10})], [old, pending]):
            with self.assertRaises(ValueError):
                s.validate_patch_coverage(dict(state='complete', lines=entries), targets)


class Flow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name); self.bank = self.tmp/'bank'
        self.cases = [dict(id=i,host='unit',split='dev') for i in ('a','b')]
        (self.bank/'private/keys').mkdir(parents=True)
        s.save(self.bank/'cases.json', self.cases)
        for c in self.cases:
            i=c['id']; d=self.bank/'inputs'/i; d.mkdir(parents=True)
            (d/'prompt.md').write_text('Review.\n'); (d/'change.diff').write_text('--- a/p.js\n+++ b/p.js\n@@ -1 +1 @@\n-1\n+2\n')
            key=dict(c,kind='defect' if i=='a' else 'insufficient',rationale='Test only.', findings=[])
            if i=='a': key['findings'].append(dict(id='issue',severity='P1',criterion='Independent toy rubric',
                                                   anchors=[dict(path='p.js',line=1,side='new')]))
            s.save(self.bank/'private/keys'/f'{i}.json',key)
        self.pre=SimpleNamespace(baseline=self.tmp/'baseline',skill=self.tmp/'skill',out=self.tmp/'batch',split='dev',ids=None)
        self.sc=SimpleNamespace(batch=self.pre.out)

    def capture(self, arm, i, raw, ms=None, tokens=None, control='same', treatment=None):
        p=self.tmp/'raw';p.write_text(raw)
        args=SimpleNamespace(input=self.bank/'inputs'/i,id=i,arm=arm,run=self.tmp/arm,control=control,
                             treatment=treatment or arm,elapsed_ms=ms,tokens=tokens,report=p)
        s.record(self.bank,args)

    def fill(self):
        # Intentionally invented predictions on an entirely separate two-case bank.
        self.capture('baseline','a',json.dumps(dict(blank(),findings=[finding()])),10,0)
        self.capture('skill','a',json.dumps(dict(blank(),findings=[finding(),finding(),finding(88)])),12,None)
        self.capture('baseline','b','not JSON',None,9)
        self.capture('skill','b',json.dumps(dict(blank(),questions=[{'path':'p.js','question':'Missing premise?'}])),0,4)
        s.prepare(self.bank,self.pre)

    def test_rejects_credit_for_a_visible_but_unaccepted_anchor(self):
        self.capture('skill', 'a', json.dumps(dict(blank(), findings=[finding(side='old')])))
        capture = s.load(self.tmp/'skill/a.json')
        item = s.inspect_run(self.bank, self.cases[0], 'skill', capture)
        candidate, = item['candidates']
        self.assertTrue(candidate['on_diff'])
        self.assertEqual(candidate['anchor_ids'], [])
        ballot = dict(reviewed=True, question_index=None, decisions=[dict(
            index=0, match='issue', reason='Causal account is right but location is on the wrong side')])
        with self.assertRaisesRegex(ValueError, 'rubric anchor'):
            s.grade(item, ballot)

    def test_blind_judge_receives_incomplete_line_ledger_as_invalid(self):
        report = blank()
        report['coverage']['lines'] = []
        self.capture('skill', 'a', json.dumps(report))
        data = s.load(self.tmp/'skill/a.json')
        self.assertIn('missing or off-target coverage lines',
                      s.inspect_run(self.bank, self.cases[0], 'skill', data)['invalid'])

    def test_pairing_blinding_semantics_metrics_unknown_and_cli(self):
        self.fill(); b=self.pre.out; packet=s.load(b/'judge.json'); ballots=s.load(b/'ballot.json')
        for token,item in packet.items():
            self.assertNotIn('arm',item);self.assertNotIn('tokens',item);self.assertNotIn('control',item)
            ballot=ballots[token];ballot['reviewed']=True
            for dec in ballot['decisions']:
                dec['reason']='Unrelated claim, duplicate, or off-diff coordinate'
            if len(ballot['decisions'])==3:
                ballot['decisions'][0].update(match='issue',reason='Reviewer accepted causal account')
                self.assertFalse(item['candidates'][2]['on_diff'])
            if item['case']=='b' and item['report']:
                ballot['question_index']=0
        (b/'ballot.json').write_text(json.dumps(ballots))
        result=subprocess.run([sys.executable,str(s.ROOT/'score.py'),'--bank',str(self.bank),'score','--batch',str(b)],
                              timeout=10,capture_output=True,check=True)
        out=json.loads(result.stdout); o=out['overall']; self.assertEqual(o,out['by_host']['unit'])
        self.assertEqual((o['baseline']['tp'],o['baseline']['fp'],o['baseline']['high_fn'],o['baseline']['invalid_reports']),(0,1,1,1))
        self.assertEqual((o['skill']['tp'],o['skill']['fp'],o['skill']['fn'],o['skill']['high_undertriage'],o['skill']['answered_question']),(1,2,0,1,1))
        self.assertEqual(o['skill_minus_baseline']['high_fn'],-1)
        self.assertEqual(o['skill_minus_baseline']['elapsed_ms'],dict(known_pairs=1,unknown_pairs=1,known_pair_sum=2,total=None))
        self.assertEqual(o['skill_minus_baseline']['tokens']['known_pair_sum'],-5)
        self.assertEqual(o['baseline']['tokens']['total'],9)
        self.assertIsNone(o['skill']['tokens']['total'])

    def test_rejects_invalid_credit_and_unfinished_ballots(self):
        self.fill(); b=self.pre.out; packet=s.load(b/'judge.json'); ballots=s.load(b/'ballot.json')
        with self.assertRaisesRegex(ValueError,'not reviewed'): s.score(self.bank,self.sc)
        token=next(t for t,x in packet.items() if len(x['candidates'])==3); item=packet[token]; base=ballots[token]
        base['reviewed']=True
        for dec in base['decisions']: dec['reason']='reviewed'
        for indices in ([0,1],[2]):
            invalid=copy.deepcopy(base)
            for i in indices: invalid['decisions'][i]['match']='issue'
            with self.assertRaises(ValueError): s.grade(item,invalid)
        with self.assertRaises(ValueError): s.grade(item,dict(base,decisions=[]))
        with self.assertRaises(ValueError): s.grade(item,dict(base,question_index=0))
        packet[token]['report']['coverage']=['tampered'];(b/'judge.json').write_text(json.dumps(packet))
        for ballot in ballots.values():
            ballot['reviewed']=True
            for dec in ballot['decisions']: dec['reason']='reviewed'
        (b/'ballot.json').write_text(json.dumps(ballots))
        with self.assertRaisesRegex(ValueError,'changed'): s.score(self.bank,self.sc)

    def test_requires_complete_controlled_pairs_and_no_overwrite(self):
        self.pre.ids=['a'];raw=json.dumps(blank());self.capture('baseline','a',raw)
        with self.assertRaises(FileExistsError): self.capture('baseline','a',raw)
        with self.assertRaises(FileNotFoundError): s.prepare(self.bank,self.pre)
        self.capture('skill','a',raw,control='other')
        with self.assertRaisesRegex(ValueError,'control'): s.prepare(self.bank,self.pre)
        self.pre.ids=['outside']
        with self.assertRaisesRegex(ValueError,'wrong-split'): s.prepare(self.bank,self.pre)
        self.pre.ids=['a'];(self.bank/'inputs/a/prompt.md').write_text('mutated')
        with self.assertRaisesRegex(ValueError,'input mismatch'): s.prepare(self.bank,self.pre)
        self.assertFalse(self.pre.out.exists())


if __name__=='__main__': unittest.main()
