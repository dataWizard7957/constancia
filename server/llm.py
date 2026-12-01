"""Model-agnostic LLM client (standard library only). Settings come from config.py.

Two providers:
  ollama  Ollama's own /api/chat (structured output via `format`)
  openai  any OpenAI-compatible /v1/chat/completions server: llama.cpp, vLLM, LM Studio,
          LocalAI, Ollama's /v1 ... (structured output via `response_format`)
Every client has: .model, .chat(system, user, schema=None) -> str, .ready() -> bool.
"""
import json
import os
import time
import urllib.request


class _Client:
    def __init__(self, url, model, timeout_s=120, max_tokens=800, temperature=0, api_key_env=""):
        self.url = url.rstrip("/")
        self.model = model
        self.timeout_s = float(timeout_s)
        self.max_tokens = int(max_tokens)
        self.temperature = float(temperature)
        self.api_key_env = api_key_env
        self._ready = (0.0, False)

    def _headers(self):
        h = {"Content-Type": "application/json"}
        key = os.environ.get(self.api_key_env) if self.api_key_env else None
        if key:
            h["Authorization"] = "Bearer " + key
        return h

    def _post(self, path, body):
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode("utf-8"), headers=self._headers())
        with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _get(self, path):
        req = urllib.request.Request(self.url + path, headers=self._headers())
        with urllib.request.urlopen(req, timeout=3) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def ready(self):
        """True if the server answers and has the model. Cached for 15 s."""
        checked, ok = self._ready
        if time.time() - checked < 15:
            return ok
        try:
            ok = self.model in self._model_names()
        except Exception:
            ok = False
        self._ready = (time.time(), ok)
        return ok

    @staticmethod
    def _messages(system, user):
        return [{"role": "system", "content": system}, {"role": "user", "content": user}]


class Ollama(_Client):
    def request_body(self, system, user, schema=None):
        return {"model": self.model, "stream": False, "format": schema or "json",
                "options": {"temperature": self.temperature, "num_predict": self.max_tokens},  # stop runaway output
                "messages": self._messages(system, user)}

    def chat(self, system, user, schema=None):
        return self._post("/api/chat", self.request_body(system, user, schema)).get("message", {}).get("content", "")

    def _model_names(self):
        names = {m.get("name") for m in self._get("/api/tags").get("models", [])}
        return names | {n[:-len(":latest")] for n in names if n and n.endswith(":latest")}


class OpenAICompatible(_Client):
    """`url` is the base including /v1, e.g. http://127.0.0.1:8080/v1"""

    def request_body(self, system, user, schema=None):
        fmt = ({"type": "json_schema", "json_schema": {"name": "form", "schema": schema}}
               if schema else {"type": "json_object"})
        return {"model": self.model, "messages": self._messages(system, user), "temperature": self.temperature,
                "max_tokens": self.max_tokens, "response_format": fmt}

    def chat(self, system, user, schema=None):
        data = self._post("/chat/completions", self.request_body(system, user, schema))
        choices = data.get("choices") or [{}]
        return (choices[0].get("message") or {}).get("content") or ""

    def _model_names(self):
        return {m.get("id") for m in self._get("/models").get("data", [])}


def make_llm(ai):
    """`ai` is the "ai" section of the config. Returns None when AI is off."""
    if ai["provider"] == "off":
        return None
    cls = {"ollama": Ollama, "openai": OpenAICompatible}[ai["provider"]]
    return cls(ai["url"], ai["model"], ai["timeout_s"], ai["max_tokens"], ai["temperature"], ai["api_key_env"])
