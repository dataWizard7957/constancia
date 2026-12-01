"""All server logic, framework-free. main.py (FastAPI) and devserver.py (stdlib) call Api.handle.

Never log request or response bodies. The server only ever stores encrypted envelopes.
"""
import base64
import binascii
import json
from urllib.parse import parse_qs
from datetime import datetime, timezone

from extract import KINDS, LANGS, run_extract
from store import ID_RE

VERSION = "0.1.0"
MAX_ENVELOPE_BYTES = 64 * 1024
MAX_STORY_CHARS = 8000
MAX_AUDIO_BYTES = 8 * 1024 * 1024  # about 2 minutes of compressed speech
ALG = "ECDH-P256+HKDF-SHA256+AES-GCM-256"
ENVELOPE_KEYS = {"id", "alg", "epk", "salt", "iv", "ciphertext"}
B64_LENGTHS = {"epk": 65, "salt": 16, "iv": 12}  # raw uncompressed P-256 point, HKDF salt, GCM IV
LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1"}


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def _b64(value, name):
    if not isinstance(value, str):
        raise ApiError(400, f"{name} must be base64")
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise ApiError(400, f"{name} must be base64")


def validate_envelope(env):
    if not isinstance(env, dict) or set(env.keys()) != ENVELOPE_KEYS:
        # Exact keys only: a plaintext field (story, company, ...) is refused, not stored.
        raise ApiError(400, "envelope must have exactly: " + ", ".join(sorted(ENVELOPE_KEYS)))
    if not isinstance(env["id"], str) or not ID_RE.match(env["id"]):
        raise ApiError(400, "bad id")
    if env["alg"] != ALG:
        raise ApiError(400, "unsupported alg")
    for name, length in B64_LENGTHS.items():
        if len(_b64(env[name], name)) != length:
            raise ApiError(400, f"{name} has the wrong length")
    if len(_b64(env["ciphertext"], "ciphertext")) < 17:
        raise ApiError(400, "ciphertext too short")


def validate_public_key(key):
    if not isinstance(key, dict) or key.get("kty") != "EC" or key.get("crv") != "P-256":
        raise ApiError(400, "need an EC P-256 public key")
    if "d" in key:
        raise ApiError(400, "that is a private key; send only the public key")
    for c in ("x", "y"):
        if not isinstance(key.get(c), str) or not 40 <= len(key[c]) <= 46:
            raise ApiError(400, "bad key coordinates")
    return {"alg": ALG, "kty": "EC", "crv": "P-256", "x": key["x"], "y": key["y"]}


class Api:
    def __init__(self, store, llm=None, stt=None):
        self.store = store
        self.llm = llm
        self.stt = stt

    def handle(self, method, path, body, client_host):
        """Return (status, json-able object). `body` is raw bytes."""
        try:
            route, _, query = path.partition("?")
            params = {k: v[0] for k, v in parse_qs(query).items()}
            return self._route(method, route.rstrip("/") or "/", body or b"", client_host, params)
        except ApiError as e:
            return e.status, {"error": e.message}

    def _json(self, body, limit):
        if len(body) > limit:
            raise ApiError(413, "too large")
        try:
            return json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "invalid JSON")

    def _local_only(self, client_host):
        if client_host not in LOCAL_HOSTS:
            raise ApiError(403, "demo: localhost only")

    def _route(self, method, path, body, client_host, params):
        if path == "/health" and method == "GET":
            ready = bool(self.llm and self.llm.ready())
            return 200, {"ok": True, "version": VERSION, "ai_ready": ready,
                         "model": self.llm.model if self.llm else None, "stores_plaintext": False,
                         "stt_ready": bool(self.stt and self.stt.ready()),
                         "stt_model": self.stt.model if self.stt else None}
        if path == "/advocate-key":
            if method == "GET":
                key = self.store.get_key()
                return (200, key) if key else (404, {"error": "no advocate key set"})
            if method == "PUT":
                self._local_only(client_host)
                self.store.set_key(validate_public_key(self._json(body, 4096)))
                return 200, {"ok": True}
        if path == "/reports":
            if method == "POST":
                env = self._json(body, MAX_ENVELOPE_BYTES)
                validate_envelope(env)
                received_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
                try:
                    self.store.save_envelope({**env, "received_at": received_at})
                except FileExistsError:
                    raise ApiError(409, "id already used")
                return 201, {"id": env["id"], "received_at": received_at}
            if method == "GET":
                self._local_only(client_host)
                return 200, self.store.list_envelopes()
        if path == "/extract" and method == "POST":
            req = self._json(body, 64 * 1024)
            text, kind, lang, now = (req.get(k) for k in ("text", "kind", "lang", "now"))
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_STORY_CHARS:
                raise ApiError(400, "text required (max 8000 characters)")
            if kind not in KINDS or lang not in LANGS:
                raise ApiError(400, "bad kind or lang")
            try:
                datetime.fromisoformat(str(now).replace("Z", "+00:00"))
            except ValueError:
                raise ApiError(400, "now must be ISO 8601")
            if not self.llm:
                raise ApiError(503, "AI is not configured")
            try:
                return 200, run_extract(self.llm, text, kind, lang, now)
            except OSError:
                raise ApiError(503, "AI model not reachable")
        if path == "/transcribe" and method == "POST":
            # Audio is handled in memory only: never stored, never logged.
            lang = params.get("lang")
            if lang not in LANGS:
                raise ApiError(400, "bad lang")
            if len(body) > MAX_AUDIO_BYTES:
                raise ApiError(413, "too large")
            if not body:
                raise ApiError(400, "no audio")
            if not (self.stt and self.stt.ready()):
                raise ApiError(503, "speech to text is not available")
            try:
                return 200, {"text": self.stt.transcribe(body, lang)}
            except Exception:
                raise ApiError(400, "could not read the audio")
        raise ApiError(404, "not found")
