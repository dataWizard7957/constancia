import base64
import io
import json
import os
import sys
import threading
import urllib.request
from contextlib import redirect_stderr, redirect_stdout
from datetime import date
from http.server import ThreadingHTTPServer

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.insert(0, HERE)

import pytest  # noqa: E402

from api import MAX_ENVELOPE_BYTES, Api  # noqa: E402
from devserver import make_handler  # noqa: E402
from extract import SUGGESTABLE, check_suggestions, find_quote, normalise, quote_in_story  # noqa: E402
from store import Store  # noqa: E402

STORIES = json.load(open(os.path.join(HERE, "..", "..", "demo", "stories.json"), encoding="utf-8"))
SECRET_STORY = "La vincha NeuroBand vendió mis datos cerebrales SECRETO-1234"


def answer_for(story):
    """Scripted model answer for the unit tests: the expected fields for a demo story,
    plus things the server must remove (a contact, an unknown field, an unquoted country)."""
    for s in STORIES:
        if s["text"].strip() == story.strip():
            out = dict(s["expected"])
            out["contact"] = {"value": "someone@example.org", "evidence": s["text"][:20]}
            out["mind_state"] = {"value": "calm", "evidence": s["text"][:20]}  # unknown field
            if "country" not in out:
                out["country"] = {"value": "AR", "evidence": "words not in the story"}
            return {"fields": out}
    return {"fields": {}}


class FakeLLM:
    model = "fake"

    def __init__(self, answer=None):
        self.answer = answer

    def ready(self):
        return True

    def chat(self, system, user, schema=None):
        story = json.loads(user)["story"]
        return json.dumps(self.answer if self.answer is not None else answer_for(story))


def b64(n):
    return base64.b64encode(os.urandom(n)).decode()


def envelope(**over):
    env = {"id": "R-TEST", "alg": "ECDH-P256+HKDF-SHA256+AES-GCM-256",
           "epk": base64.b64encode(b"\x04" + os.urandom(64)).decode(),
           "salt": b64(16), "iv": b64(12), "ciphertext": b64(200)}
    env.update(over)
    return env


@pytest.fixture
def api(tmp_path):
    return Api(Store(str(tmp_path)), FakeLLM())


def call(api, method, path, obj=None, host="127.0.0.1", raw=None):
    body = raw if raw is not None else (json.dumps(obj).encode() if obj is not None else b"")
    return api.handle(method, path, body, host)


# --- health / key -------------------------------------------------------------

def test_health(api):
    status, data = call(api, "GET", "/health")
    assert status == 200 and data["stores_plaintext"] is False and data["ai_ready"] is True


def test_key_put_localhost_only_and_rejects_private(api):
    pub = {"kty": "EC", "crv": "P-256", "x": "A" * 43, "y": "B" * 43}
    assert call(api, "PUT", "/advocate-key", pub, host="10.0.0.5")[0] == 403
    assert call(api, "PUT", "/advocate-key", {**pub, "d": "C" * 43})[0] == 400
    assert call(api, "GET", "/advocate-key")[0] == 404
    assert call(api, "PUT", "/advocate-key", pub)[0] == 200
    assert call(api, "GET", "/advocate-key")[1]["x"] == "A" * 43


# --- envelopes ----------------------------------------------------------------

def test_store_envelope(api, tmp_path):
    status, data = call(api, "POST", "/reports", envelope())
    assert status == 201 and data["id"] == "R-TEST"
    files = os.listdir(tmp_path / "reports")
    assert files == ["R-TEST.json"]
    saved = json.load(open(tmp_path / "reports" / files[0]))
    assert set(saved) == {"id", "received_at", "alg", "epk", "salt", "iv", "ciphertext"}
    assert call(api, "POST", "/reports", envelope())[0] == 409  # never overwrite


def test_server_never_receives_plaintext_fields(api, tmp_path):
    for extra in ({"story": SECRET_STORY}, {"company": "NeuroBand"}, {"contact": "x@example.org"}):
        assert call(api, "POST", "/reports", envelope(**extra))[0] == 400
    assert os.listdir(tmp_path / "reports") == []


def test_envelope_validation(api):
    assert call(api, "POST", "/reports", envelope(id="../../etc"))[0] == 400
    assert call(api, "POST", "/reports", envelope(iv=b64(8)))[0] == 400
    assert call(api, "POST", "/reports", envelope(alg="none"))[0] == 400
    assert call(api, "POST", "/reports", envelope(ciphertext="not base64!"))[0] == 400


def test_envelope_size_limit(api):
    big = envelope(ciphertext=base64.b64encode(os.urandom(MAX_ENVELOPE_BYTES)).decode())
    assert call(api, "POST", "/reports", big)[0] == 413


def test_list_reports_localhost_only(api):
    call(api, "POST", "/reports", envelope())
    assert call(api, "GET", "/reports", host="192.168.1.9")[0] == 403
    status, data = call(api, "GET", "/reports")
    assert status == 200 and [e["id"] for e in data] == ["R-TEST"]


# --- extract ------------------------------------------------------------------

def extract(api, story, kind="incident", lang="es-CL", now="2026-12-02T14:00:00-03:00"):
    return call(api, "POST", "/extract", {"text": story["text"] if isinstance(story, dict) else story,
                                          "kind": kind, "lang": lang, "now": now})


def test_normalise_accents_case_space():
    assert normalise("  Compartía   MIS datos ") == "compartia mis datos"
    assert quote_in_story("compartia mis DATOS", "La app compartía mis datos.")
    assert not quote_in_story("ab", "ab cd")
    assert not quote_in_story(None, "x")


@pytest.mark.parametrize("story", STORIES, ids=[s["id"] for s in STORIES])
def test_demo_story_evidence_is_real(story):
    """Guards the fake data itself: every expected quote must be in its story."""
    for field, item in story["expected"].items():
        assert quote_in_story(item["evidence"], story["text"]), (story["id"], field)


@pytest.mark.parametrize("story", STORIES, ids=[s["id"] for s in STORIES])
def test_extract_keeps_expected_and_drops_bad(api, story):
    status, data = extract(api, story, story["kind"], story["lang"])
    assert status == 200
    assert {k: v["value"] for k, v in data["suggestions"].items()} == \
        {k: v["value"] for k, v in story["expected"].items() if k in SUGGESTABLE}
    assert "contact" not in data["suggestions"]
    assert data["removed"] >= 2  # contact + unknown field (+ unquoted country)


def test_extract_drops_fields_without_matching_quote():
    sug, removed = check_suggestions({
        "company": {"value": "NeuroBand", "evidence": "NeuroBand"},
        "product": {"value": "MindCap", "evidence": "the MindCap helmet"},   # not in story
        "harm": {"value": ["privacy"]},                                     # no evidence
    }, "Mi vincha NeuroBand filtró mis datos.", date(2026, 12, 2))
    assert list(sug) == ["company"] and removed == 2


def test_extract_drops_unknown_codes():
    story = "The headset app sold my brain data and I paid to delete it."
    sug, removed = check_suggestions({
        "technology": {"value": "mind_reader", "evidence": "headset"},
        "harm": {"value": ["privacy", "telepathy"], "evidence": "sold my brain data"},
        "product": {"value": "headset app", "evidence": "headset app"},
        "country": {"value": "Chile", "evidence": "headset"},
    }, story, date(2026, 12, 2))
    assert list(sug) == ["product"] and removed == 3


def test_ai_fills_only_the_short_field_list():
    story = "The headset app sold my brain data."
    sug, removed = check_suggestions({
        "data_involved": {"value": ["brain"], "evidence": "brain data"},
        "harm_other": {"value": "sold", "evidence": "sold my brain data"},
        "technology_other": {"value": "headset", "evidence": "headset app"},
    }, story, date(2026, 12, 2))
    assert sug == {} and removed == 3


def test_gentle_quote_match_shows_the_story_words():
    story = "Mi vincha NeuroBand compartió mis datos cerebrales con una aseguradora, Seguros Andes."
    # a typo and a missing accent: kept, shown as the story's own words
    assert find_quote("compartio mis datos cerebales con una", story) == "compartió mis datos cerebrales con una"
    # one word left out
    assert find_quote("compartió datos cerebrales con una aseguradora", story) == \
        "compartió mis datos cerebrales con una aseguradora"
    # punctuation differences
    assert find_quote("aseguradora Seguros Andes", story) == "aseguradora, Seguros Andes"
    sug, _ = check_suggestions({"harm": {"value": ["privacy"], "evidence": "compartio mis datos cerebales con una"}},
                               story, date(2026, 12, 2))
    assert sug["harm"]["evidence"] == "compartió mis datos cerebrales con una"


def test_gentle_match_is_not_too_gentle():
    story = "Mi vincha NeuroBand compartió mis datos cerebrales con una aseguradora."
    assert find_quote("vendió mis fotos a un banco", story) is None   # different words
    assert find_quote("NeuroBend", story) is None                      # short quotes must be exact
    assert find_quote("Seguros Andes", story) is None
    sug, _ = check_suggestions({"company": {"value": "NeuroBend", "evidence": "NeuroBend"}},
                               story, date(2026, 12, 2))
    assert sug == {}


def test_contact_never_suggested():
    story = "NeuroBand sold my data. Write to me at ana.fake@example.org or +56 9 1234 5678."
    sug, removed = check_suggestions({
        "contact": {"value": "ana.fake@example.org", "evidence": "ana.fake@example.org"},
        "company": {"value": "ana.fake@example.org", "evidence": "ana.fake@example.org"},
        "product": {"value": "+56 9 1234 5678", "evidence": "+56 9 1234 5678"},
        "harm": {"value": ["privacy"], "evidence": "Write to me at ana.fake@example.org"},
    }, story, date(2026, 12, 2))
    assert sug == {} and removed == 4


def test_no_judgement_and_no_future_dates():
    story = "NeuroBand is illegal, you should sue them. It happened on 20 November."
    sug, _ = check_suggestions({
        "product": {"value": "This is illegal", "evidence": "NeuroBand is illegal"},
        "happened_on": {"value": "2027-01-01", "evidence": "20 November"},
    }, story, date(2026, 12, 2))
    assert sug == {}


def test_extract_malformed_llm_output(tmp_path):
    class Broken(FakeLLM):
        def chat(self, system, user, schema=None):
            return "not json at all"
    status, data = call(Api(Store(str(tmp_path)), Broken()), "POST", "/extract",
                        {"text": "x y z", "kind": "incident", "lang": "en-US", "now": "2026-12-02T10:00:00Z"})
    assert status == 200 and data["suggestions"] == {}


def test_extract_input_validation(api):
    assert extract(api, "")[0] == 400
    assert extract(api, "ok story", kind="bad")[0] == 400
    assert extract(api, "x" * 9000)[0] == 400


# --- no content logged (through the real HTTP dev server) ---------------------

def test_no_content_logged(tmp_path):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Api(Store(str(tmp_path)), FakeLLM())))
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    log = io.StringIO()
    with redirect_stderr(log), redirect_stdout(log):
        t.start()
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        for path, obj in (("/extract", {"text": SECRET_STORY, "kind": "incident", "lang": "es-CL",
                                        "now": "2026-12-02T14:00:00-03:00"}),
                          ("/reports", envelope(id="R-L0GS".replace("0", "2")))):
            req = urllib.request.Request(base + path, data=json.dumps(obj).encode(),
                                         headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req).read()
        srv.shutdown()
    out = log.getvalue()
    assert "POST /extract" in out  # it does log the request line...
    assert "SECRETO" not in out and "NeuroBand" not in out and "ciphertext" not in out  # ...never content


# --- speech to text -----------------------------------------------------------

from stt import FakeSTT  # noqa: E402
from api import MAX_AUDIO_BYTES  # noqa: E402


def test_transcribe(tmp_path):
    api = Api(Store(str(tmp_path)), FakeLLM(), FakeSTT())
    assert call(api, "GET", "/health")[1]["stt_ready"] is True
    status, data = api.handle("POST", "/transcribe?lang=es-CL", os.urandom(2000), "127.0.0.1")
    assert status == 200 and data["text"].startswith("Texto")
    assert api.handle("POST", "/transcribe?lang=xx", os.urandom(2000), "127.0.0.1")[0] == 400
    assert api.handle("POST", "/transcribe?lang=es-CL", b"", "127.0.0.1")[0] == 400
    assert api.handle("POST", "/transcribe?lang=es-CL", b"x" * 10, "127.0.0.1")[0] == 400  # unreadable
    assert api.handle("POST", "/transcribe?lang=es-CL", b"x" * (MAX_AUDIO_BYTES + 1), "127.0.0.1")[0] == 413
    assert os.listdir(tmp_path / "reports") == []  # audio never stored


def test_transcribe_unavailable(api):
    assert call(api, "GET", "/health")[1]["stt_ready"] is False
    assert api.handle("POST", "/transcribe?lang=en-US", os.urandom(2000), "127.0.0.1")[0] == 503


# --- Config and model-agnostic client ------------------------------------------------
import config  # noqa: E402
from llm import Ollama, OpenAICompatible, make_llm  # noqa: E402


def test_config_file_then_env_override(tmp_path):
    p = tmp_path / "c.json"
    p.write_text(json.dumps({"ai": {"provider": "openai", "url": "http://x:8080/v1/", "model": "qwen"},
                             "speech": {"mode": "off"}}), encoding="utf-8")
    cfg = config.load(str(p), env={})
    assert cfg["ai"]["provider"] == "openai" and cfg["ai"]["model"] == "qwen"
    assert cfg["ai"]["url"] == "http://x:8080/v1" and cfg["ai"]["max_tokens"] == 800  # default kept
    cfg = config.load(str(p), env={"AI_MODEL": "other", "AI_TIMEOUT_S": "300", "STT_MODE": "fake"})
    assert cfg["ai"]["model"] == "other" and cfg["ai"]["timeout_s"] == 300.0 and cfg["speech"]["mode"] == "fake"


def test_shipped_config_is_valid():
    cfg = config.load(config.DEFAULT_PATH, env={})
    assert cfg["ai"]["provider"] in config.PROVIDERS and cfg["ai"]["model"]


@pytest.mark.parametrize("bad", [{"ai": {"provider": "magic"}}, {"ai": {"modle": "typo"}},
                                 {"ai": {"api_key": "sk-secret"}}, {"speech": {"mode": "loud"}}])
def test_config_rejects_bad_settings(tmp_path, bad):
    p = tmp_path / "c.json"
    p.write_text(json.dumps(bad), encoding="utf-8")
    with pytest.raises(config.ConfigError):
        config.load(str(p), env={})


def test_make_llm_picks_the_provider():
    ai = dict(config.DEFAULTS["ai"])
    assert isinstance(make_llm(ai), Ollama)
    assert isinstance(make_llm({**ai, "provider": "openai"}), OpenAICompatible)
    assert make_llm({**ai, "provider": "off"}) is None


def test_both_providers_ask_for_the_schema_and_settings():
    schema = {"type": "object"}
    o = Ollama("http://h", "m", max_tokens=123, temperature=0).request_body("sys", "usr", schema)
    assert o["format"] == schema and o["options"]["num_predict"] == 123 and o["model"] == "m"
    a = OpenAICompatible("http://h/v1", "m", max_tokens=123).request_body("sys", "usr", schema)
    assert a["response_format"]["json_schema"]["schema"] == schema and a["max_tokens"] == 123
    assert [m["role"] for m in a["messages"]] == ["system", "user"]


def test_api_key_only_from_env(monkeypatch):
    c = OpenAICompatible("http://h/v1", "m", api_key_env="TEST_CONSTANCIA_KEY")
    assert "Authorization" not in c._headers()
    monkeypatch.setenv("TEST_CONSTANCIA_KEY", "k123")
    assert c._headers()["Authorization"] == "Bearer k123"
