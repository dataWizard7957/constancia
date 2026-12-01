"""FastAPI entry point. All logic is in api.py.

uvicorn main:app --app-dir server --no-access-log
(The access log is turned off so nothing about requests is logged; bodies are never logged.)
"""
import os

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from api import Api
import config
from llm import make_llm
from store import Store
from stt import make_stt

cfg = config.load()  # server/config.json, or CONSTANCIA_CONFIG
api = Api(Store(os.environ.get("CONSTANCIA_DATA", os.path.join(os.path.dirname(__file__), "data"))),
          make_llm(cfg["ai"]), make_stt(cfg["speech"]))
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST", "PUT"],
                   allow_headers=["Content-Type"])


async def _call(request: Request):
    body = await request.body()
    path = request.url.path + ("?" + request.url.query if request.url.query else "")
    status, data = api.handle(request.method, path, body,
                              request.client.host if request.client else "")
    return JSONResponse(data, status_code=status, headers={"Cache-Control": "no-store"})


for _path in ("/health", "/advocate-key", "/reports", "/extract", "/transcribe"):
    app.add_api_route(_path, _call, methods=["GET", "POST", "PUT"])

app.mount("/", StaticFiles(directory=os.path.join(os.path.dirname(__file__), "..", "app"), html=True))
