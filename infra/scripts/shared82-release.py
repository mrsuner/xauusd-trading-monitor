#!/usr/bin/env python3
"""Scoped xauusd entry point; original infra stays authoritative."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys

HERE=Path(__file__).resolve().parent
HELPER=HERE/'shared82.py'
CENTRAL=Path('/opt/infra/platform82/maintenance/release.py')
PROJECT='xauusd'
COMPOSE_PROJECT='xauusd-shared82'
HOST='vps-e29d0240'
STATUS_FORMAT='{"Name":{{json .Names}},"State":{{json .State}},"Status":{{json .Status}},"Image":{{json .Image}}}'

def require_host(message):
    if socket.gethostname()!=HOST:
        raise SystemExit(message)

def status():
    require_host('Runtime status is only available on VPS8 (vps-e29d0240); use config/images locally.')
    env={k:v for k,v in os.environ.items() if k in ('PATH','HOME','LANG','LC_ALL','TMPDIR','DOCKER_CONFIG')}
    result=subprocess.run(['docker','--context','default','ps','--all','--filter','label=com.docker.compose.project='+COMPOSE_PROJECT,'--format',STATUS_FORMAT],env=env,capture_output=True,text=True,timeout=30)
    if result.returncode:raise SystemExit('Runtime inspection failed; private output suppressed.')
    try:
        text=result.stdout.strip()
        rows=json.loads(text) if text.startswith('[') else [json.loads(line) for line in text.splitlines() if line]
        sanitized=[]
        for row in rows:
            health=re.search(r'\((healthy|unhealthy|health: starting)\)',row.get('Status') or '')
            sanitized.append({'Name':row.get('Name'),'State':row.get('State'),'Health':health.group(1) if health else None,'Image':row.get('Image')})
    except (AttributeError,TypeError,ValueError):raise SystemExit('Runtime inspection failed; private output suppressed.') from None
    print(json.dumps(sanitized))

def main():
    args=sys.argv[1:]
    if args and args[0] in ('config','images'):
        os.execv(sys.executable,[sys.executable,str(HELPER),*args])
    if args==['status']:
        status()
        return
    require_host('Normal release controller is only available on VPS8 (vps-e29d0240).')
    if not CENTRAL.is_file():
        raise SystemExit('Normal release controller must be installed on VPS8. Use the local config/images commands for preparation.')
    if any(a=='--project' or a.startswith('--project=') for a in args):
        raise SystemExit('Project scope is fixed by this original-project entry point.')
    os.execv(sys.executable,[sys.executable,str(CENTRAL),*args,'--project',PROJECT])

if __name__=='__main__':main()
