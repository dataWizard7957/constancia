"""Speech to text with Whisper (faster-whisper), run on this server. Free, open-source (MIT).

Audio is decoded from memory and never written to disk or logged.
Settings: the "speech" section of server/config.json (see config.py):
  mode "whisper" (used if faster-whisper is installed) | "fake" (tests) | "off";
  model tiny | base | small | medium | large-v3; device cpu | cuda; compute_type int8 | float16 ...
"""
import io
import threading


def decode_audio(audio):
    """Any format the browser records (webm/opus, ogg, mp4/aac, wav) -> 16 kHz mono float32, in memory.

    Done here rather than by faster-whisper's own decoder, which breaks with PyAV 15+.
    """
    import av
    import numpy as np
    chunks = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    with av.open(io.BytesIO(audio), mode="r") as container:
        for frame in container.decode(audio=0):
            chunks += [f.to_ndarray() for f in resampler.resample(frame)]
    chunks += [f.to_ndarray() for f in resampler.resample(None)]
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks, axis=1).reshape(-1).astype(np.float32) / 32768.0


class WhisperSTT:
    def __init__(self, model_name="small", device="cpu", compute_type="int8"):
        self.model = model_name
        self.device = device
        self.compute_type = compute_type
        self._model = None
        self._error = None
        # Load (and on first run, download) the model in the background so the server starts fast.
        threading.Thread(target=self._load, daemon=True).start()

    def _load(self):
        try:
            from faster_whisper import WhisperModel
            self._model = WhisperModel(self.model, device=self.device, compute_type=self.compute_type)
        except Exception as e:  # model missing, no network on first download, ...
            self._error = str(e)

    def ready(self):
        return self._model is not None

    def transcribe(self, audio, lang):
        if not self.ready():
            raise RuntimeError("speech model not loaded")
        samples = decode_audio(audio)
        if samples.size < 1600:  # under 0.1 s
            raise ValueError("no audio")
        segments, _ = self._model.transcribe(samples, language=lang[:2], vad_filter=True, beam_size=1)
        return " ".join(s.text.strip() for s in segments).strip()


class FakeSTT:
    """For tests: no model, fixed text."""
    model = "fake"

    def ready(self):
        return True

    def transcribe(self, audio, lang):
        if len(audio) < 100:
            raise ValueError("no audio")
        return "Texto de prueba dictado por voz." if lang.startswith("es") else "Test text dictated by voice."


def make_stt(speech):
    """`speech` is the "speech" section of the config."""
    mode = speech["mode"]
    if mode == "fake":
        return FakeSTT()
    if mode == "off":
        return None
    try:
        import faster_whisper  # noqa: F401
    except ImportError:
        return None
    return WhisperSTT(speech["model"], speech["device"], speech["compute_type"])
