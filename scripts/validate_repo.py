#!/usr/bin/env python3
"""Validate repository conventions from AGENTS.md for bitrix-tools/best-practice.

Uses only the Python standard library plus optional PyYAML (python3-yaml) for
SKILL.md frontmatter. On GitHub Actions ubuntu-latest, install python3-yaml via apt.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

def discover_root() -> Path:
    """Prefer the git working tree root; fall back to the repo layout next to scripts/."""
    try:
        proc = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=Path.cwd(),
            text=True,
            capture_output=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return Path(proc.stdout.strip()).resolve()
    except OSError:
        pass
    return Path(__file__).resolve().parents[1]


ROOT = discover_root()

PLUGIN_MANIFESTS = [
    Path("plugin.json"),
    Path(".claude-plugin/plugin.json"),
]

MARKETPLACE_MANIFESTS = [
    Path(".agents/plugins/marketplace.json"),
    Path(".claude-plugin/marketplace.json"),
    Path(".cursor-plugin/marketplace.json"),
]

PLUGIN_SYNC_KEYS = (
    "name",
    "version",
    "description",
    "author",
    "homepage",
    "repository",
    "keywords",
)

# Paths whose changes require a SemVer bump in both plugin manifests (AGENTS.md).
VERSION_BUMP_PREFIXES = (
    "skills/",
    "plugin.json",
    ".claude-plugin/plugin.json",
    ".agents/plugins/",
    ".claude-plugin/marketplace.json",
    ".cursor-plugin/marketplace.json",
)

VERSION_BUMP_EXEMPT_PREFIXES = (
    "README.md",
    "AGENTS.md",
    ".agents/skills/",
    ".github/",
    "scripts/",
)

RULES_DICT_START = "<!-- rules-dictionary:start -->"
RULES_DICT_END = "<!-- rules-dictionary:end -->"

MD_LINK_RE = re.compile(r"\[([^\]]*)\]\(([^)]+)\)")
# Reference-style: [text][label] or [text][] (label defaults to text).
MD_REFLINK_RE = re.compile(r"\[([^\]]*)\]\[([^\]]*)\]")
# Link definition: [label]: target (optional title ignored).
MD_LINK_DEF_RE = re.compile(
    r"(?m)^[ \t]*\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?(?:[ \t]+(?:\"[^\"]*\"|'[^']*'|\([^\)]*\)))?[ \t]*$"
)
FENCE_RE = re.compile(r"```[\s\S]*?```")
INLINE_CODE_RE = re.compile(r"`[^`]+`")
HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
AUTOLINK_RE = re.compile(r"<https?://[^>]+>")
URL_RE = re.compile(r"https?://[^\s)>\]]+")
# Contiguous letters from Latin and/or Cyrillic (incl. Ё/ё).
MIXED_WORD_RE = re.compile(r"[A-Za-zА-Яа-яЁё]+")
CYR_RE = re.compile(r"[А-Яа-яЁё]")
LAT_RE = re.compile(r"[A-Za-z]")
DESCRIPTION_MULTILINE_RE = re.compile(
    r"(?m)^description:\s*[>|]"
)
DESCRIPTION_KEY_RE = re.compile(r"(?m)^description:[ \t]*(.*)$")
FRONTMATTER_RE = re.compile(r"\A---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)", re.MULTILINE)
SEMVER_RE = re.compile(
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
    r"(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)"
    r"(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))"
    r"?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$"
)
# Shipped skill entrypoint or a rule file under skills/<name>/rules/.
SHIPPED_SKILL_OR_RULE_RE = re.compile(
    r"^skills/[^/]+/(?:SKILL\.md|rules/[^/]+\.md)$"
)
BUMP_RANK = {"none": 0, "patch": 1, "minor": 2, "major": 3}


@dataclass
class Finding:
    check: str
    message: str
    path: str | None = None

    def format(self) -> str:
        loc = f"{self.path}: " if self.path else ""
        return f"[{self.check}] {loc}{self.message}"


@dataclass
class Report:
    errors: list[Finding] = field(default_factory=list)
    warnings: list[Finding] = field(default_factory=list)

    def error(self, check: str, message: str, path: str | None = None) -> None:
        self.errors.append(Finding(check, message, path))

    def warn(self, check: str, message: str, path: str | None = None) -> None:
        self.warnings.append(Finding(check, message, path))

    @property
    def ok(self) -> bool:
        return not self.errors


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT))
    except ValueError:
        return str(path)


def load_json(path: Path, report: Report, check: str) -> Any | None:
    full = ROOT / path
    if not full.is_file():
        report.error(check, "file not found", rel(full))
        return None
    try:
        return json.loads(full.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        report.error(check, f"invalid JSON: {exc}", rel(full))
        return None


def iter_shipped_skills() -> list[Path]:
    skills_root = ROOT / "skills"
    if not skills_root.is_dir():
        return []
    found: list[Path] = []
    for child in sorted(skills_root.iterdir()):
        if child.is_dir() and (child / "SKILL.md").is_file():
            found.append(child)
    return found


def iter_skill_md_files() -> list[Path]:
    """All SKILL.md under skills/ and .agents/skills/."""
    paths: list[Path] = []
    for base in (ROOT / "skills", ROOT / ".agents" / "skills"):
        if not base.is_dir():
            continue
        paths.extend(sorted(base.rglob("SKILL.md")))
    return paths


def iter_markdown_files() -> list[Path]:
    paths: list[Path] = []
    for path in ROOT.rglob("*.md"):
        if ".git" in path.parts:
            continue
        paths.append(path)
    return sorted(paths)


def check_json_manifests(report: Report) -> dict[str, Any]:
    check = "json"
    loaded: dict[str, Any] = {}
    for path in PLUGIN_MANIFESTS + MARKETPLACE_MANIFESTS:
        data = load_json(path, report, check)
        if data is not None:
            loaded[str(path)] = data
    if len(loaded) == len(PLUGIN_MANIFESTS) + len(MARKETPLACE_MANIFESTS):
        print(f"  OK  {check}: all {len(loaded)} manifests parse as JSON")
    return loaded


def check_plugin_versions_and_metadata(
    report: Report, manifests: dict[str, Any]
) -> str | None:
    check = "version-metadata"
    plugins = []
    for path in PLUGIN_MANIFESTS:
        key = str(path)
        if key not in manifests:
            continue
        plugins.append((key, manifests[key]))

    if len(plugins) < 2:
        return None

    (_, left), (_, right) = plugins[0], plugins[1]
    versions: list[str] = []
    for path, data in plugins:
        version = data.get("version")
        if not isinstance(version, str):
            report.error(check, "missing or non-string version", path)
            continue
        if not SEMVER_RE.match(version):
            report.error(check, f"version {version!r} is not SemVer", path)
        versions.append(version)

    if len(set(versions)) > 1:
        report.error(
            check,
            "plugin versions differ: "
            + ", ".join(f"{p}={manifests[p].get('version')!r}" for p, _ in plugins),
        )

    for key in PLUGIN_SYNC_KEYS:
        values = []
        for path, data in plugins:
            values.append((path, data.get(key)))
        first = values[0][1]
        for path, value in values[1:]:
            if value != first:
                report.error(
                    check,
                    f"metadata key {key!r} differs between plugin manifests "
                    f"({values[0][0]} vs {path})",
                    path,
                )

    # Marketplace catalogs: if a version is present, it must match plugin version.
    plugin_version = versions[0] if versions and len(set(versions)) == 1 else None
    for path in MARKETPLACE_MANIFESTS:
        key = str(path)
        if key not in manifests or plugin_version is None:
            continue
        data = manifests[key]
        catalog_versions = collect_versions(data)
        for found in catalog_versions:
            if found != plugin_version:
                report.error(
                    check,
                    f"marketplace version {found!r} != plugin version {plugin_version!r}",
                    key,
                )

    # Shared plugin identity across marketplaces (name / description where present).
    plugin_name = left.get("name")
    plugin_desc = left.get("description")
    for path in MARKETPLACE_MANIFESTS:
        key = str(path)
        if key not in manifests:
            continue
        data = manifests[key]
        for plugin in data.get("plugins") or []:
            if not isinstance(plugin, dict):
                continue
            if plugin.get("name") != plugin_name:
                report.error(
                    check,
                    f"plugin name {plugin.get('name')!r} != {plugin_name!r}",
                    key,
                )
            if "description" in plugin and plugin.get("description") != plugin_desc:
                report.error(
                    check,
                    "plugin description differs from plugin.json",
                    key,
                )

    if not any(f.check == check for f in report.errors):
        print(
            f"  OK  {check}: plugin versions and shared metadata are consistent"
            + (f" (v{plugin_version})" if plugin_version else "")
        )
    return plugin_version


def collect_versions(node: Any) -> list[str]:
    found: list[str] = []
    if isinstance(node, dict):
        if isinstance(node.get("version"), str):
            found.append(node["version"])
        for value in node.values():
            found.extend(collect_versions(value))
    elif isinstance(node, list):
        for item in node:
            found.extend(collect_versions(item))
    return found


def check_skill_paths(report: Report, manifests: dict[str, Any]) -> None:
    check = "skill-paths"
    shipped = iter_shipped_skills()
    shipped_rel = {f"./skills/{p.name}" for p in shipped}
    shipped_names = {p.name for p in shipped}

    cursor_key = ".cursor-plugin/marketplace.json"
    if cursor_key in manifests:
        plugins = manifests[cursor_key].get("plugins") or []
        listed: list[str] = []
        for plugin in plugins:
            if not isinstance(plugin, dict):
                continue
            skills = plugin.get("skills") or []
            if not isinstance(skills, list):
                report.error(check, "'skills' must be a list", cursor_key)
                continue
            for entry in skills:
                if not isinstance(entry, str):
                    report.error(check, f"non-string skill path: {entry!r}", cursor_key)
                    continue
                listed.append(entry)
                target = (ROOT / entry).resolve()
                if not target.exists():
                    report.error(check, f"skill path does not exist: {entry}", cursor_key)
                elif not (target / "SKILL.md").is_file():
                    report.error(
                        check,
                        f"skill path missing SKILL.md: {entry}",
                        cursor_key,
                    )
                if entry.startswith("./.agents/") or "/.agents/" in entry:
                    report.error(
                        check,
                        f"internal skill must not be shipped in marketplace: {entry}",
                        cursor_key,
                    )

        listed_set = set(listed)
        missing_in_manifest = shipped_rel - listed_set
        extra_in_manifest = listed_set - shipped_rel
        for entry in sorted(missing_in_manifest):
            report.error(
                check,
                f"shipped skill not listed in .cursor-plugin/marketplace.json: {entry}",
                cursor_key,
            )
        for entry in sorted(extra_in_manifest):
            # Already reported missing files above when path absent; still flag extras.
            if (ROOT / entry).exists():
                report.error(
                    check,
                    f"marketplace lists skill not under skills/: {entry}",
                    cursor_key,
                )

    # Other marketplace / plugin sources that point at ./ should resolve.
    for key, data in manifests.items():
        for plugin in data.get("plugins") or [] if isinstance(data, dict) else []:
            if not isinstance(plugin, dict):
                continue
            source = plugin.get("source")
            if isinstance(source, str) and source.startswith("./"):
                target = (ROOT / source).resolve()
                if not target.exists():
                    report.error(check, f"source path missing: {source}", key)
            elif isinstance(source, dict):
                path = source.get("path")
                if isinstance(path, str):
                    target = (ROOT / path).resolve()
                    if not target.exists():
                        report.error(check, f"source.path missing: {path}", key)

    # Internal skill must exist but stay out of marketplace (already checked).
    internal = ROOT / ".agents" / "skills" / "add-rule-to-best-practice"
    if not (internal / "SKILL.md").is_file():
        report.warn(
            check,
            "expected internal skill .agents/skills/add-rule-to-best-practice/SKILL.md",
        )

    if not any(f.check == check for f in report.errors):
        print(
            f"  OK  {check}: shipped skills {sorted(shipped_names)} exist and match marketplace"
        )


def load_yaml_module():
    try:
        import yaml  # type: ignore
    except ImportError:
        return None
    return yaml


def description_spans_multiple_source_lines(body: str) -> bool:
    """True when description: continues on following indented source lines.

    AGENTS.md requires writing description on one line. YAML plain scalars may
    fold indented continuations into a single string without a newline in the
    parsed value, so the parsed-string check alone is not enough.
    """
    lines = body.splitlines()
    for index, line in enumerate(lines):
        match = DESCRIPTION_KEY_RE.match(line)
        if not match:
            continue
        if DESCRIPTION_MULTILINE_RE.match(line):
            return True
        for next_line in lines[index + 1 :]:
            if not next_line.strip():
                continue
            # Indented non-empty line continues a plain/quoted scalar.
            if next_line[0] in " \t":
                return True
            break
        return False
    return False


def check_skill_frontmatter(report: Report) -> None:
    check = "frontmatter"
    yaml = load_yaml_module()
    if yaml is None:
        report.error(
            check,
            "PyYAML is required (install python3-yaml). "
            "On Ubuntu: sudo apt-get install -y python3-yaml",
        )
        return

    for path in iter_skill_md_files():
        text = path.read_text(encoding="utf-8")
        match = FRONTMATTER_RE.match(text)
        if not match:
            report.error(check, "missing or invalid YAML frontmatter (--- ... ---)", rel(path))
            continue
        body = match.group(1)
        if DESCRIPTION_MULTILINE_RE.search(body):
            report.error(
                check,
                "description: must be a single line (do not use description: > or |)",
                rel(path),
            )
        elif description_spans_multiple_source_lines(body):
            report.error(
                check,
                "description: must be written on one source line "
                "(continuation lines are not allowed)",
                rel(path),
            )
        try:
            data = yaml.safe_load(body)
        except yaml.YAMLError as exc:
            report.error(check, f"invalid YAML frontmatter: {exc}", rel(path))
            continue
        if not isinstance(data, dict):
            report.error(check, "frontmatter must be a mapping", rel(path))
            continue
        name = data.get("name")
        description = data.get("description")
        if not isinstance(name, str) or not name.strip():
            report.error(check, "frontmatter.name must be a non-empty string", rel(path))
        if not isinstance(description, str) or not description.strip():
            report.error(
                check,
                "frontmatter.description must be a non-empty string",
                rel(path),
            )
        elif "\n" in description:
            report.error(
                check,
                "description: must be a single line (parsed value contains newlines)",
                rel(path),
            )

    if not any(f.check == check for f in report.errors):
        print(f"  OK  {check}: YAML frontmatter valid with single-line description")


def is_external_link(target: str) -> bool:
    target = target.strip()
    if not target or target.startswith("#"):
        return True
    if target.startswith("mailto:"):
        return True
    parsed = urlparse(target)
    return bool(parsed.scheme)


def iter_skill_link_files() -> list[Path]:
    """SKILL.md and rules/*.md under skills/ and .agents/skills/."""
    paths = list(iter_skill_md_files())
    seen = {p.resolve() for p in paths}
    for base in (ROOT / "skills", ROOT / ".agents" / "skills"):
        if not base.is_dir():
            continue
        for skill_dir in sorted(p for p in base.iterdir() if p.is_dir()):
            rules_dir = skill_dir / "rules"
            if not rules_dir.is_dir():
                continue
            for rule in sorted(rules_dir.glob("*.md")):
                resolved = rule.resolve()
                if resolved not in seen:
                    paths.append(rule)
                    seen.add(resolved)
    return paths


def normalize_md_label(label: str) -> str:
    return re.sub(r"\s+", " ", label.strip()).lower()


def link_target_from_raw(raw_target: str) -> str:
    raw_target = raw_target.strip()
    if not raw_target:
        return ""
    # Split optional title: url "title"
    return unquote(raw_target.split()[0].strip("<>"))


def check_link_target(
    report: Report, check: str, path: Path, display: str, target: str
) -> None:
    if is_external_link(target):
        return
    path_part = target.split("#", 1)[0]
    if not path_part:
        return
    resolved = (path.parent / path_part).resolve()
    if not resolved.exists():
        report.error(check, f"broken relative link ({display})", rel(path))


def check_relative_links(report: Report) -> None:
    check = "links"
    for path in iter_skill_link_files():
        text = path.read_text(encoding="utf-8")
        # Ignore fenced code when extracting links (rare, but avoids false paths).
        scrubbed = FENCE_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)

        definitions: dict[str, str] = {}
        for match in MD_LINK_DEF_RE.finditer(scrubbed):
            label = normalize_md_label(match.group(1))
            definitions[label] = link_target_from_raw(match.group(2))

        for match in MD_LINK_RE.finditer(scrubbed):
            target = link_target_from_raw(match.group(2))
            check_link_target(report, check, path, match.group(0), target)

        for match in MD_REFLINK_RE.finditer(scrubbed):
            text_label, ref_label = match.group(1), match.group(2)
            label = normalize_md_label(ref_label or text_label)
            display = match.group(0)
            if label not in definitions:
                report.error(
                    check,
                    f"undefined reference-style link ({display})",
                    rel(path),
                )

        # Validate definition targets (covers used and unused reference defs).
        for label, target in definitions.items():
            check_link_target(
                report,
                check,
                path,
                f"[{label}]: {target}",
                target,
            )

    if not any(f.check == check for f in report.errors):
        print(
            f"  OK  {check}: relative links in SKILL.md and rules/*.md resolve "
            "(inline and reference-style)"
        )

def extract_rules_from_dictionary(skill_md: Path) -> set[str]:
    text = skill_md.read_text(encoding="utf-8")
    start = text.find(RULES_DICT_START)
    end = text.find(RULES_DICT_END)
    if start < 0 or end < 0 or end < start:
        return set()
    block = text[start:end]
    names: set[str] = set()
    for match in MD_LINK_RE.finditer(block):
        target = match.group(2).strip().split()[0].strip("<>")
        path_part = unquote(target.split("#", 1)[0])
        if not path_part:
            continue
        name = Path(path_part).name
        if name.endswith(".md"):
            names.add(name)
    for match in re.finditer(r"###\s+Когда читать\s+([A-Za-z0-9_.-]+\.md)", block):
        names.add(match.group(1))
    return names


def check_rules_dictionary(report: Report) -> None:
    check = "rules-dictionary"
    for skill_dir in iter_shipped_skills():
        skill_md = skill_dir / "SKILL.md"
        rules_dir = skill_dir / "rules"
        text = skill_md.read_text(encoding="utf-8")
        if RULES_DICT_START not in text or RULES_DICT_END not in text:
            report.error(
                check,
                "missing <!-- rules-dictionary:start/end --> markers",
                rel(skill_md),
            )
            continue
        start = text.find(RULES_DICT_START)
        end = text.find(RULES_DICT_END)
        if end < start:
            report.error(check, "rules-dictionary markers out of order", rel(skill_md))
            continue

        listed = extract_rules_from_dictionary(skill_md)
        on_disk: set[str] = set()
        if rules_dir.is_dir():
            on_disk = {p.name for p in rules_dir.glob("*.md") if p.is_file()}

        for name in sorted(on_disk - listed):
            report.error(
                check,
                f"rule file {name} is not listed inside rules-dictionary in SKILL.md",
                rel(skill_md),
            )
        for name in sorted(listed - on_disk):
            report.error(
                check,
                f"rules-dictionary references missing rule file {name}",
                rel(skill_md),
            )

        # Entries must live between markers (already extracted from block).
        # Also ensure "### Когда читать X.md" sections are not outside the block.
        outside = text[:start] + text[end + len(RULES_DICT_END) :]
        leaked = re.findall(r"###\s+Когда читать\s+[A-Za-z0-9_.-]+\.md", outside)
        for heading in leaked:
            report.error(
                check,
                f"router section must be inside rules-dictionary: {heading}",
                rel(skill_md),
            )

    if not any(f.check == check for f in report.errors):
        print(f"  OK  {check}: every rules/*.md is listed inside rules-dictionary")


def strip_md_noise(text: str) -> str:
    """Remove code, URLs, and comments so homoglyph scan sees prose only."""
    text = HTML_COMMENT_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    text = FENCE_RE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    text = INLINE_CODE_RE.sub(" ", text)
    text = AUTOLINK_RE.sub(" ", text)
    text = URL_RE.sub(" ", text)

    def link_repl(match: re.Match[str]) -> str:
        label, target = match.group(1), match.group(2)
        if is_external_link(target.split()[0].strip("<>") if target.strip() else ""):
            return label
        # Keep label text (may be Russian); drop the path.
        return label

    text = MD_LINK_RE.sub(link_repl, text)
    return text


def check_homoglyphs(report: Report) -> None:
    check = "homoglyphs"
    for path in iter_markdown_files():
        raw = path.read_text(encoding="utf-8")
        # Skip frontmatter of SKILL.md for description English text — still scan body.
        text = strip_md_noise(raw)
        for line_no, line in enumerate(text.splitlines(), 1):
            for match in MIXED_WORD_RE.finditer(line):
                word = match.group(0)
                if CYR_RE.search(word) and LAT_RE.search(word):
                    report.error(
                        check,
                        f"mixed Cyrillic/Latin letters in word {word!r} (line {line_no})",
                        rel(path),
                    )

    if not any(f.check == check for f in report.errors):
        print(f"  OK  {check}: no mixed Cyrillic/Latin letters inside words")


def run_git(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=False,
    )


def check_whitespace(report: Report) -> None:
    check = "whitespace"
    empty = run_git(["hash-object", "-t", "tree", "/dev/null"])
    if empty.returncode != 0:
        report.error(check, f"cannot hash empty tree: {empty.stderr.strip()}")
        return
    empty_tree = empty.stdout.strip()
    diff = run_git(["diff", "--check", empty_tree, "HEAD"])
    if diff.returncode != 0:
        details = (diff.stdout or diff.stderr).strip() or f"exit {diff.returncode}"
        report.error(check, f"git diff --check failed:\n{details}")

    # Conflict markers in tracked text files.
    tracked = run_git(["ls-files", "-z"])
    if tracked.returncode != 0:
        report.error(check, f"git ls-files failed: {tracked.stderr.strip()}")
        return
    marker_re = re.compile(r"^(<<<<<<<|>>>>>>>|=======)\s")
    for raw in tracked.stdout.split("\0"):
        if not raw:
            continue
        path = ROOT / raw
        if path.suffix.lower() not in {".md", ".json", ".yml", ".yaml", ".py", ".txt"}:
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for line_no, line in enumerate(content.splitlines(), 1):
            if marker_re.match(line):
                report.error(
                    check,
                    f"conflict marker at line {line_no}: {line.strip()}",
                    raw,
                )

    if not any(f.check == check for f in report.errors):
        print(f"  OK  {check}: git diff --check clean; no conflict markers")


def path_requires_version_bump(path: str) -> bool:
    normalized = path.replace("\\", "/")
    for exempt in VERSION_BUMP_EXEMPT_PREFIXES:
        if normalized == exempt.rstrip("/") or normalized.startswith(exempt):
            return False
    for prefix in VERSION_BUMP_PREFIXES:
        if normalized == prefix.rstrip("/") or normalized.startswith(prefix):
            return True
    return False


def parse_semver(version: str) -> tuple[int, int, int] | None:
    match = SEMVER_RE.match(version)
    if not match:
        return None
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def classify_semver_bump(
    base: tuple[int, int, int], head: tuple[int, int, int]
) -> str:
    if head[0] > base[0]:
        return "major"
    if head[0] == base[0] and head[1] > base[1]:
        return "minor"
    if head[0] == base[0] and head[1] == base[1] and head[2] > base[2]:
        return "patch"
    return "none"


def is_shipped_skill_or_rule_path(path: str) -> bool:
    return bool(SHIPPED_SKILL_OR_RULE_RE.match(path.replace("\\", "/")))


def minimum_required_bump(status_lines: list[str]) -> str | None:
    """Return minimum SemVer kind required by the diff, or None if no bump needed.

    AGENTS.md: patch — fixes/clarifications; minor — new skills and rules;
    major — incompatible changes (not inferred automatically).
    """
    required: str | None = None
    for line in status_lines:
        if not line.strip():
            continue
        # name-status: "M\tpath", "A\tpath", "R100\told\tnew", "C100\told\tnew"
        parts = line.split("\t")
        status = parts[0]
        paths = parts[1:]
        status_code = status[:1]
        for path in paths:
            if not path_requires_version_bump(path):
                continue
            required = "patch" if required is None else required
            # Added / deleted / renamed skill entrypoints or rule files need minor+.
            if status_code in {"A", "D", "R", "C"} and is_shipped_skill_or_rule_path(
                path
            ):
                required = "minor"
    return required


def check_version_bump_for_diff(report: Report, base_ref: str | None) -> None:
    check = "version-bump"
    in_actions = os.environ.get("GITHUB_ACTIONS") == "true"
    if not base_ref:
        message = (
            "no base ref; cannot verify SemVer bump "
            "(set --base, GITHUB_BASE_SHA, or GITHUB_EVENT_BEFORE)"
        )
        if in_actions:
            report.error(check, message)
        else:
            print(f"  SKIP {check}: {message}")
        return

    # Resolve base SHA.
    resolved = run_git(["rev-parse", "--verify", base_ref])
    if resolved.returncode != 0:
        # Try origin/base_ref
        resolved = run_git(["rev-parse", "--verify", f"origin/{base_ref}"])
    if resolved.returncode != 0:
        report.error(
            check,
            f"cannot resolve base ref {base_ref!r}; cannot verify SemVer bump",
        )
        return
    base_sha = resolved.stdout.strip()

    # Null SHA on first push of a branch — nothing to compare.
    if base_sha == "0" * 40 or re.fullmatch(r"0+", base_sha):
        report.error(
            check,
            f"base ref {base_ref!r} is a null SHA; cannot verify SemVer bump",
        )
        return

    changed = run_git(["diff", "--name-status", f"{base_sha}...HEAD"])
    if changed.returncode != 0:
        report.error(check, f"git diff failed: {changed.stderr.strip()}")
        return
    status_lines = [line for line in changed.stdout.splitlines() if line.strip()]
    required = minimum_required_bump(status_lines)
    needing = []
    for line in status_lines:
        parts = line.split("\t")
        for path in parts[1:]:
            if path_requires_version_bump(path):
                needing.append(path)
    # Preserve order while uniquing.
    seen: set[str] = set()
    needing_unique: list[str] = []
    for path in needing:
        if path not in seen:
            seen.add(path)
            needing_unique.append(path)
    needing = needing_unique

    if required is None:
        print(
            f"  OK  {check}: no shipped-skill/plugin changes vs {base_ref}; bump not required"
        )
        return

    def version_at(sha: str, path: str) -> str | None:
        proc = run_git(["show", f"{sha}:{path}"])
        if proc.returncode != 0:
            return None
        try:
            data = json.loads(proc.stdout)
        except json.JSONDecodeError:
            return None
        version = data.get("version")
        return version if isinstance(version, str) else None

    head_versions = {
        str(path): version_at("HEAD", str(path)) for path in PLUGIN_MANIFESTS
    }
    base_versions = {
        str(path): version_at(base_sha, str(path)) for path in PLUGIN_MANIFESTS
    }

    bumped = False
    actual_kinds: list[str] = []
    for path in PLUGIN_MANIFESTS:
        key = str(path)
        head_v = head_versions.get(key)
        base_v = base_versions.get(key)
        if head_v is None or base_v is None:
            report.error(
                check,
                "cannot read version at base/HEAD for bump check",
                key,
            )
            continue
        if head_v != base_v:
            bumped = True
            head_parts = parse_semver(head_v)
            base_parts = parse_semver(base_v)
            if head_parts is None or base_parts is None:
                report.error(
                    check,
                    f"version is not SemVer ({base_v!r} -> {head_v!r})",
                    key,
                )
                continue
            kind = classify_semver_bump(base_parts, head_parts)
            actual_kinds.append(kind)
            if kind == "none" or head_parts <= base_parts:
                report.error(
                    check,
                    f"version must increase when skills/plugin change "
                    f"({base_v} -> {head_v})",
                    key,
                )
            elif BUMP_RANK[kind] < BUMP_RANK[required]:
                report.error(
                    check,
                    f"SemVer bump too small for this change set: need at least "
                    f"{required} (new skills/rules require minor+; "
                    f"fixes/clarifications may use patch), got {kind} "
                    f"({base_v} -> {head_v})",
                    key,
                )

    if not bumped:
        report.error(
            check,
            "changes under skills/ or plugin manifests require a SemVer bump in "
            "plugin.json and .claude-plugin/plugin.json; changed: "
            + ", ".join(needing),
        )
    elif not any(f.check == check for f in report.errors):
        kind = actual_kinds[0] if actual_kinds else "unknown"
        print(
            f"  OK  {check}: version bumped ({kind}, required >= {required}) for "
            f"skill/plugin changes "
            f"({base_versions[str(PLUGIN_MANIFESTS[0])]} -> "
            f"{head_versions[str(PLUGIN_MANIFESTS[0])]})"
        )


def resolve_base_ref(cli_base: str | None) -> str | None:
    if cli_base:
        return cli_base
    env_sha = os.environ.get("GITHUB_BASE_SHA") or os.environ.get("GITHUB_EVENT_BASE_SHA")
    if env_sha:
        return env_sha
    # Push events: compare against the commit before this push.
    before = os.environ.get("GITHUB_EVENT_BEFORE")
    if isinstance(before, str) and before and not re.fullmatch(r"0+", before):
        return before
    base_ref = os.environ.get("GITHUB_BASE_REF")
    if base_ref:
        return base_ref
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if event_path and Path(event_path).is_file():
        try:
            event = json.loads(Path(event_path).read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            event = {}
        pr = event.get("pull_request") or {}
        base = pr.get("base") or {}
        sha = base.get("sha")
        if isinstance(sha, str) and sha:
            return sha
        ref = base.get("ref")
        if isinstance(ref, str) and ref:
            return ref
        before = event.get("before")
        if isinstance(before, str) and before and not re.fullmatch(r"0+", before):
            return before
    return None

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--base",
        help="git ref/SHA to compare for version-bump check (PR base)",
    )
    parser.add_argument(
        "--skip-version-bump",
        action="store_true",
        help="skip PR version-bump check",
    )
    args = parser.parse_args(argv)

    os.chdir(ROOT)
    report = Report()

    print("Validating bitrix-tools/best-practice conventions (AGENTS.md)\n")

    manifests = check_json_manifests(report)
    check_plugin_versions_and_metadata(report, manifests)
    check_skill_paths(report, manifests)
    check_skill_frontmatter(report)
    check_relative_links(report)
    check_rules_dictionary(report)
    check_homoglyphs(report)
    check_whitespace(report)

    if not args.skip_version_bump:
        check_version_bump_for_diff(report, resolve_base_ref(args.base))

    print()
    if report.warnings:
        print("Warnings:")
        for item in report.warnings:
            print(f"  - {item.format()}")
        print()

    if report.errors:
        print(f"FAILED ({len(report.errors)} error(s)):")
        for item in report.errors:
            print(f"  - {item.format()}")
        return 1

    print("All checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
