"""Run the YAVR fresh-process suite. No third-party Python dependencies."""
import argparse
import datetime
import hashlib
import json
import math
import platform
import random
import shlex
import shutil
import statistics
import subprocess
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
# (version command, build command or empty string, command followed by one input)
TOOLS = {
    'YAVR': ('node yavr --version', 'node yavr build work.yavr --entry work -o native', './native'),
    'C': ('gcc --version', 'gcc -std=c11 -O3 work.c -o c', './c'),
    'C++': ('g++ --version', 'g++ -std=c++20 -O3 work.cpp -o cpp', './cpp'),
    'Rust': ('rustc --version', 'rustc -O work.rs -o rust', './rust'),
    'Go': ('go version', 'go build -o goapp work.go', './goapp'),
    'Java': ('javac -version', 'javac Work.java', 'java -cp . Work'),
    'C#': ('mcs --version', 'mcs -optimize+ Work.cs -out:dotnet.exe', 'mono dotnet.exe'),
    'JavaScript': ('node -v', '', 'node work.js'),
    'TypeScript': ('tsc -v', 'tsc work.ts --target ES2022 --strict --skipLibCheck --outDir ts', 'node ts/work.js'),
    'Python': ('python3 --version', '', 'python3 work.py'),
    'Ruby': ('ruby --version', '', 'ruby work.rb'),
    'PHP': ('php -v', '', 'php work.php'),
    'Lua': ('lua -v', '', 'lua work.lua'),
    'Perl': ('perl -e "print $^V"', '', 'perl work.pl'),
    'Tcl': ('tclsh version.tcl', '', 'tclsh work.tcl'),
    'AWK': ('mawk -W version', '', 'mawk -f work.awk'),
    'OCaml': ('ocamlopt -version', 'ocamlopt -O3 -o ocaml work.ml', './ocaml'),
    'Pascal': ('fpc -iV', 'fpc -O3 -opascal work.pas', './pascal'),
    'Fortran': ('gfortran --version', 'gfortran -O3 -o fortran work.f90', './fortran'),
    'Zig': ('zig version', 'zig build-exe -O ReleaseFast work.zig -femit-bin=zigapp', './zigapp')
}
CASES = {'startup': 8, 'recursion': 28, 'gcd': 50000, 'bytes': 1000000}

def reference(n):
    if n < 32:
        a,b = 0,1
        for _ in range(n):
            a,b = b,a+b
        return a
    if n < 100000:
        return sum(math.gcd(i,65535) for i in range(1,n+1))
    # Every cycle of 256 visits each possible byte once.
    cycles, tail = divmod(n,256)
    return cycles*sum(range(128,256)) + sum(x for i in range(tail) if (x:=(73*i+19)%256) >= 128)

def command(s,folder,timeout=180):
    p = subprocess.run(shlex.split(s),cwd=folder,text=True,stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT,timeout=timeout)
    if p.returncode:
        raise RuntimeError(s+' failed: '+p.stdout[-600:])
    return p.stdout.strip()

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--only',nargs='+',choices=list(TOOLS))
    ap.add_argument('--trials',type=int,default=30)
    ap.add_argument('--out',default='results.json',type=Path)
    args=ap.parse_args()
    if args.trials<1: ap.error('Use at least one trial')
    seed=20261218
    rng=random.Random(seed)
    cpu=platform.processor()
    if Path('/proc/cpuinfo').exists():
        cpu=next((l.split(':',1)[1].strip() for l in Path('/proc/cpuinfo').read_text().splitlines() if l.startswith('model name')),cpu)
    results={'schema':1,'date':datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
             'cpu':cpu,'os':platform.system()+' '+platform.machine(),'seed':seed,
             'metric':'fresh-process elapsed nanoseconds including startup, input and output',
             'trials':args.trials,'warmups':2,'cases':CASES,'answers':{k:reference(n) for k,n in CASES.items()},
             'languages':{},'unavailable':[],'order':[],'sha256':{}}
    with tempfile.TemporaryDirectory() as d:
        temp=Path(d)
        files=[p for p in HERE.iterdir() if p.is_file() and p.suffix not in ('.md','.json')]
        files+=[ROOT/x for x in ['yavr','package.json','native.mjs','docs/check.mjs','docs/infer.mjs','docs/project.mjs','docs/standard.mjs','docs/yavr.mjs']]
        for p in files:
            dest=temp/(p.name if p.parent==HERE else p.relative_to(ROOT))
            dest.parent.mkdir(exist_ok=True)
            shutil.copyfile(p,dest)
            results['sha256'][str(p.relative_to(ROOT))]=hashlib.sha256(p.read_bytes()).hexdigest()
        (temp/'version.tcl').write_text('puts [info patchlevel]')
        def sample(lang,k):
            row=results['languages'][lang]
            cmd=shlex.split(row['run'])+[str(CASES[k])]
            start=time.perf_counter_ns()
            p=subprocess.run(cmd,cwd=temp,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=20)
            elapsed=time.perf_counter_ns()-start
            if p.returncode or p.stdout.strip()!=str(results['answers'][k]).encode():
                raise RuntimeError(f'{lang} {k} returned {p.stdout!r}: {p.stderr[:300]!r}')
            return elapsed
        for lang in args.only or TOOLS:
            version,build,run=TOOLS[lang]
            if not shutil.which(version.split()[0]):
                results['unavailable'].append(lang)
                print('Unavailable:',lang,flush=True)
                continue
            v=command(version,temp).splitlines()[0]
            if lang=='YAVR': v+=' / '+command('cc --version',temp).splitlines()[0]
            if lang=='TypeScript':v+=' / Node '+command('node -v',temp)
            if lang=='Java':v+=' / '+command('java -version',temp).splitlines()[0]
            if lang=='C#':v+=' / '+command('mono --version',temp).splitlines()[0]
            print(lang,v,flush=True)
            if build:command(build,temp)
            results['languages'][lang]={'version':v,'build':build,'run':run,'samples':{k:[] for k in CASES}}
            for k in CASES:
                for _ in range(2):sample(lang,k)
        if not results['languages']: raise RuntimeError('No supported toolchains')
        for trial in range(args.trials):
            order=[(lang,k) for lang in results['languages'] for k in CASES]
            rng.shuffle(order)
            results['order'].append(order)
            for lang,k in order:
                results['languages'][lang]['samples'][k].append(sample(lang,k))
            print('Round',trial+1,flush=True)
        for lang,row in results['languages'].items():
            row['median_ms']={k:statistics.median(ns)/1e6 for k,ns in row['samples'].items()}
            row['p95_ms']={k:sorted(ns)[math.ceil(.95*len(ns))-1]/1e6 for k,ns in row['samples'].items()}
            print(lang,*(round(v,3) for v in row['median_ms'].values()))
        args.out.write_text(json.dumps(results,indent=2)+'\n')

if __name__=='__main__':main()
