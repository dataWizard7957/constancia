# Constancia 
Your story, Your evidence

**A safe, Spanish-first way to report harm from AI and brain technology.**

A person tells what happened in their own words, typed or spoken. Constancia helps turn the story into a structured report, encrypts it on the phon. And then sends it to an advocate, who is the only one who can read it. The advocate sees patterns across reports, such as several people reporting the same company for the same harm.


**▶ [2-minute demo video](https://www.youtube.com/watch?v=v961J7xbzIw)**

## Why

Harm from AI and neurotechnology mostly becomes visible only when it reaches the news. The main trackers, the [AI Incident Database](https://incidentdatabase.ai/) and the [OECD AI Incidents Monitor](https://oecd.ai/en/incidents), are built largely from published reports. [AJL's Harm Report](https://report.ajl.org/) takes first-hand reports, but for AI in general.

There is no private channel for first-hand reports focused on neurotechnology designed for Latin America. A worker in Chile refused a loan by an algorithm, or someone whose brain-data headband shared their recordings, has nowhere built for them.

Constancia is designed to fill that gap:

- **Spanish first,** for Chile and Latin America (English also available).
- **Neurotech-aware:** brain and other body data are first-class in the form, including health or mental states *inferred* from ordinary sensors, such as a phone's motion sensor.
- **Safe for frightened reporters:** anonymous by default, encrypted on the phone, nothing sent without consent.
- **Useful to advocates:** first-hand reports become patterns an organization can act on, and can later feed the global trackers.

## Not decided yet, on purpose

The harm categories, who can read reports, whether to ask for contact details, how long reports are kept, who holds the keys, and how the platform is governed will be decided with the host organization and the people who report. See phase 1 of the [roadmap](docs/roadmap.md).

## What it does

**For the reporter (phone, works offline):**

1. **Tell the story:** type it, or tap 🎤 to speak (Whisper speech-to-text on the Constancia server, after a consent box; audio is never stored).
2. **Hide personal details:** the app spots names, emails, phone numbers and ID numbers (such as a Chilean RUT) on the phone. The reporter taps **Hide** to replace them with `[oculto]`.
3. **Optional AI help:** a small open model suggests the main form fields. Every suggestion shows the words it came from, and the reporter must keep, edit or clear each one before sending.
4. **Consent:** a clear screen shows what will be sent and where. Contact details are optional and off by default.
5. **Send:** the report is encrypted on the phone, and the reporter gets a receipt ID.

**For the advocate (laptop):**

- Load the private key, then fetch and decrypt reports in the browser.
- Filter by company, harm, data type and country, and see counts of similar reports.
- See which fields came from AI and which the reporter checked or changed.
- Export to JSON, or to a draft format for AI incident trackers (contact details and the reporter's story are never exported).

## Quick start

Requirements: Python 3.10+, Node.js 20+, [Ollama](https://ollama.com/), and Chrome or Edge.

```bash
pip install -r server/requirements.txt   # server, including faster-whisper for the microphone
npm install                              # Playwright, for the end-to-end tests only
scripts/run-demo.sh                      # starts Ollama if needed, the server and the app; loads 15 fake reports
```

Run the script in Git Bash or WSL.

- **Reporter:** http://127.0.0.1:8800/ (use Chrome DevTools mobile view, or an Android phone with `adb reverse tcp:8800 tcp:8800`; the browser's encryption needs `localhost` or HTTPS).
- **Advocate:** http://127.0.0.1:8800/#/advocate → **Load key file** → `demo/advocate-demo-key.json` → **Fetch and decrypt reports**.

The demo key is fake and public on purpose: anyone with this repository can read the demo reports.

## AI

The AI is optional, only suggests, and runs on a server you control.

- **Model-agnostic.** All settings are in [`server/config.json`](server/config.json): Ollama (default) or any OpenAI-compatible server (llama.cpp, vLLM, LM Studio, LocalAI). `"provider": "off"` turns AI off, and the form still works. Override for one run with environment variables, e.g. `AI_MODEL=llama3.2:3b scripts/run-demo.sh`.
- **Grounded.** Each suggestion must quote the story. Quotes are matched ignoring case, accents and punctuation, and longer quotes may differ slightly (a typo or a missing word). The reporter always sees the story's own words, never the model's version. Anything without a matching quote is dropped.
- **Limited.** The AI suggests only 7 fields: technology, company, product, harm, date (and whether it is unsure) and country. Contact details are never suggested.
- **Measured.** On 15 short fake test stories in Spanish and English, the default model (gemma2:2b) gets **58% of fields right in about 8 seconds per story** on a laptop with a 4 GB GPU. That is why every suggestion must be checked. Full results: [`docs/eval.md`](docs/eval.md). Re-run with `python server/eval/run_eval.py`.

API keys are never stored in the config file, only the name of an environment variable. The story is sent to whichever AI server you configure, so use one you run yourself.

## Privacy and security design

- **No accounts.** Anonymous by default.
- **Nothing leaves the phone** before the consent screen and a tap on Send. Drafts stay on the phone.
- **End-to-end encrypted:** ephemeral ECDH P-256 with the advocate's public key, HKDF-SHA256, AES-GCM-256, with the report id bound as additional data ([`app/src/crypto.js`](app/src/crypto.js)).
- **The server stores only encrypted envelopes** with exactly the fields `id, alg, epk, salt, iv, ciphertext`. Anything else is refused.
- **No content is logged.** The AI and speech endpoints keep the story and audio in memory for that request only. The servers log only method, path and status.
- **No legal judgement or advice,** in the app or in AI output.

## Architecture

```
Phone (installable web app, offline)      Constancia server (Python)                  Advocate laptop
 draft stays on the phone                  POST /transcribe  audio -> text (memory only)
 hide details, consent screen              POST /extract     story -> fields (memory only)
 encrypt (ECDH + AES-GCM) ---- envelope -> POST /reports     stores encrypted file  -> decrypt in browser
```

- **App:** plain JavaScript modules, no build step, no runtime dependencies ([`app/`](app/)). All text is in locale files ([`app/src/locales/`](app/src/locales/)).
- **Server:** framework-free logic in [`server/api.py`](server/api.py), served by a standard-library dev server or FastAPI (`uvicorn main:app --app-dir server --no-access-log`).

## Tests

```bash
python -m pytest server/tests -q                      # server: 59 tests
node --test app/tests/app.test.mjs                    # app logic: 17 tests
node --test --test-concurrency=1 tests/e2e.test.mjs   # end-to-end in mobile Chrome: 6 tests
python server/eval/run_eval.py                        # AI accuracy on the 15 test stories -> docs/eval.md
```

The end-to-end AI test uses the real model and is skipped if it isn't running.

## Limits 

This is a prototype. Before any real use:

- **Not audited.** No security review yet.
- **One advocate key.** No rotation or recovery: if the key file is lost, the reports are lost.
- **Key trust.** The phone trusts the public key the server gives it. The key fingerprint is shown on the consent screen, but nobody verifies it yet.
- **No metadata protection.** The server sees IP addresses and timing.
- **Demo-only access control.** Fetching reports and publishing the key work only from the same computer (localhost). A real deployment needs advocate login.
- **AI accuracy** is measured on short, fake stories. Real stories are longer and messier.
- **Hiding details can miss things,** such as names without an introduction, addresses or workplaces.
- **Spanish text** needs review by a native Chilean speaker.
- **Tracker export is a draft.** Field names must be confirmed with AIID and the OECD AI Incidents Monitor. We haven't found a category for brain data in either tracker.

## What's next

The fellowship plan has four phases: agree the pilot with the host organization and talk to real users; get pilot-ready (security and legal review, better AI, neurotech harm types); run the pilot; then share what we learn and hand over. See [`docs/roadmap.md`](docs/roadmap.md).

## License

Apache-2.0. See [`LICENSE`](LICENSE).
