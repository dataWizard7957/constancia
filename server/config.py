"""Server settings: built-in defaults <- config file <- environment variables.

The file is server/config.json, or the path in CONSTANCIA_CONFIG.
Environment overrides (handy for one run, tests and the eval):

  AI_PROVIDER     "ollama" | "openai" (any OpenAI-compatible server: llama.cpp, vLLM, LM Studio, ...) | "off"
  AI_URL          base URL of that server
  AI_MODEL        model name, exactly as the server knows it
  AI_API_KEY_ENV  NAME of the env variable holding an API key (the key itself never goes in the file)
  AI_TIMEOUT_S, AI_MAX_TOKENS, AI_TEMPERATURE
  STT_MODE        "whisper" | "fake" (tests) | "off"
  WHISPER_MODEL   tiny | base | small | medium | large-v3
  WHISPER_DEVICE  cpu | cuda;  WHISPER_COMPUTE_TYPE  int8 | float16 | ...
"""
import copy
import json
import os

DEFAULT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
PROVIDERS = {"ollama", "openai", "off"}
STT_MODES = {"whisper", "fake", "off"}

DEFAULTS = {
    "ai": {"provider": "ollama", "url": "http://127.0.0.1:11434", "model": "gemma2:2b",
           "api_key_env": "", "timeout_s": 120, "max_tokens": 800, "temperature": 0},
    "speech": {"mode": "whisper", "model": "small", "device": "cpu", "compute_type": "int8"},
}

ENV = {  # env name -> (section, key, type)
    "AI_PROVIDER": ("ai", "provider", str), "AI_URL": ("ai", "url", str), "AI_MODEL": ("ai", "model", str),
    "AI_API_KEY_ENV": ("ai", "api_key_env", str), "AI_TIMEOUT_S": ("ai", "timeout_s", float),
    "AI_MAX_TOKENS": ("ai", "max_tokens", int), "AI_TEMPERATURE": ("ai", "temperature", float),
    "STT_MODE": ("speech", "mode", str), "WHISPER_MODEL": ("speech", "model", str),
    "WHISPER_DEVICE": ("speech", "device", str), "WHISPER_COMPUTE_TYPE": ("speech", "compute_type", str),
}


class ConfigError(ValueError):
    pass


def load(path=None, env=None):
    env = os.environ if env is None else env
    path = path or env.get("CONSTANCIA_CONFIG") or DEFAULT_PATH
    cfg = copy.deepcopy(DEFAULTS)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            try:
                data = json.load(f)
            except ValueError as e:
                raise ConfigError(f"{path}: not valid JSON ({e})") from None
        for section in ("ai", "speech"):
            for k, v in (data.get(section) or {}).items():
                if k not in cfg[section]:
                    raise ConfigError(f"{path}: unknown setting {section}.{k}")
                cfg[section][k] = v
        if "api_key" in (data.get("ai") or {}):
            raise ConfigError("put the API key in an environment variable, not in the config file")
    for name, (section, key, typ) in ENV.items():
        if env.get(name):
            cfg[section][key] = typ(env[name])
    if cfg["ai"]["provider"] not in PROVIDERS:
        raise ConfigError(f"ai.provider must be one of {sorted(PROVIDERS)}")
    if cfg["speech"]["mode"] not in STT_MODES:
        raise ConfigError(f"speech.mode must be one of {sorted(STT_MODES)}")
    cfg["ai"]["url"] = str(cfg["ai"]["url"]).rstrip("/")
    return cfg


if __name__ == "__main__":
    # Used by scripts/run-demo.sh:  python server/config.py ai.model
    import sys
    c = load()
    for want in sys.argv[1:] or ["ai.provider", "ai.url", "ai.model"]:
        section, key = want.split(".")
        print(c[section][key])
