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
if report.get("schemaMode") == "schema020":
    assert metadata["migrations"] == list(range(1, 21))
    assert not metadata["scheduler_owns_tables"]
    roles = {r["role"]: r for r in metadata["roles"]}
    assert roles["test_runtime"]["runtime_member"] and not roles["test_runtime"]["scheduler_member"]
    assert roles["test_scheduler"]["scheduler_member"] and not roles["test_scheduler"]["runtime_member"]
    assert all(not r["identity_member"] and not r["create_db"] and not r["create_role"] and not r["replication"] for r in roles.values())
    tables = {(t["schema"], t["table"]): t for t in metadata["rls_tables"]}
    for key in [("core", "task"), ("core", "task_member"), ("core", "channel"),
                ("core", "channel_device"), ("core", "packet"), ("jobs", "reminder")]:
        assert tables[key]["enabled"] and tables[key]["forced"]
    controls = {c["name"]: c for c in report["controls"]}
    assert controls["principal_global_metadata"]["visibleTasks"] == 10000
    assert controls["principal_global_metadata"]["metadataAll"]
    assert controls["employee_member_metadata"]["visibleTasks"] == 2000
    assert not controls["employee_member_metadata"]["metadataAll"]
    assert controls["outsider_packet"]["visiblePackets"] == 0
    for field in ["user", "device", "session"]:
        assert controls[f"bad_{field}_tuple"]["result"] == {
            "userNull": True, "deviceNull": True, "metadataAll": False, "tasks": 0, "packets": 0}
    assert any("task_metadata_page_idx" in index for index in metadata["indexes"])
    fixture = json.loads((path.parent / "certificate-fixture.json").read_text())
    assert fixture["database"] == report["database"]
    assert fixture["verifiedCertificates"] == 11 and len(fixture["certificateSha256"]) == 11
    verified = json.loads((path.parent / "fixture-verification.json").read_text())
    assert verified["database"] == report["database"]
    assert verified["verifiedStoredCertificates"] == 11 and verified["liveSessions"] == 11
    assert verified["exactStoredCertificateFieldsMatch"] and verified["adminRoleMatch"] and verified["currentApiProjectionsMatch"]
    assert verified["countsAfterRollback"] == {"tasks":10000,"members":20000,"reminders":60000,
        "packets":100000,"outbox":0,"occurrences":0,"completed_reminders":0}
assert len(report["cases"]) == 4
for case, summary in zip(report["cases"], report["summaries"]):
    samples = case["samples"]
    if report.get("schemaMode") == "schema020" and "worker" in case["name"]:
        assert case["sql"] == "SELECT jobs.dispatch_due(100)"
        assert all(s["WorkerDuePlan"]["Plan"]["Actual Rows"] == 100 for s in samples)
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
