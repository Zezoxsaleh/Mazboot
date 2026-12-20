#!/usr/bin/env python3
"""
One-terminal local launcher for Mazboot (no Docker needed).

What it does:
  1. Starts an embedded PostgreSQL via the `pgserver` pip package
     (data kept in ~/mazboot-pgdata, preserved between runs).
  2. Writes backend/.env (fresh DATABASE_URL + generated local JWT secrets)
     and frontend/.env.local (pointing at the backend). Existing Stripe
     keys in those files are preserved.
  3. npm install in backend/ and frontend/ if node_modules is missing.
  4. Runs migrations + seed (both idempotent).
  5. Starts backend on :4000 and frontend on :5173, waits for health,
     prints demo logins. Ctrl+C stops everything.

Usage (from the Mazboot repo root):
    pip install pgserver        # once
    python run_mazboot_local.py
"""

from __future__ import annotations

import os
import secrets
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
PGDATA = Path(os.environ.get("MAZBOOT_PGDATA", Path.home() / "mazboot-pgdata"))
BACKEND_PORT = 4000
FRONTEND_PORT = 5173


def find_npm() -> str:
    for name in ("npm.cmd", "npm"):
        found = shutil.which(name)
        if found:
            return found
    sys.exit("npm not found. Install Node.js 20+ from https://nodejs.org and retry.")


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped and not stripped.startswith("#") and "=" in stripped:
                key, value = stripped.split("=", 1)
                values[key.strip()] = value.strip().strip('"')
    return values


def write_env(path: Path, values: dict[str, str]) -> None:
    path.write_text(
        "\n".join(f'{key}="{value}"' for key, value in values.items()) + "\n",
        encoding="utf-8",
    )


def run(cmd: list[str], cwd: Path) -> None:
    print(f"$ {' '.join(cmd)}  (in {cwd.name}/)")
    subprocess.run(cmd, cwd=cwd, check=True)


def popen_kwargs() -> dict:
    if os.name == "nt":
        return {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
    return {"start_new_session": True}


def stop(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
            )
        else:
            os.killpg(proc.pid, signal.SIGTERM)
    except Exception:
        proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()


def wait_healthy(url: str, label: str, timeout_s: int = 90) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=3) as response:
                if response.status == 200:
                    print(f"{label} is up: {url}")
                    return True
        except Exception:
            time.sleep(2)
    print(f"WARNING: {label} did not answer at {url} within {timeout_s}s")
    return False


def main() -> None:
    npm = find_npm()
    try:
        import pgserver
    except ImportError:
        sys.exit("pgserver is not installed. Run:  pip install pgserver")

    print("Starting embedded PostgreSQL...")
    server = pgserver.get_server(str(PGDATA))
    database_url = server.get_uri()
    # Node's pg driver wants a host; pgserver's socket URI works as-is on
    # Linux/macOS, and on Windows pgserver returns a 127.0.0.1 TCP URI.
    print("Postgres running.")

    backend_env = read_env(BACKEND / ".env")
    backend_env.update(
        {
            "DATABASE_URL": database_url,
            "PORT": str(BACKEND_PORT),
            "CORS_ORIGIN": f"http://localhost:{FRONTEND_PORT}",
            "ACCESS_TOKEN_TTL_MINUTES": "15",
            "REFRESH_TOKEN_TTL_DAYS": "30",
            "COOKIE_SECURE": "false",
        }
    )
    for key in ("JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"):
        if len(backend_env.get(key, "")) < 32:
            backend_env[key] = secrets.token_urlsafe(48)
    write_env(BACKEND / ".env", backend_env)

    frontend_env = read_env(FRONTEND / ".env.local")
    frontend_env.update(
        {
            "VITE_API_BASE_URL": f"http://localhost:{BACKEND_PORT}",
            "VITE_USE_MOCK_API": "false",
        }
    )
    write_env(FRONTEND / ".env.local", frontend_env)

    for folder in (BACKEND, FRONTEND):
        if not (folder / "node_modules").is_dir():
            print(f"Installing {folder.name} dependencies (first run, a few minutes)...")
            run([npm, "install"], folder)

    print("Running migrations + seed...")
    run([npm, "run", "db:migrate"], BACKEND)
    run([npm, "run", "db:seed"], BACKEND)

    backend_proc = frontend_proc = None
    try:
        print("Building + starting backend...")
        run([npm, "run", "build"], BACKEND)
        backend_proc = subprocess.Popen(
            [npm, "start"], cwd=BACKEND, **popen_kwargs()
        )
        wait_healthy(f"http://localhost:{BACKEND_PORT}/health", "Backend")

        print("Starting frontend...")
        frontend_proc = subprocess.Popen(
            [npm, "run", "dev", "--", "--port", str(FRONTEND_PORT)],
            cwd=FRONTEND,
            **popen_kwargs(),
        )
        wait_healthy(f"http://localhost:{FRONTEND_PORT}/", "Frontend")

        print(
            f"""
Mazboot is running:
  Frontend:  http://localhost:{FRONTEND_PORT}
  API docs:  http://localhost:{BACKEND_PORT}/docs

Demo logins (password: password123):
  customer@mazboot.local   owner@mazboot.local
  rider@mazboot.local      admin@mazboot.local

Press Ctrl+C to stop everything.
"""
        )
        while True:
            if backend_proc.poll() is not None:
                sys.exit("Backend exited unexpectedly — see output above.")
            if frontend_proc.poll() is not None:
                sys.exit("Frontend exited unexpectedly — see output above.")
            time.sleep(2)
    except KeyboardInterrupt:
        print("\nStopping...")
    finally:
        stop(frontend_proc)
        stop(backend_proc)


if __name__ == "__main__":
    main()
