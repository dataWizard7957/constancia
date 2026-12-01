"""Keeps all eval results in one file, docs/eval.md: a summary table, then one section per model.

Re-running the eval for a model replaces that model's section; other models are kept.
"""
import os
import re

HEADER = """# AI eval: story to form

The AI turns a story into suggested form fields. This eval gives it the 15 fake stories in
`demo/stories.json` (8 Spanish, 7 English) and compares each suggested field with the correct answer.

- **Correct:** suggested value equals the expected value. **Wrong:** a different value.
- **Missed:** expected but not suggested. **Extra:** suggested but not expected.
- **Dropped:** removed by the server's checks (no matching quote, unknown field, contact details...).
- **Time:** seconds per story on the developer's laptop (RTX 2050, 4 GB GPU), after the model is loaded.
  Older runs did not measure time.

Run it with `python server/eval/run_eval.py` (model from `server/config.json`, or e.g. `AI_MODEL=gemma3:4b`).
"""
SECTION_RE = re.compile(r"<!-- model:(.+?) -->\n(.*?)<!-- /model -->\n?", re.S)
ACC_RE = re.compile(r"\*\*Field accuracy: (\d+)/(\d+) \((\d+)%\)\*\*")
DATE_RE = re.compile(r"^### .+? \((\d{4}-\d{2}-\d{2})", re.M)
METHOD_RE = re.compile(r"^Method: (.+)$", re.M)
TIME_RE = re.compile(r"\*\*Time per story: ([\d.]+) s")


def read_sections(path):
    if not os.path.exists(path):
        return {}
    return dict(SECTION_RE.findall(open(path, encoding="utf-8").read()))


def summary(sections):
    rows = []
    for model, body in sections.items():
        acc, d, m, tm = ACC_RE.search(body), DATE_RE.search(body), METHOD_RE.search(body), TIME_RE.search(body)
        rows.append((int(acc.group(3)) if acc else -1, model,
                     f"{acc.group(1)}/{acc.group(2)} ({acc.group(3)}%)" if acc else "?",
                     f"{tm.group(1)} s" if tm else "not measured", d.group(1) if d else "?", m.group(1) if m else "?"))
    rows.sort(reverse=True)
    out = ["| Model | Field accuracy | Time per story | Date | Method |", "|---|---|---|---|---|"]
    out += [f"| `{model}` | {acc} | {tm} | {d} | {m} |" for _, model, acc, tm, d, m in rows]
    return "\n".join(out)


def write(path, sections):
    parts = [HEADER, "## Summary", "", summary(sections), "", "## Results per model", ""]
    for model, body in sections.items():
        parts.append(f"<!-- model:{model} -->\n{body.rstrip()}\n<!-- /model -->\n")
    open(path, "w", encoding="utf-8", newline="\n").write("\n".join(parts))


def update(path, model, body):
    sections = read_sections(path)
    sections[model] = body
    write(path, sections)
