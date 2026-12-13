FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates poppler-utils python3 ffmpeg python3-venv curl && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/piper && /opt/piper/bin/pip install --no-cache-dir piper-tts==1.8.0
RUN mkdir -p /opt/piper-voices && cd /opt/piper-voices && for f in es_ES-sharvard-medium.onnx es_ES-sharvard-medium.onnx.json MODEL_CARD; do curl -fL --retry 3 -o "$f" "https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_ES/sharvard/medium/$f"; done
RUN python3 -m venv /opt/whisper && /opt/whisper/bin/pip install --no-cache-dir faster-whisper==1.2.1
RUN /opt/whisper/bin/python -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-small', local_dir='/opt/whisper-model')"
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
RUN find src -name '*.js' -print0 | xargs -0 -n1 node --check && node --input-type=module -e "await import('./src/db.js'); const b=await import('@whiskeysockets/baileys'); if(typeof (b.makeWASocket||b.default)!=='function'||!b.BufferJSON||!b.initAuthCreds||!b.proto?.Message?.AppStateSyncKeyData?.create) throw Error('Baileys v7 exports unavailable')"
RUN mkdir -p /app/voice-samples && node --input-type=module -e "const {localSpeech}=await import('./src/speech.js'); const {sampleText}=await import('./src/voice-picker.js'); const {writeFile}=await import('node:fs/promises'); for(const v of ['neural-female','neural-male']) await writeFile('/app/voice-samples/'+v+'.ogg',await localSpeech(sampleText,v))"
RUN /opt/whisper/bin/python -c "from faster_whisper import WhisperModel; WhisperModel('/opt/whisper-model', device='cpu', compute_type='int8', local_files_only=True)"
RUN mkdir /app/runtime && chown -R node:node /app
USER node
WORKDIR /app/runtime
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "/app/src/app.js"]
