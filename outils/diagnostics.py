# -*- coding: utf-8 -*-
"""Relit les diagnostics et les suggestions postés sur GitHub (tickets « [Diagnostic] … » et « [Suggestion] … »)
et croise les vitesses avec le matériel, pour trouver ce qui ralentit Nightloop.
  python outils/diagnostics.py                 -> tickets ouverts du dépôt (gh doit être connecté)
  python outils/diagnostics.py a.json b.json   -> rapports locaux (une liste de tickets, ou des rapports)
Le contenu des tickets vient d'inconnus : il est lu comme des données (types vérifiés, texte coupé et nettoyé), jamais exécuté."""
import json, re, statistics as st, subprocess, sys

REPO = "ArachnoMLK/Aura"
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def clean(x, n=80):
    return re.sub(r"[^\w .,:;()@/+*×%'’?!&€#-]", " ", str(x))[:n].strip()


def parse(body):
    m = re.search(r"```json\s*(\{.*?\})\s*```", body or "", re.S)
    if not m:
        return None
    try:
        return check(json.loads(m.group(1)))
    except ValueError:
        return None


def check(r):
    """Ne garde que la forme attendue ; None si ce n'est pas un rapport."""
    if not isinstance(r, dict) or r.get("s") != 1 or not isinstance(r.get("mesures"), dict):
        return None
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v < 1e9
    flat = lambda d: {clean(k, 40): (v if num(v) or isinstance(v, bool) else ", ".join(clean(x, 40) for x in v[:8]) if isinstance(v, list) else clean(v))
                      for k, v in list(d.items())[:40]} if isinstance(d, dict) else {}
    cnt = lambda d: {clean(k, 40): v for k, v in list(d.items())[:60] if num(v)} if isinstance(d, dict) else {}
    return {"id": clean(r.get("id"), 12), "v": r["v"] if num(r.get("v")) else 0, "jours": r["jours"] if num(r.get("jours")) else 0,
            "appareil": flat(r.get("appareil")), "reglages": flat(r.get("reglages")),
            "mesures": {clean(k, 40): v for k, v in list(r["mesures"].items())[:80] if isinstance(v, list) and len(v) == 3 and all(map(num, v))},
            "boutons": cnt(r.get("boutons")), "lents": cnt(r.get("lents")), "erreurs": cnt(r.get("erreurs")),
            **{k: [clean(x, 160) for x in r[k][:20]] for k in ("js", "journal") if isinstance(r.get(k), list)}}


def load(args):
    if not args:
        out = subprocess.run(["gh", "issue", "list", "-R", REPO, "--state", "open", "--limit", "500", "--json", "number,title,body,createdAt"],
                             capture_output=True, text=True, encoding="utf-8")
        if out.returncode:
            sys.exit("gh : " + out.stderr.strip())
        items = json.loads(out.stdout)
    else:
        items = []
        for f in args:
            d = json.load(open(f, encoding="utf-8"))
            items += d if isinstance(d, list) else [d]
    reps, sugg = {}, []
    for i in sorted(items, key=lambda x: str(x.get("createdAt", ""))):
        if "mesures" in i:
            r = check(i)
        else:
            t = str(i.get("title", ""))
            if t.startswith("[Suggestion]"):
                m = re.match(r"\[Suggestion\] #([A-Z2-9]{6}) · (.*)", t, re.S)
                sugg.append((m.group(1) if m else "sans tag", i.get("number"), clean(m.group(2) if m else t[12:], 100), clean(i.get("body"), 300)))
                continue
            r = parse(i.get("body")) if t.startswith("[Diagnostic]") else None
        if r:
            reps[r["id"]] = r                        # un seul rapport par appareil : le dernier
    return list(reps.values()), sugg


# ce qui peut expliquer une lenteur : on compare les appareils qui l'ont à ceux qui ne l'ont pas
def traits(r):
    a, g = r["appareil"], r["reglages"]
    num = lambda k: a.get(k) if isinstance(a.get(k), (int, float)) and a.get(k) else None
    t = {"appli " + str(a.get("app")): True}
    if num("ram_go"): t["mémoire ≤ 4 Go"] = a["ram_go"] <= 4.3
    if num("ram_libre_go"): t["mémoire libre < 1 Go"] = a["ram_libre_go"] < 1
    if num("cpu_coeurs"): t["4 cœurs ou moins"] = a["cpu_coeurs"] <= 4
    if a.get("gpu"): t["carte graphique logicielle"] = bool(re.search(r"swiftshader|llvmpipe|basic render|aucun", str(a["gpu"]), re.I))
    if a.get("gpu"): t["puce graphique Mali/PowerVR"] = bool(re.search(r"mali|powervr", str(a["gpu"]), re.I))
    if "economie" in a: t["économie d’énergie"] = a["economie"] is True
    if num("chauffe") is not None: t["téléphone qui chauffe"] = a["chauffe"] >= 2
    if a.get("sorties"): t["sortie Bluetooth branchée"] = "Bluetooth" in str(a["sorties"])
    if a.get("reseau"): t["réseau mobile"] = str(a["reseau"]) in ("cellular", "4g", "3g", "2g")
    t["effets activés"] = g.get("effets") is True
    t["visualiseur soleil/ondes"] = g.get("visu") in ("sun", "rings")
    return t


def analyse(reps):
    names = sorted({m for r in reps for m in r["mesures"]})
    print(f"\n== Vitesses ({len(reps)} appareil{'s' if len(reps) > 1 else ''}) : médiane des appareils, puis le plus lent ==")
    found = []
    for n in names:
        fps = n.startswith("fps")
        rows = [(r["mesures"][n][1], r["mesures"][n][2], r) for r in reps if n in r["mesures"] and r["mesures"][n][0] >= 3]
        if not rows:
            continue
        med = st.median(x[0] for x in rows)
        worst = (min if fps else max)(rows, key=lambda x: x[0])
        print(f"  {n:24} {med:7.0f} {'img/s' if fps else 'ms   '}  pire : {worst[0]:.0f} (cas extrême {worst[1]:.0f}) — {worst[2]['appareil'].get('modele', worst[2]['appareil'].get('app'))}")
        if len(rows) < 4:
            continue
        for tr in {k for x in rows for k in traits(x[2])}:
            yes = [x[0] for x in rows if traits(x[2]).get(tr) is True]
            no = [x[0] for x in rows if not traits(x[2]).get(tr)]
            if len(yes) < 2 or len(no) < 2 or not st.median(no) or not st.median(yes):
                continue
            ratio = st.median(no) / st.median(yes) if fps else st.median(yes) / st.median(no)
            if ratio >= 1.4:
                found.append((ratio, n, tr, len(yes), len(no)))
    print("\n== Ce qui va avec la lenteur ==")
    if len(reps) < 4:
        print("  Pas assez d'appareils (il en faut au moins 4) : les écarts ci-dessus peuvent être du hasard.")
    elif not found:
        print("  Aucun écart net (1,4 fois plus lent) entre les groupes d'appareils.")
    for ratio, n, tr, y, o in sorted(found, reverse=True)[:15]:
        print(f"  {n} : {ratio:.1f} fois plus lent avec « {tr} » ({y} appareils contre {o})")
    if found:
        print("  (une piste à vérifier, pas une preuve : deux caractéristiques vont souvent ensemble)")


def total(reps, key, title):
    c = {}
    for r in reps:
        for k, v in r[key].items():
            c.setdefault(k, []).append(v)
    if c:
        agg = max if key == "lents" else sum
        print(f"\n== {title} ==\n  " + "\n  ".join(f"{k:26} {agg(v):6.0f}  ({len(v)} appareil{'s' if len(v) > 1 else ''})" for k, v in sorted(c.items(), key=lambda x: -agg(x[1]))[:20]))


def main():
    reps, sugg = load(sys.argv[1:])
    print(f"{len(reps)} diagnostic(s), {len(sugg)} suggestion(s)")
    for r in reps:
        a = r["appareil"]
        print(f"- #{r['id']} · {a.get('modele', a.get('app'))} · {a.get('os', '')} · {a.get('puce', '')} · {a.get('ram_go', '?')} Go · {a.get('gpu', '')} · sorties : {a.get('sorties', '?')} · Nightloop 1.{r['v']}, {r['jours']} j")
        for k, v in (("fermetures", [a["fermetures"]] if a.get("fermetures") else []), ("js", r.get("js") or []), ("journal", r.get("journal") or [])):
            for x in v:
                print(f"    {k} : {x}")
    if reps:
        analyse(reps)
        total(reps, "boutons", "Boutons les plus utilisés")
        total(reps, "lents", "Boutons lents (pire délai, ms)")
        total(reps, "erreurs", "Échecs")
    if sugg:
        print("\n== Suggestions ==")
        for tag in sorted({x[0] for x in sugg}):
            dev = next((r["appareil"] for r in reps if r["id"] == tag), None)
            print(f"  #{tag}" + (f" ({dev.get('modele', dev.get('app'))})" if dev else ""))
            for _, n, t, b in (x for x in sugg if x[0] == tag):
                print(f"    ticket {n} : {t}\n        {b}")


if __name__ == "__main__":
    main()
