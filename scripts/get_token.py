#!/usr/bin/env python3
"""get_token.py — Extract the local WorkBuddy controller identity (Windows, zero dependencies).

Data sources (local files/memory, read-only, nothing leaves this machine except later
calls to the WorkBuddy cloud API made by the user):
  - Device identity: <WORKBUDDY_CONFIG_DIR>/auth/workbuddy-desktop.device-report
    (plain text: deviceId + deviceName + userId)
  - Access token: account JWT in the running WorkBuddy desktop process memory,
    matched by payload.sub == userId from device-report to avoid picking an unrelated JWT.

Usage:
  python get_token.py                  # print identity summary (never prints full token)
  python get_token.py config.json      # write token + defaultPeerDeviceId into config.json
  python get_token.py --json           # print a single JSON object on stdout (used by server/autoconfig.mjs)
  python get_token.py --json --out <config.json>

Environment:
  XDESK_TOKEN / XDESK_API_BASE   optional manual overrides (also the fallback on non-Windows).
  WORKBUDDY_CONFIG_DIR           overrides ~/.workbuddy config directory.

Requirement: WorkBuddy desktop installed, logged in with the same account you use to remote control.
"""
import base64
import ctypes
import json
import os
import re
import subprocess
import sys
import time

JWT = re.compile(rb'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}')
MIN_LEN = 800


def config_dir():
    return (os.environ.get('WORKBUDDY_CONFIG_DIR') or os.environ.get('CODEBUDDY_CONFIG_DIR')
            or os.path.join(os.path.expanduser('~'), '.workbuddy'))


def device_report_path():
    return os.path.join(config_dir(), 'auth', 'workbuddy-desktop.device-report')


UUID_RE = re.compile(r'^[0-9a-fA-F-]{36}$')

if os.name == 'nt':
    import ctypes.wintypes as wt
    k32 = ctypes.WinDLL('kernel32', use_last_error=True)
    k32.OpenProcess.restype = wt.HANDLE
    k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    k32.VirtualQueryEx.restype = ctypes.c_size_t
    k32.VirtualQueryEx.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
    k32.ReadProcessMemory.restype = wt.BOOL
    k32.ReadProcessMemory.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
    k32.CloseHandle.argtypes = [wt.HANDLE]

    class MBI(ctypes.Structure):
        _fields_ = [
            ('BaseAddress', ctypes.c_ulonglong), ('AllocationBase', ctypes.c_ulonglong),
            ('AllocationProtect', wt.DWORD), ('PartitionId', wt.WORD),
            ('RegionSize', ctypes.c_ulonglong), ('State', wt.DWORD),
            ('Protect', wt.DWORD), ('Type', wt.DWORD),
        ]

    PROCESS_QUERY_INFORMATION = 0x0400
    PROCESS_VM_READ = 0x0010
    PROT_READABLE = {0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80}


def read_device_report():
    """Return (deviceId, deviceName, userId) or (None, None, None)."""
    try:
        with open(device_report_path(), encoding='utf8') as f:
            raw = f.read()
        fields = [x.strip() for x in raw.split('\x1f')]
        if len(fields) >= 3 and UUID_RE.match(fields[0]) and UUID_RE.match(fields[2]):
            return fields[0], fields[1], fields[2]
    except OSError:
        pass
    return None, None, None


def jwt_payload(token):
    try:
        p = token.split('.')[1].replace('-', '+').replace('_', '/')
        return json.loads(base64.b64decode(p + '=' * (-len(p) % 4)))
    except Exception:
        return {}


def find_workbuddy_pids():
    if os.name != 'nt':
        return []
    out = subprocess.run(['tasklist', '/FO', 'CSV', '/NH'], capture_output=True).stdout.decode('gbk', 'ignore')
    pids = []
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) >= 2 and parts[0].lower().startswith('workbuddy'):
            try:
                pids.append(int(parts[1]))
            except ValueError:
                pass
    return pids


def scan_tokens(pid):
    if os.name != 'nt':
        return
    h = k32.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
    if not h:
        return
    try:
        addr = 0
        mbi = MBI()
        buf = ctypes.create_string_buffer(1 << 21)
        while addr < 0x7FFFFFFFFFFF:
            if not k32.VirtualQueryEx(h, ctypes.c_void_p(addr), ctypes.byref(mbi), ctypes.sizeof(mbi)):
                break
            base, size = mbi.BaseAddress, mbi.RegionSize
            if mbi.State == 0x1000 and (mbi.Protect & 0xFF) in PROT_READABLE and not (mbi.Protect & 0x100) and size <= (1 << 30):
                off = 0
                while off < size:
                    n = min(1 << 21, size - off)
                    got = ctypes.c_size_t(0)
                    if k32.ReadProcessMemory(h, ctypes.c_void_p(base + off), buf, n, ctypes.byref(got)) and got.value:
                        for m in JWT.finditer(buf.raw[:got.value]):
                            yield m.group().decode('latin1')
                    off += n
            addr = base + size
    finally:
        k32.CloseHandle(h)


def pick_token(user_id):
    """Prefer account JWTs (payload.sub == userId from device-report), longest first, not expired."""
    now = int(time.time())
    cands = set()
    env_tok = os.environ.get('XDESK_TOKEN', '').strip()
    if env_tok:
        cands.add(env_tok)
    for pid in find_workbuddy_pids():
        for t in scan_tokens(pid):
            if len(t) >= MIN_LEN:
                cands.add(t)
    scored = []
    for t in cands:
        p = jwt_payload(t)
        if p.get('exp') and p['exp'] <= now + 30:
            continue
        match = (user_id and p.get('sub') == user_id) or (not user_id and p.get('device_id'))
        scored.append((1 if match else 0, len(t), t))
    scored.sort(key=lambda x: (x[0], x[1]))
    return scored[-1][2] if scored and scored[-1][0] == 1 else None


def build_result():
    device_id, device_name, user_id = read_device_report()
    token = pick_token(user_id)
    if not token:
        return None
    p = jwt_payload(token)
    account = p.get('preferred_username') or p.get('nickname') or p.get('sub') or ''
    return {
        'token': token,
        'deviceId': p.get('device_id') or device_id,
        'localDeviceId': device_id,
        'deviceName': device_name,
        'userId': p.get('sub') or user_id,
        'account': account,
        'exp': p.get('exp'),
        'apiBase': os.environ.get('XDESK_API_BASE', 'https://www.codebuddy.cn'),
    }


def main():
    args = sys.argv[1:]
    as_json = '--json' in args
    out_path = None
    if '--out' in args:
        i = args.index('--out')
        if i + 1 < len(args):
            out_path = args[i + 1]
    positional = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] != '--out')]
    if not out_path and positional:
        out_path = positional[0]

    res = build_result()
    if not res:
        msg = 'No matching account token found. Please open and sign in to the WorkBuddy desktop client, then retry.'
        if as_json:
            print(json.dumps({'error': msg}, ensure_ascii=False))
        else:
            print('错误: ' + msg, file=sys.stderr)
        sys.exit(2)

    if out_path:
        cfg = {}
        try:
            with open(out_path, encoding='utf-8') as f:
                cfg = json.load(f)
        except Exception:
            pass
        cfg['token'] = res['token']
        if res['deviceId']:
            cfg['defaultPeerDeviceId'] = res['deviceId']
        cfg.setdefault('apiBase', res['apiBase'])
        parent = os.path.dirname(os.path.abspath(out_path))
        os.makedirs(parent, exist_ok=True)
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
        try:
            os.chmod(out_path, 0o600)
        except OSError:
            pass

    if as_json:
        out = dict(res)
        if out_path:
            out['configPath'] = os.path.abspath(out_path)
        print(json.dumps(out, ensure_ascii=False))
        return

    if res['localDeviceId']:
        print(f'本机身份（device-report）: deviceId={res["localDeviceId"]}  deviceName={res["deviceName"]}')
    print(f'账号: {res["account"]}')
    if out_path:
        print(f'已写入 {out_path}（token + defaultPeerDeviceId）')
    else:
        print('令牌已就绪（未打印原文；如需导出请加 --json 或传入配置文件路径）')


if __name__ == '__main__':
    main()
