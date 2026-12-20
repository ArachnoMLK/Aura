# -*- coding: utf-8 -*-
"""Vérifie que les scripts de l'interface se chargent ensemble : deux fichiers qui déclarent le même nom (const, let, class)
font ignorer tout le second par le navigateur, sans message visible. Lancé au début de tests/pc.py."""
import os, re, subprocess, sys, tempfile

AURA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def check():
    html = open(os.path.join(AURA, "static", "index.html"), encoding="utf-8").read()
    names = re.findall(r'<script src="/static/([\w.-]+\.js)', html)
    seen, bad = {}, []
    for n in names:
        src = open(os.path.join(AURA, "static", n), encoding="utf-8").read()
        for kind, x in re.findall(r"^(const|let|class|function|async function) ([A-Za-z_$][\w$]*)", src, re.M):
            if x in seen and seen[x][0] != n:
                bad.append(f"{x} : déclaré dans {seen[x][0]} et {n}")
            seen.setdefault(x, (n, kind))
    with tempfile.TemporaryDirectory() as d:                       # les déclarations groupées (const a = 1, b = 2) : node les voit
        p = os.path.join(d, "tout.js")
        open(p, "w", encoding="utf-8").write("\n".join(re.sub(r"^'use strict';", "", open(os.path.join(AURA, "static", n), encoding="utf-8").read(), flags=re.M) for n in names))
        r = subprocess.run(["node", "--check", p], capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode:
            bad.append("\n".join(x for x in r.stderr.splitlines() if "Error" in x) or r.stderr[:300])
    def lang(*o):
        r = subprocess.run(["node", "--expose-internals", os.path.join(AURA, "outils", "lang", "traduire.js"), *o], capture_output=True, text=True, encoding="utf-8")
        return r if not r.returncode else bad.append("traduction : " + r.stderr[-300:])
    r = lang("--manque")                                           # un texte français sans traduction anglaise
    ok = set(open(os.path.join(AURA, "outils", "lang", "neutres.txt"), encoding="utf-8").read().splitlines())
    bad += [f"pas de traduction anglaise : {x}" for x in (r.stdout.splitlines() if r else []) if x not in ok]
    lang()                                                         # static/en/ est toujours refait à partir de static/
    return names, bad


if __name__ == "__main__":
    names, bad = check()
    print(f"  {'ÉCHEC' if bad else 'OK '} {len(names)} scripts chargés ensemble" + ("".join("\n     " + b for b in bad)))
    sys.exit(1 if bad else 0)
