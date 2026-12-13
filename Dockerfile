FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates poppler-utils python3 ffmpeg espeak-ng && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
RUN find src -name '*.js' -print0 | xargs -0 -n1 node --check && node --input-type=module -e "await import('./src/db.js'); const b=await import('@whiskeysockets/baileys'); if(typeof (b.makeWASocket||b.default)!=='function'||!b.BufferJSON||!b.initAuthCreds||!b.proto?.Message?.AppStateSyncKeyData?.create) throw Error('Baileys v7 exports unavailable')"
RUN node --input-type=module -e "const {localSpeech}=await import('./src/speech.js'); await localSpeech('Prueba de voz')"
RUN mkdir /app/runtime && chown -R node:node /app
USER node
WORKDIR /app/runtime
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", "/app/src/app.js"]
