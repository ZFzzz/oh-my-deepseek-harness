# Private Code Review Acceptance

English | [中文](README.zh.md)

The 24 cases cover JS, Flutter, Java, and cross-platform interfaces. Each category has a development and a holdout split; each split contains one real defect, one clean change, and one evidence-insufficient case. Cases are original or minimized from historical fixes. Historical references and scoring rationale live under `private/keys/`. Give the evaluated Agent only the matching `inputs/<id>/` and, for the treatment arm, the required Skill. Never expose the answer directory. `cases.json` records each language and split. See the [adoption matrix](METHODS.md) for upstream method selection.

## Project Rule Acceptance

[Rule comparison cases](rule-cases.md) cover reusable-rule applicability and version sources, plus expected findings from new language rules for JS/TS, Java, and Flutter/Dart. Calibrate every new rule with at least one reportable case, one compliant case, and one unrelated change. Evaluate with the same model and settings, recording the conclusion, changed lines, rule basis, and suggested fix for each case. When a rule applies, verify the cited version. When a counterexample disproves a candidate, check whether the report omitted that candidate. Turn known false negatives and false positives into cases first.

## Nous Quest Acceptance

Install the [standalone Skill](../../standalone-skills/private-code-review/SKILL.md) in Nous Quest and configure a verified local or intranet model. Use a synthetic change to verify staged-file access; for example, ask: “Use `private-code-review` to review the staged changes and list defects, questions to confirm, and coverage.” For a comparable blind evaluation, give the same case `prompt.md`, `change.diff`, and `context/` to two fresh sessions. Load the Skill only in the treatment arm; use the same model and settings for both. Ask the Agent to return JSON. Learn the workflow on the development split, then compare results on holdout.

## Custom Host Acceptance

The default host supports local POSIX Python 3. An Agent without a Shell tool can receive the patch and applicable Skill files directly. The standalone host below is launched from the command line, but gives the model no tools. Start a configured OpenAI-compatible model service locally and verify that the endpoint does not relay to or fall back to a public service. The example uses two requests for one comparison. Patches containing `.vue` files also load JS/TS rules and their Vue-specific guidance.

Run from the repository root, replacing the model name and port with your local configuration:

```sh
PCR_MODEL=your-local-model PCR_ENDPOINT=http://127.0.0.1:1234/v1/chat/completions \
  python3 -I benchmarks/private-code-review/offline/host.py \
  --allow-local-model \
  --skill standalone-skills/private-code-review \
  --case benchmarks/private-code-review/inputs/r02 > /tmp/review-r02.json
```

Use `--stdin` instead of `--case` to provide a single patch. For a real internal project, first use synthetic input and verify the connection and result with public network access disabled, then connect real code. Confirm that proxy, service, and host logs are not sent externally. With model retries disabled, a connection error should be reported. Set `PCR_TOKEN` only as required by the local service.

## Blind Evaluation Scoring

1. Copy `inputs/<id>/` as read-only input. Keep the model, version, parameters, budget, patch, and context identical. Use the original task for the control arm and add the Skill to the same task for treatment. Record failures and format errors in both arms.
2. Save the standalone host outputs `baseline.report` and `skill.report` as raw JSON files. Record each arm with `score.py record --id ID --arm ARM --input INPUT_DIR --report REPORT_JSON --run RUN_DIR --control MODEL_SETTINGS_ID --treatment PROMPT_ID`. Both arms must use the same `--control`; use different `--treatment` values, such as `bare` and `private-code-review-v1`. Add `--elapsed-ms` and `--tokens` when measured; otherwise omit them.
3. Generate anonymized scoring material with `score.py prepare --baseline BASELINE_DIR --skill SKILL_DIR --split holdout --out JUDGE_DIR`. Give reviewers only `judge.json` and `ballot.json`; keep `sealed.json` for the scoring program. Use `--ids` to select a small set of cases first.
4. Reviewers judge each finding against its trigger, consequence, and cited code. Set the corresponding finding ID in `decisions[].match` only when the file, line, and old/new side identify an acceptable location for the defect. Leave other opinions as `null` and give a reason. Score each ID only once. For evidence-insufficient cases, fill `question_index` only when a follow-up asks for the key missing fact named by the rubric. Also record whether the fix can be applied directly, whether the same input distinguishes before and after the fix, and whether acceptance states an observable result. Set `reviewed: true` when complete.
5. Summarize detections, missed findings, severe misses, false positives, missing follow-up questions, invalid formats, known elapsed time, and tokens with `score.py score --batch JUDGE_DIR`. Compare results separately for JS, Flutter, Java, and cross-platform cases. Keep per-case decisions for review because the sample is small.

For reports declaring `coverage.lines`, use the [Skill local validator](../../standalone-skills/private-code-review/references/host.md#local-line-coverage-validation) against the patch to detect omissions, duplicates, incorrect line numbers or sides, and unreviewed lines counted as `complete`. Historical evaluation records may omit line-level details. Reviewers verify that each record describes the checks performed.

Without a model, run deterministic checks with `python3 -m unittest discover -s benchmarks/private-code-review`. This validates patches, scoring logic, and formats; it does not measure model review quality.
