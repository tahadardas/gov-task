"""Check recorded evidence, not a timing threshold or a replacement for running PostgreSQL."""
import json
import math
import sys
from pathlib import Path

path = Path(sys.argv[1] if len(sys.argv) > 1 else "tests/Performance/results/benchmark.json")
report = json.loads(path.read_text())
assert report["database"].startswith("gov_task_perf_")
metadata = report["metadata"]
assert "PostgreSQL 18.7" in metadata["version"]
assert metadata["shared_buffers"] == "128MB"
for key, expected in {"tasks": 10000, "members": 20000, "reminders": 60000,
                      "packets": 100000, "users": 11, "devices": 11, "sessions": 11}.items():
    assert metadata["counts"][key] == expected
assert not metadata["runtime_owns_tables"]
assert all(not r["superuser"] and not r["bypass_rls"] for r in metadata["roles"])
assert len(report["cases"]) == 4
for case, summary in zip(report["cases"], report["summaries"]):
    samples = case["samples"]
    assert len(samples) == 36 and samples[0]["CacheState"] == "first_observed"
    assert all(s["CacheState"] == "warm" for s in samples[1:])
    for sample in samples:
        assert sample["Plan"]["Plan"]["Actual Rows"] == (1 if "worker" in case["name"] else 100)
        assert sample["DatabaseExecutionMs"] == sample["Plan"]["Execution Time"]
        assert "Shared Hit Blocks" in sample["Plan"]["Plan"]
        assert sample["ClientTransactionMs"] > 0
    for field, median, p95 in [("DatabaseExecutionMs", "databaseMedianMs", "databaseP95Ms"),
                               ("ClientTransactionMs", "clientMedianMs", "clientP95Ms")]:
        values = sorted(s[field] for s in samples[1:])
        assert summary[median] == values[math.ceil(.5 * len(values)) - 1]
        assert summary[p95] == values[math.ceil(.95 * len(values)) - 1]
print(f"PASS: {path}: exact dataset, safe roles, 144 EXPLAIN plans and independently timed queries")
