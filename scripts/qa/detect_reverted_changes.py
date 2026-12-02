#!/usr/bin/env python3
"""Read-only heuristic for finding changes missing from later source versions."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter

PREFIX_PATTERN = r"^(RIDEFIX|FIXNEXT|FACESCAN|Face_check_Fix)"
DEFAULT_PATHS = (
    "frontend/",
    "backend/app/",
    "backend/sql/migrations/",
)
STRUCTURAL_LINE = re.compile(r"^[{}\[\]();,]+$")
COMMENT_LINE = re.compile(r"^(#|//|/\*|\*|<!--)")


def git(*args: str, check: bool = True) -> str:
    result = subprocess.run(
        ["git", *args],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if check and result.returncode:
        raise RuntimeError(result.stderr.strip() or f"git {' '.join(args)} failed")
    return result.stdout


def normalize(line: str) -> str:
    return " ".join(line.split())


def keep_added_line(line: str) -> bool:
    value = line.strip()
    if not value or STRUCTURAL_LINE.fullmatch(value):
        return False
    if COMMENT_LINE.match(value) and len(value) <= 120:
        return False
    return True


def commit_list(branch: str) -> list[tuple[str, str, str]]:
    output = git(
        "log",
        branch,
        "--format=%H%x09%an%x09%s",
        "--regexp-ignore-case",
        "--extended-regexp",
        f"--grep={PREFIX_PATTERN}",
    )
    commits = []
    for row in output.splitlines():
        parts = row.split("\t", 2)
        if len(parts) == 3:
            commits.append((parts[0], parts[1], parts[2]))
    return commits


def added_lines(commit: str, paths: tuple[str, ...]) -> dict[str, list[str]]:
    parents = git("rev-list", "--parents", "-n", "1", commit).split()
    if len(parents) > 2:
        result: dict[str, list[str]] = {}
        changed_paths = git(
            "diff", "--name-only", parents[1], commit, "--", *paths
        ).splitlines()
        for path in changed_paths:
            merged = file_at_revision(commit, path)
            if merged is None:
                continue
            parent_counts = []
            for parent in parents[1:]:
                content = file_at_revision(parent, path) or ""
                parent_counts.append(Counter(map(normalize, content.splitlines())))
            common_to_a_parent = Counter()
            for counts in parent_counts:
                common_to_a_parent |= counts
            merged_counts = Counter()
            for line in merged.splitlines():
                key = normalize(line)
                merged_counts[key] += 1
                if merged_counts[key] > common_to_a_parent[key] and keep_added_line(line):
                    result.setdefault(path, []).append(line)
        return result

    old_revision = parents[1] if len(parents) > 1 else f"{commit}^"
    diff = git(
        "diff",
        "--no-ext-diff",
        "--no-renames",
        "--text",
        "--unified=0",
        old_revision,
        commit,
        "--",
        *paths,
    )

    additions: dict[str, list[str]] = {}
    current_path = None
    for line in diff.splitlines():
        if line.startswith("+++ b/"):
            current_path = line[6:]
        elif line.startswith("+++ "):
            current_path = None
        elif line.startswith("+") and not line.startswith("+++"):
            if current_path and keep_added_line(line[1:]):
                additions.setdefault(current_path, []).append(line[1:])
    return additions


def file_at_revision(revision: str, path: str) -> str | None:
    result = subprocess.run(
        ["git", "show", f"{revision}:{path}"],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode:
        return None
    return result.stdout


def is_ancestor(ancestor: str, descendant: str) -> bool:
    result = subprocess.run(
        ["git", "merge-base", "--is-ancestor", ancestor, descendant],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return result.returncode == 0


def removal_commit(
    current_ref: str, path: str, line: str
) -> tuple[str, str] | None:
    needle = line.strip()
    if len(needle) < 12 or "\n" in needle:
        return None
    candidates = git(
        "log",
        "--reverse",
        "--all",
        "--format=%H%x09%an",
        f"-S{needle}",
        "--",
        path,
        check=False,
    )
    for candidate in candidates.splitlines():
        parts = candidate.split("\t", 1)
        if len(parts) != 2:
            continue
        commit, author = parts
        if not is_ancestor(commit, current_ref):
            continue
        before = file_at_revision(f"{commit}^", path)
        after = file_at_revision(commit, path)
        if before is None or after is None:
            continue
        old_count = Counter(map(normalize, before.splitlines()))[normalize(line)]
        new_count = Counter(map(normalize, after.splitlines()))[normalize(line)]
        if old_count > new_count:
            return commit[:8], author
    return None


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--branch", default="develop", help="history branch to scan")
    parser.add_argument(
        "--current-ref", default="HEAD", help="revision whose files are compared"
    )
    parser.add_argument(
        "--threshold",
        type=float,
        default=0.30,
        help="minimum lost-line ratio to report (default: 0.30)",
    )
    parser.add_argument(
        "--paths",
        nargs="+",
        default=list(DEFAULT_PATHS),
        help="source paths to scan",
    )
    parser.add_argument(
        "--reviewed-file",
        help="JSON file of manually reviewed commit/file/fingerprint findings",
    )
    args = parser.parse_args()
    if not 0 <= args.threshold <= 1:
        parser.error("--threshold must be between 0 and 1")

    try:
        commits = commit_list(args.branch)
        if not commits:
            print(f"No matching commits found on {args.branch}.")
            return 0

        reviewed = set()
        if args.reviewed_file:
            with open(args.reviewed_file, encoding="utf-8") as file:
                reviewed_data = json.load(file)
            for entry in reviewed_data:
                commit_prefix = entry["commit"]
                if len(commit_prefix) < 8:
                    raise ValueError("reviewed commit prefixes must contain at least 8 characters")
                reviewed.add(
                    (
                        commit_prefix,
                        entry["file"],
                        entry["fingerprint"],
                    )
                )

        findings = []
        reviewed_count = 0
        file_rows = 0
        for commit, author, subject in commits:
            per_file = added_lines(commit, tuple(args.paths))
            for path, additions in per_file.items():
                significant = [line for line in additions if keep_added_line(line)]
                if not significant:
                    continue
                file_rows += 1
                current = file_at_revision(args.current_ref, path)
                current_lines = (
                    {normalize(line) for line in current.splitlines()}
                    if current is not None
                    else set()
                )
                missing = [
                    line for line in significant if normalize(line) not in current_lines
                ]
                ratio = len(missing) / len(significant)
                if ratio <= args.threshold:
                    continue
                fingerprint = hashlib.sha256(
                    "\n".join(sorted(normalize(line) for line in missing)).encode(
                        "utf-8"
                    )
                ).hexdigest()[:16]
                if any(
                    commit.startswith(prefix)
                    and reviewed_path == path
                    and reviewed_fingerprint == fingerprint
                    for prefix, reviewed_path, reviewed_fingerprint in reviewed
                ):
                    reviewed_count += 1
                    continue

                culprit = None
                attempted_lines = 0
                for line in missing:
                    if len(line.strip()) < 12:
                        continue
                    culprit = removal_commit(args.current_ref, path, line)
                    attempted_lines += 1
                    if culprit or attempted_lines == 5:
                        break
                suspect, suspect_author = culprit or ("not identified", "—")
                findings.append(
                    (
                        path,
                        commit[:8],
                        f"{len(missing)}/{len(significant)} ({ratio:.0%})",
                        suspect,
                        suspect_author,
                        author,
                        subject,
                        fingerprint,
                    )
                )

        print(
            f"Scanned {len(commits)} matching commits and {file_rows} "
            f"commit-file pairs on {args.branch}; threshold={args.threshold:.0%}."
        )
        print(f"Manually reviewed: {reviewed_count}; unresolved: {len(findings)}.")
        if not findings:
            print("No unresolved suspected overwrites.")
            return 0

        print("| File | Original commit | Lost / total | Suspected removal commit | Suspected author | Original author | Subject | Fingerprint |")
        print("|---|---|---:|---|---|---|---|---|")
        for row in findings:
            print("| " + " | ".join(value.replace("|", "\\|") for value in row) + " |")
        return 1
    except RuntimeError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
