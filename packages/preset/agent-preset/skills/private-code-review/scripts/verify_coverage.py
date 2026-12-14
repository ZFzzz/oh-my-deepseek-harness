"""Reconcile a review ledger against independently enumerated snapshot ranges."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re


STATUSES = ("reviewed", "read_only", "unreviewed")
PLACEHOLDER_NOTE_RE = re.compile(
    r"^\s*(?:待填写|待补充|todo\b|tbd\b|placeholder\b|fill\s*in\b|n/?a\s*$)",
    re.IGNORECASE,
)


def parse_range(entry):
    """Return an inclusive range keyed by source file and diff side."""
    if not isinstance(entry, dict):
        raise ValueError("invalid coverage entry")
    path, side = entry.get("path"), entry.get("side")
    start, end = entry.get("from"), entry.get("to")
    if (not isinstance(path, str) or not path.strip() or "\\" in path
            or path[1:2] == ":" or any(part in ("", ".", "..") for part in path.split("/"))
            or side not in ("old", "new")):
        raise ValueError("invalid coverage path or side")
    if type(start) is not int or type(end) is not int or not 1 <= start <= end:
        raise ValueError("invalid coverage range")
    return path, side, start, end


def merge(ranges):
    """Combine adjacent ranges and reject overlapping assignments."""
    merged = []
    for path, side, start, end in sorted(ranges):
        if merged and merged[-1][:2] == (path, side):
            previous_start, previous_end = merged[-1][2:]
            if start <= previous_end:
                raise ValueError(f"duplicate coverage line: {path} {side} {start}")
            if start == previous_end + 1:
                merged[-1] = (path, side, previous_start, end)
                continue
        merged.append((path, side, start, end))
    return merged


def reconcile(coverage, targets):
    """Check the ledger and count each status without expanding individual lines."""
    if not isinstance(coverage, dict) or not isinstance(coverage.get("lines"), list):
        raise ValueError("missing coverage.lines array")
    counts = Counter(dict.fromkeys(STATUSES, 0))
    spans = []
    for entry in coverage["lines"]:
        path, side, start, end = parse_range(entry)
        status, note = entry.get("status"), entry.get("note")
        if status not in STATUSES or not isinstance(note, str) or not note.strip():
            raise ValueError("invalid coverage status or missing check note")
        if status == "reviewed" and ("待填写" in note or PLACEHOLDER_NOTE_RE.search(note)):
            raise ValueError(f"placeholder coverage note not replaced: {path} {side} {start}-{end}")
        spans.append((path, side, start, end))
        counts[status] += end - start + 1

    expected = merge(targets)
    actual = merge(spans)
    if expected != actual:
        # Compare canonical ranges at the first difference in path, side or extent.
        index = next((i for i, (left, right) in enumerate(zip(expected, actual)) if left != right),
                     min(len(expected), len(actual)))
        want = expected[index] if index < len(expected) else None
        got = actual[index] if index < len(actual) else None
        raise ValueError(f"missing or off-target coverage lines: expected {want}, got {got}")

    state = coverage.get("state")
    if state not in ("complete", "partial", "unavailable", "stale"):
        raise ValueError("invalid coverage state")
    total = sum(counts.values())
    if state == "complete" and (not total or counts["reviewed"] != total or coverage.get("skipped")):
        raise ValueError("complete coverage requires reviewed targets with no unchecked lines or skipped files")
    if state == "unavailable" and counts["reviewed"]:
        raise ValueError("unavailable coverage has reviewed lines")
    return {"state": state, "known_target_lines": total, **counts}


def verify(manifest, report):
    """Verify a report against the host's inventory of the same snapshot."""
    if (not isinstance(manifest, dict) or not isinstance(manifest.get("ranges"), list)
            or type(manifest.get("exhaustive")) is not bool
            or not isinstance(manifest.get("target"), str) or not manifest["target"].strip()):
        raise ValueError("invalid coverage manifest")
    coverage = report.get("coverage") if isinstance(report, dict) else None
    if not isinstance(coverage, dict) or coverage.get("target") != manifest["target"]:
        raise ValueError("report target does not match manifest")
    result = reconcile(coverage, [parse_range(entry) for entry in manifest["ranges"]])
    if result["state"] == "complete" and not manifest["exhaustive"]:
        raise ValueError("complete coverage requires an exhaustive target inventory")
    return result


def main():
    """Read two local JSON inputs and emit verified counts or a diagnostic."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    try:
        manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
        report = json.loads(args.report.read_text(encoding="utf-8"))
        print(json.dumps(verify(manifest, report), ensure_ascii=False))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
