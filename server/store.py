"""File store for encrypted envelopes and the advocate public key.

One JSON file per envelope in <root>/reports/. The store never sees plaintext:
the API only hands it envelopes that passed validation (fixed keys, base64 fields).
"""
import json
import os
import re
import threading

ID_RE = re.compile(r"^R-[2-9A-HJ-NP-Z]{4,8}$")


class Store:
    def __init__(self, root):
        self.root = root
        self.reports_dir = os.path.join(root, "reports")
        os.makedirs(self.reports_dir, exist_ok=True)
        self._lock = threading.Lock()

    def _report_path(self, report_id):
        if not ID_RE.match(report_id):
            raise ValueError("bad id")
        return os.path.join(self.reports_dir, report_id + ".json")

    def save_envelope(self, envelope):
        path = self._report_path(envelope["id"])
        with self._lock:
            # "x" mode: fail if the id already exists, never overwrite.
            with open(path, "x", encoding="utf-8") as f:
                json.dump(envelope, f)

    def list_envelopes(self):
        out = []
        for name in sorted(os.listdir(self.reports_dir)):
            if name.endswith(".json"):
                with open(os.path.join(self.reports_dir, name), encoding="utf-8") as f:
                    out.append(json.load(f))
        out.sort(key=lambda e: e.get("received_at", ""))
        return out

    @property
    def key_path(self):
        return os.path.join(self.root, "advocate_key.json")

    def get_key(self):
        try:
            with open(self.key_path, encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            return None

    def set_key(self, key):
        with self._lock:
            with open(self.key_path, "w", encoding="utf-8") as f:
                json.dump(key, f)
