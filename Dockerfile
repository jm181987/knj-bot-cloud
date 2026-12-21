FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-spa tesseract-ocr-por python3 ffmpeg python3-venv curl && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/piper && /opt/piper/bin/pip install --no-cache-dir piper-tts==1.8.0
RUN mkdir -p /opt/piper-voices && cd /opt/piper-voices && for f in es_ES-sharvard-medium.onnx es_ES-sharvard-medium.onnx.json MODEL_CARD; do curl -fL --retry 3 -o "$f" "https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_ES/sharvard/medium/$f"; done
RUN set -eu; cd /opt/piper-voices; for v in faber cadu jeff; do for f in pt_BR-$v-medium.onnx pt_BR-$v-medium.onnx.json MODEL_CARD; do target="$f"; if [ "$f" = MODEL_CARD ]; then target="pt_BR-$v-MODEL_CARD"; fi; curl -fL --retry 3 -o "$target" "https://huggingface.co/rhasspy/piper-voices/resolve/main/pt/pt_BR/$v/medium/$f"; done; done; grep -qi hifi_tts_92 pt_BR-faber-MODEL_CARD; grep -qi rdh pt_BR-cadu-MODEL_CARD; grep -qi rdh pt_BR-jeff-MODEL_CARD
RUN set -eu; cd /opt/piper-voices; for f in es_AR-daniela-medium.onnx es_AR-daniela-medium.onnx.json README.md; do target="$f"; if [ "$f" = README.md ]; then target=es_AR-daniela-medium-MODEL_CARD.md; fi; curl -fL --retry 3 -o "$target" "https://huggingface.co/mathigatti/piper-es_AR-daniela-medium/resolve/01e3fe1/$f"; done; grep -qi 'CC BY-SA 4.0' es_AR-daniela-medium-MODEL_CARD.md
RUN python3 -m venv /opt/whisper && /opt/whisper/bin/pip install --no-cache-dir faster-whisper==1.2.1
RUN /opt/whisper/bin/python -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-small', local_dir='/opt/whisper-model')"
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
RUN find src -name '*.js' -print0 | xargs -0 -n1 node --check && node --input-type=module -e "await import('./src/db.js'); const b=await import('@whiskeysockets/baileys'); if(typeof (b.makeWASocket||b.default)!=='function'||!b.BufferJSON||!b.initAuthCreds||!b.proto?.Message?.AppStateSyncKeyData?.create) throw Error('Baileys v7 exports unavailable')"
RUN mkdir -p /app/voice-samples && node --input-type=module -e "const {localSpeech}=await import('./src/speech.js'); const {voices,sampleFor}=await import('./src/voice-picker.js'); const {writeFile}=await import('node:fs/promises'); for(const v of voices.filter(v=>v.model)) await writeFile('/app/voice-samples/'+v.id+'.ogg',await localSpeech(sampleFor(v.id),v.id,{speed:1}))"
RUN /opt/whisper/bin/python -c "from faster_whisper import WhisperModel; WhisperModel('/opt/whisper-model', device='cpu', compute_type='int8', local_files_only=True)"
RUN mkdir /app/runtime && chown -R node:node /app
USER node
WORKDIR /app/runtime
# Commit desplegado para GET /version. Coolify expone SOURCE_COMMIT como
# variable predefinida; en Compose se pasa como build arg (ver compose.yaml).
# Sin valor, /version responde commit "unknown" (no se inventa).
ARG SOURCE_COMMIT=
ENV NODE_ENV=production PORT=3000 SOURCE_COMMIT=${SOURCE_COMMIT}
EXPOSE 3000
CMD ["node", "/app/src/app.js"]
