"""Resolve and export project dependencies inside a temporary Linux container."""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import venv


def main() -> None:
    if sys.platform != "linux":
        raise SystemExit("请通过 backend/env.ps1 lock 在 Linux 容器中锁定依赖。")

    root = Path(__file__).resolve().parents[1]
    version_file = root / ".uv-version"
    requirement = "uv>=0.9,<1"
    if version_file.is_file():
        saved_version = version_file.read_text(encoding="utf-8").strip()
        if re.fullmatch(r"\d+\.\d+\.\d+", saved_version):
            requirement = f"uv=={saved_version}"

    tools_path = Path("/tmp/aistool-lock-tools")
    venv.create(tools_path, with_pip=True)
    tools_python = str(tools_path / "bin/python")
    uv = str(tools_path / "bin/uv")
    subprocess.run(
        [tools_python, "-m", "pip", "install", "--disable-pip-version-check", requirement],
        cwd=root,
        check=True,
    )
    uv_version = subprocess.check_output([uv, "--version"], text=True).split()[1]

    environment = os.environ.copy()
    environment["UV_PYTHON_DOWNLOADS"] = "never"
    subprocess.run(
        [uv, "lock", "--python", sys.executable],
        cwd=root,
        env=environment,
        check=True,
    )
    subprocess.run(
        [
            uv, "export", "--frozen", "--all-groups", "--no-emit-project",
            "--format", "requirements-txt", "--no-header",
            "--output-file", "requirements.lock",
        ],
        cwd=root,
        env=environment,
        check=True,
        stdout=subprocess.DEVNULL,
    )
    version_file.write_text(f"{uv_version}\n", encoding="utf-8")
    print(json.dumps({
        "python": sys.version.split()[0],
        "uv": uv_version,
        "lockfile": "uv.lock",
        "pip_requirements": "requirements.lock",
    }, indent=2))


if __name__ == "__main__":
    main()

