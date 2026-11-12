#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
GitHub 设备码授权 + 自动推送（无需手动创建 PAT、无需把 token 贴到聊天）。

  python scripts/device_login_push.py init   # 申请设备码，打印给用户
  python scripts/device_login_push.py wait   # 后台轮询，用户确认后自动推送

原理：github.com 的 OAuth Device Flow。用的是 GitHub CLI 公开 client_id，
用户会在浏览器看到「Authorize GitHub CLI」，授权范围仅 public_repo。
拿到 access_token 后只放在内存里，通过环境变量传给 push_via_api.py。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE = Path(tempfile.gettempdir()) / "wb_github_device_state.json"
CLIENT_ID = "178c6fc778ccc68e1d6a"  # GitHub CLI 的公开 OAuth App client_id
SCOPE = "public_repo"
DEVICE_URL = "https://github.com/login/device/code"
TOKEN_URL = "https://github.com/login/oauth/access_token"


def post_form(url: str, data: dict) -> dict:
    body = urllib.parse.urlencode(data).encode("ascii")
    req = urllib.request.Request(
        url, data=body, method="POST",
        headers={"Accept": "application/json",
                 "Content-Type": "application/x-www-form-urlencoded",
                 "User-Agent": "subject2-white-model-uploader"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def init() -> int:
    d = post_form(DEVICE_URL, {"client_id": CLIENT_ID, "scope": SCOPE})
    if "user_code" not in d:
        print("申请设备码失败:", d)
        return 1
    state = {
        "device_code": d["device_code"],
        "user_code": d["user_code"],
        "interval": d.get("interval", 5),
        "expires_at": time.time() + d.get("expires_in", 900),
    }
    STATE.write_text(json.dumps(state), encoding="utf-8")
    print(f"USER_CODE={state['user_code']}")
    print(f"VERIFICATION_URI={d['verification_uri']}")
    print(f"EXPIRES_IN={d.get('expires_in')}s")
    return 0


def wait() -> int:
    if not STATE.exists():
        print("没有待确认的设备码，请先运行 init")
        return 1
    s = json.loads(STATE.read_text(encoding="utf-8"))
    interval = s["interval"]
    print(f"等待用户确认 {s['user_code']}（最长 {int(s['expires_at']-time.time())} 秒）...", flush=True)
    while time.time() < s["expires_at"]:
        time.sleep(interval)
        try:
            d = post_form(TOKEN_URL, {
                "client_id": CLIENT_ID,
                "device_code": s["device_code"],
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
            })
        except Exception as e:
            print("轮询网络异常，重试:", e, flush=True)
            continue
        err = d.get("error")
        if err == "authorization_pending":
            continue
        if err == "slow_down":
            interval += 5
            continue
        if err:
            print("授权结束但未成功:", err, d.get("error_description", ""), flush=True)
            STATE.unlink(missing_ok=True)
            return 1
        token = d.get("access_token")
        if not token:
            print("响应里没有 access_token:", d, flush=True)
            return 1
        print("授权成功，开始推送两个分支...", flush=True)
        STATE.unlink(missing_ok=True)
        env = os.environ.copy()
        env["GITHUB_TOKEN"] = token          # 只经内存/环境变量传递，不落盘
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "push_via_api.py")],
                           cwd=ROOT, env=env)
        return r.returncode
    print("设备码已过期，请重新运行 init", flush=True)
    STATE.unlink(missing_ok=True)
    return 1


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "init"
    sys.exit(init() if cmd == "init" else wait())
