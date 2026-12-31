"""Narrow pre-push check; not a replacement for a full independent secret scan."""
import pathlib
import re
import subprocess
import sys

names = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"]).split(b"\0")
patterns = {
    "private-key": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----"),
    "age-secret": re.compile(r"AGE-SECRET-KEY-1[0-9A-Z]{20,}"),
    "github-token": re.compile(r"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})"),
}
findings = []
for name in names:
    if not name:
        continue
    file = pathlib.Path(name.decode())
    if not file.is_file() or file.suffix.lower() in {".so", ".png", ".ttf", ".jar"}:
        continue
    try:
        text = file.read_text()
    except (UnicodeError, OSError):
        continue
    for label, pattern in patterns.items():
        if pattern.search(text):
            findings.append((str(file), label))
for file, label in findings:
    print(f"REVIEW: {label}: {file}")
print(f"Narrow secret-pattern scan: {len(findings)} findings. Binary content and arbitrary tokens are not covered.")
sys.exit(bool(findings))
