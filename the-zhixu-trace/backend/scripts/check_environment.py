"""Validate the isolated Linux environment without requiring database services."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import importlib
from importlib import metadata
import json
from pathlib import Path
import platform
import subprocess
import sys


DEPENDENCIES = {
    "fastapi": "fastapi",
    "uvicorn": "uvicorn",
    "pydantic": "pydantic",
    "pydantic-settings": "pydantic_settings",
    "SQLAlchemy": "sqlalchemy",
    "alembic": "alembic",
    "psycopg": "psycopg",
    "pgvector": "pgvector.sqlalchemy",
    "celery": "celery",
    "redis": "redis",
    "pypdf": "pypdf",
    "jieba": "jieba",
    "python-multipart": "python_multipart",
    "httpx": "httpx",
    "argon2-cffi": "argon2",
    "pytest": "pytest",
    "pytest-asyncio": "pytest_asyncio",
}


def check() -> dict:
    packages = []
    failed = []
    for name, module in DEPENDENCIES.items():
        try:
            version = metadata.version(name)
            importlib.import_module(module)
            packages.append({"name": name, "version": version, "status": "ok"})
        except Exception as exc:
            failed.append(name)
            packages.append({"name": name, "status": "error", "error": str(exc)})

    pip_check = subprocess.run(
        [sys.executable, "-m", "pip", "check"], capture_output=True, text=True,
    )
    isolated = sys.prefix != sys.base_prefix
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "status": "ok" if (
            not failed and pip_check.returncode == 0 and isolated and sys.platform == "linux"
        ) else "error",
        "runtime": {
            "python": platform.python_version(),
            "platform": sys.platform,
            "architecture": platform.machine(),
            "executable": sys.executable,
            "virtual_environment": sys.prefix,
            "isolated": isolated,
        },
        "direct_dependency_count": len(DEPENDENCIES),
        "verified_dependency_count": len(DEPENDENCIES) - len(failed),
        "installed_distributions": len(list(metadata.distributions())),
        "pip_check": {
            "exit_code": pip_check.returncode,
            "output": (pip_check.stdout + pip_check.stderr).strip(),
        },
        "packages": packages,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Also save the JSON report to this file.")
    args = parser.parse_args()
    report = check()
    content = json.dumps(report, ensure_ascii=False, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(content + "\n", encoding="utf-8")
    print(content)
    raise SystemExit(0 if report["status"] == "ok" else 1)


if __name__ == "__main__":
    main()

