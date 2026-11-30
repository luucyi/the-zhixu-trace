"""Run a labeled corpus through the upload, worker and search APIs of a disposable stack."""

import argparse
import json
import math
import time
from pathlib import Path
from uuid import uuid4

import httpx


def evaluate(client, dataset):
    credentials = {"email": f"evaluation-{uuid4()}@example.test", "password": str(uuid4())}
    account = client.post("auth/register", json=credentials).raise_for_status().json()
    client.headers["X-CSRF-Token"] = account["csrf_token"]
    workspace = "workspaces/" + account["workspace"]["id"]
    source_ids, jobs = {}, []
    for doc in dataset["documents"]:
        upload = client.post(workspace + "/documents", files={"file": (doc["id"] + ".txt", doc["text"].encode())})
        receipt = upload.raise_for_status().json()
        source_ids[receipt["document_id"]] = doc["id"]
        jobs.append(receipt["job_id"])
    deadline = time.monotonic() + 300
    for job in jobs:
        while True:
            status = client.get("jobs/" + job).raise_for_status().json()["status"]
            if status == "succeeded":
                break
            if status in {"failed", "cancelled"} or time.monotonic() > deadline:
                raise RuntimeError(f"Indexing did not finish: {job} ({status})")
            time.sleep(0.25)

    scores, durations, modes, misses = [], [], set(), []
    no_answer = empty_results = 0
    for case in dataset["questions"]:
        start = time.perf_counter()
        response = client.post(workspace + "/search", json={
            "query": case["query"], "limit": 5, "scope": {"include_notes": False},
        }).raise_for_status()
        durations.append((time.perf_counter() - start) * 1000)
        result = response.json()
        modes.add(result["mode"])
        # The first five UI hits are passages. Multiple passages from one source count once.
        found = {source_ids[item["document_id"]] for item in result["items"]}
        expected = set(case["relevant"])
        if expected:
            scores.append(len(expected & found) / len(expected))
            if not expected <= found:
                misses.append(case["query"])
        else:
            no_answer += 1
            empty_results += not found
    return {"documents": len(source_ids), "questions": len(durations), "answerable": len(scores),
            "recall_at_5": sum(scores) / len(scores) if scores else None,
            "no_answer_cases": no_answer, "empty_results_on_no_answer": empty_results,
            "p95_ms": round(sorted(durations)[math.ceil(len(durations) * .95) - 1], 2),
            "modes": sorted(modes), "misses": misses}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="Disposable API base including /api/v1/")
    parser.add_argument("--dataset", type=Path,
                        default=Path(__file__).resolve().parents[1] / "evaluation/chinese-language.json")
    args = parser.parse_args()
    dataset = json.loads(args.dataset.read_text(encoding="utf-8-sig"))
    ids = {d["id"] for d in dataset["documents"]}
    if not dataset["questions"] or any(set(q["relevant"]) - ids for q in dataset["questions"]):
        parser.error("Expected at least one question and valid document IDs for all labels")
    with httpx.Client(base_url=args.api.rstrip("/") + "/", timeout=30, trust_env=False) as client:
        print(json.dumps(evaluate(client, dataset), ensure_ascii=False, indent=2))
