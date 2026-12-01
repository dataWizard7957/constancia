"""Run the 15 fake diaries through a REAL model and record the result in docs/eval.md.

Uses the model in server/config.json; override for one run with env, e.g.
  AI_MODEL=llama3.2:3b python server/eval/run_eval.py
Field accuracy = suggested value equals the expected value. Also counts missed,
extra (suggested but not expected) and dropped (removed by the evidence check).
Time = seconds per story, measured after one untimed warm-up call (so model loading isn't counted).
"""
import json
import os
import sys
import time
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
from extract import SUGGESTABLE, run_extract  # noqa: E402
import config  # noqa: E402
import evalfile  # noqa: E402
from llm import make_llm  # noqa: E402

ROOT = os.path.join(HERE, "..", "..")
stories = json.load(open(os.path.join(ROOT, "demo", "stories.json"), encoding="utf-8"))
cfg = config.load()
llm = make_llm(cfg["ai"])
if llm is None:
    sys.exit("AI is off in the config")
run_extract(llm, "Warm-up.", "incident", "en-US", stories[0]["now"])  # load the model, not timed
times = []
rows, tot = [], {"expected": 0, "correct": 0, "wrong": 0, "missed": 0, "extra": 0, "dropped": 0}
for s in stories:
    t0 = time.perf_counter()
    res = run_extract(llm, s["text"], s["kind"], s["lang"], s["now"])
    times.append(time.perf_counter() - t0)
    got = {k: v["value"] for k, v in res["suggestions"].items()}
    exp = {k: v["value"] for k, v in s["expected"].items() if k in SUGGESTABLE}  # AI fields only
    c = sum(1 for k in exp if k in got and got[k] == exp[k])
    w = sum(1 for k in exp if k in got and got[k] != exp[k])
    m = sum(1 for k in exp if k not in got)
    x = sum(1 for k in got if k not in exp)
    for k, v in (("expected", len(exp)), ("correct", c), ("wrong", w), ("missed", m), ("extra", x), ("dropped", res["removed"])):
        tot[k] += v
    rows.append(f"| {s['id']} | {s['lang']} | {len(exp)} | {c} | {w} | {m} | {x} | {res['removed']} | {times[-1]:.1f} |")
    print(s["id"], c, "/", len(exp), f"{times[-1]:.1f} s", file=sys.stderr)

acc = tot["correct"] / tot["expected"] if tot["expected"] else 0
body = "\n".join([
    f"### {llm.model} ({date.today().isoformat()})", "",
    f"Method: {len(SUGGESTABLE)} AI fields, gentle quote matching (provider: {cfg['ai']['provider']})", "",
    f"**Field accuracy: {tot['correct']}/{tot['expected']} ({acc:.0%})**. Wrong {tot['wrong']}, missed {tot['missed']}, "
    f"extra {tot['extra']}, dropped by the server's checks {tot['dropped']}.", "",
    f"**Time per story: {sum(times) / len(times):.1f} s on average** (slowest {max(times):.1f} s, total {sum(times):.0f} s).", "",
    "| Story | Lang | Expected | Correct | Wrong | Missed | Extra | Dropped | Time (s) |", "|---|---|---|---|---|---|---|---|---|", *rows, ""])
evalfile.update(os.path.join(ROOT, "docs", "eval.md"), llm.model, body)  # one file; replaces this model's section
print(body)
