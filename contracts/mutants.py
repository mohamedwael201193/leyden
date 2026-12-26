"""Breaks a contract in many small ways, one at a time, and counts how many of them its tests notice.

Works on copies in a temporary folder, a few at the same time. The real files are never touched. It takes about 20 minutes.
    python contracts/mutants.py jar
    python contracts/mutants.py allowance        and the same for tab, price and quantum
    python contracts/mutants.py jar 0 20        only the first twenty
"""
import concurrent.futures as cf
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = sys.argv[1] if len(sys.argv) > 1 else 'jar'
FILES = ['lib.rs', 'bill.rs'] if NAME == 'jar' else ['lib.rs']
# The allowance reads bills with the jar's own file. The others stand alone.
CRATES = ('jar', 'allowance') if NAME in ('jar', 'allowance') else (NAME,)
WORKERS = 2

SWAPS = [
    (r' >= ', ' > '), (r' <= ', ' < '), (r'(?<![=<>-]) > (?!=)', ' >= '), (r'(?<![=<>-]) < (?!=)', ' <= '),
    (r' == ', ' != '), (r' != ', ' == '), (r' \|\| ', ' && '), (r' && ', ' || '), (r' \+= ', ' -= '), (r' -= ', ' += '),
    (r'(?<=[\w)]) \+ (?=[\w(])', ' - '), (r'(?<=[\w)]) - (?=[\w(])', ' + '),
    (r'\n +\w[\w.]*\.require_auth\(\);', '\n'), (r'\n +return Err\(Error::\w+\);', '\n'),
    (r'\n +settle\(&env[^;]*;', '\n'), (r'\n +send\(&?env[^;]*;', '\n'),
    (r'\n +keep\(&env[^;]*;', '\n'), (r'\n +money\(&env\)\.transfer\([^;]*;', '\n'),
]


def mutants(name, body):
    end = body.index('#[cfg(test)]') if '#[cfg(test)]' in body else len(body)
    for pat, new in SWAPS:
        for m in re.finditer(pat, body[:end]):
            line = body[body.rfind('\n', 0, m.start() + 1) + 1: body.find('\n', m.start() + 1)]
            if line.strip().startswith('//') or 'fn ' in line and '->' in line:
                continue
            yield name, m.start(), body[:m.start()] + new + body[m.end():], line.strip()[:90], m.group().strip()[:40], new.strip()


every = []
for name in FILES:
    with open(f'{HERE}/{NAME}/src/{name}', encoding='utf8') as f:
        every += mutants(name, f.read())
first, last = (int(x) for x in sys.argv[2:4]) if len(sys.argv) > 3 else (0, len(every))
picked = every[first:last]
print(f'{len(every)} possible breaks, trying {len(picked)}', flush=True)


def prepare(worker):
    d = f'{tempfile.gettempdir()}/leyden-mutants-{NAME}/{worker}'
    for crate in CRATES:
        os.makedirs(f'{d}/{crate}', exist_ok=True)
        for f in ('Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'):
            shutil.copy(f'{HERE}/{crate}/{f}', f'{d}/{crate}/{f}')
        shutil.rmtree(f'{d}/{crate}/src', ignore_errors=True)
        shutil.copytree(f'{HERE}/{crate}/src', f'{d}/{crate}/src')
    return f'{d}/{NAME}'


def run(job):
    worker, jobs = job
    d = prepare(worker)
    out = []
    for name, _, text, line, old, new in jobs:
        with open(f'{d}/src/{name}', 'w', encoding='utf8', newline='\n') as f:
            f.write(text)
        try:
            r = subprocess.run(['cargo', 'test', '--quiet'], cwd=d, capture_output=True, text=True, encoding='utf8', errors='replace', timeout=200)
            state = 'missed' if r.returncode == 0 else 'no program' if 'could not compile' in r.stdout + r.stderr else 'noticed'
        except subprocess.TimeoutExpired:
            state = 'noticed'
        out.append((state, name, line, old, new))
        shutil.copy(f'{HERE}/{NAME}/src/{name}', f'{d}/src/{name}')
    return out


with cf.ThreadPoolExecutor(WORKERS) as pool:
    results = [r for part in pool.map(run, [(i, picked[i::WORKERS]) for i in range(WORKERS)]) for r in part]
count = {s: sum(1 for r in results if r[0] == s) for s in ('noticed', 'missed', 'no program')}
print(f"{count['noticed']} of {count['noticed'] + count['missed']} noticed ({count['no program']} more did not compile)")
for state, name, line, old, new in results:
    if state == 'missed':
        print(f'missed in {name}: {old!r} became {new!r}   {line}')
