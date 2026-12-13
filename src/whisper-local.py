import sys
import json
from faster_whisper import WhisperModel

model = WhisperModel("/opt/whisper-model", device="cpu", compute_type="int8", cpu_threads=2, num_workers=1, local_files_only=True)
segments, info = model.transcribe(sys.argv[1], beam_size=3, vad_filter=True, condition_on_previous_text=False)
text = " ".join(segment.text.strip() for segment in segments).strip()
print(json.dumps({"text": text[:8000]}, ensure_ascii=False))
