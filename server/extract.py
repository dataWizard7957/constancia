"""Story -> suggested form fields, with an evidence check.

Every suggested field must carry a quote from the story. Matching ignores case,
accents, punctuation and spacing, and a quote of 3+ words may differ slightly
(a typo, a missing word). The quote shown to the reporter is always the story's
own words, never the model's version. Anything else is dropped and counted.

The AI fills only the fields small models get right most often; the reporter fills
the rest (data involved, "other" details, evidence, contact) by hand.
"""
import difflib
import json
import os
import re
import unicodedata
from datetime import date, datetime

TECHNOLOGIES = {"brain_device", "ai_system", "wearable", "app", "other"}
DATA_TYPES = {"brain", "health", "face", "voice", "location", "behaviour", "other"}
HARMS = {"privacy", "consent", "discrimination", "denied_service",
         "pay_to_access_own_data", "inferred", "safety", "other"}
KINDS = {"incident", "product_issue"}
LANGS = {"en-US", "es-CL"}

TEXT_FIELDS = {"company", "product"}
# Fields the AI may suggest. Kept short on purpose: fewer fields, fewer mistakes, faster answers.
SUGGESTABLE = TEXT_FIELDS | {"technology", "harm", "happened_on", "happened_on_uncertain", "country"}

EMAIL_RE = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
PHONE_RE = re.compile(r"\+?\d[\d\s().-]{6,}\d")
# Words that would turn a form field into a judgement about the case.
JUDGEMENT_RE = re.compile(
    r"\b(illegal|ilegal|unlawful|sue|lawsuit|demand(ar)?|should|deber(ia|ias|ía|ías)|"
    r"guilty|culpable|violat\w*|viola\w*)\b", re.IGNORECASE)

PROMPT_PATH = os.path.join(os.path.dirname(__file__), "prompts", "extract.txt")
MAX_TEXT_FIELD = 80
FUZZY_MIN_WORDS = 3     # shorter quotes (names, dates) must match exactly
FUZZY_MIN_RATIO = 0.85  # character similarity for a near-match
WORD_RE = re.compile(r"\w+")


def normalise(s):
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.casefold()
    s = s.replace("“", '"').replace("”", '"').replace("‘", "'").replace("’", "'")
    s = re.sub(r"\s+", " ", s).strip()
    return s.strip(" \"'.,;:!?¡¿…()")


def find_quote(quote, story):
    """Return the story's own words that the quote matches, or None."""
    if not isinstance(quote, str) or len(normalise(quote)) < 3:
        return None
    qwords = WORD_RE.findall(normalise(quote))
    if not qwords:
        return None
    story = str(story)
    tokens = [(m.start(), m.end(), normalise(m.group())) for m in WORD_RE.finditer(story)]
    words = [t[2] for t in tokens]
    n = len(qwords)
    # 1. Exact word match (ignoring case, accents, punctuation, spacing).
    for i in range(len(words) - n + 1):
        if words[i:i + n] == qwords:
            return story[tokens[i][0]:tokens[i + n - 1][1]]
    # Part of a word, e.g. "Band" inside "NeuroBand": accepted as before.
    if normalise(quote) in normalise(story):
        return quote.strip()
    # 2. Near match, only for longer quotes: best window of about the same length.
    if n < FUZZY_MIN_WORDS:
        return None
    target = " ".join(qwords)
    best, best_span = 0.0, None
    for size in (n - 1, n, n + 1):
        for i in range(len(words) - size + 1):
            r = difflib.SequenceMatcher(None, target, " ".join(words[i:i + size])).ratio()
            if r > best:
                best, best_span = r, (tokens[i][0], tokens[i + size - 1][1])
    if best >= FUZZY_MIN_RATIO:
        return story[best_span[0]:best_span[1]]
    return None


def quote_in_story(quote, story):
    return find_quote(quote, story) is not None


def looks_like_contact(s):
    return bool(EMAIL_RE.search(s) or PHONE_RE.search(s))


def _valid_value(field, value, today):
    """Return the cleaned value, or None if it must be dropped."""
    if field == "technology":
        return value if value in TECHNOLOGIES else None
    if field == "harm":
        if isinstance(value, str):
            value = [value]
        if not isinstance(value, list):
            return None
        out = []
        for v in value:
            if v not in HARMS:
                return None  # unknown code: drop the whole field rather than guess
            if v not in out:
                out.append(v)
        return out or None
    if field in TEXT_FIELDS:
        if not isinstance(value, str):
            return None
        value = value.strip()
        if not value or len(value) > MAX_TEXT_FIELD or looks_like_contact(value) or JUDGEMENT_RE.search(value):
            return None
        return value
    if field == "happened_on":
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            return None
        try:
            d = date.fromisoformat(value)
        except ValueError:
            return None
        return value if d <= today else None
    if field == "happened_on_uncertain":
        return value if isinstance(value, bool) else None
    if field == "country":
        if isinstance(value, str) and re.fullmatch(r"[A-Z]{2}", value.strip().upper()):
            return value.strip().upper()
        return None
    return None


def parse_llm_output(raw):
    """The model must return {"fields": {name: {"value": ..., "evidence": "..."}}}."""
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        return None
    if not isinstance(data, dict):
        return None
    fields = data.get("fields", data)
    return fields if isinstance(fields, dict) else None


def check_suggestions(fields, story, today):
    suggestions = {}
    removed = 0
    for name, item in fields.items():
        if name not in SUGGESTABLE or not isinstance(item, dict):
            removed += 1  # includes "contact", "story", made-up fields
            continue
        value = _valid_value(name, item.get("value"), today)
        evidence = find_quote(item.get("evidence"), story)
        if value is None or evidence is None or looks_like_contact(evidence):
            removed += 1
            continue
        suggestions[name] = {"value": value, "evidence": evidence}
    # The "uncertain" flag only makes sense with a date.
    if "happened_on_uncertain" in suggestions and "happened_on" not in suggestions:
        del suggestions["happened_on_uncertain"]
        removed += 1
    return suggestions, removed


def _item(value_schema):
    return {"type": "object", "properties": {"value": value_schema, "evidence": {"type": "string"}},
            "required": ["value", "evidence"]}


# Passed to Ollama as `format`, so small models must give a value AND a quote per field.
# The output is still fully re-validated below; the schema only shapes it.
OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {"fields": {"type": "object", "properties": {
        "technology": _item({"type": "string", "enum": sorted(TECHNOLOGIES)}),
        "company": _item({"type": "string"}),
        "product": _item({"type": "string"}),
        "harm": _item({"type": "array", "items": {"type": "string", "enum": sorted(HARMS)}}),
        "happened_on": _item({"type": "string"}),
        "happened_on_uncertain": _item({"type": "boolean"}),
        "country": _item({"type": "string"}),
    }}},
    "required": ["fields"],
}


def load_prompt():
    with open(PROMPT_PATH, encoding="utf-8") as f:
        return f.read()


def run_extract(llm, text, kind, lang, now):
    today = datetime.fromisoformat(now.replace("Z", "+00:00")).date()
    user = json.dumps({"kind": kind, "lang": lang, "now": now, "story": text}, ensure_ascii=False)
    raw = llm.chat(load_prompt(), user, OUTPUT_SCHEMA)
    fields = parse_llm_output(raw)
    if fields is None:
        return {"suggestions": {}, "removed": 0, "malformed": True}
    suggestions, removed = check_suggestions(fields, text, today)
    return {"suggestions": suggestions, "removed": removed}
