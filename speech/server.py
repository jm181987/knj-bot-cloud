import os, json, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from faster_whisper import WhisperModel
model=None
lock=threading.Lock()
MAX=10*1024*1024
class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, payload):
        body=json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        self.send_json(200 if self.path=='/health' else 404,{'status':'ok'})
    def do_POST(self):
        global model
        if self.path!='/transcribe': return self.send_json(404,{'error':'not found'})
        try: length=int(self.headers.get('Content-Length','0'))
        except ValueError: return self.send_json(400,{'error':'length'})
        if not 0<length<=MAX: return self.send_json(413,{'error':'size'})
        if not lock.acquire(blocking=False): return self.send_json(429,{'error':'busy'})
        try:
            self.connection.settimeout(30)
            data=self.rfile.read(length)
            if len(data)!=length: return self.send_json(400,{'error':'incomplete'})
            with tempfile.NamedTemporaryFile(suffix='.mp3') as tmp:
                tmp.write(data); tmp.flush()
                if model is None: model=WhisperModel(os.environ.get('WHISPER_MODEL','base'),device='cpu',compute_type='int8',cpu_threads=2,num_workers=1)
                segments,_=model.transcribe(tmp.name,beam_size=1,vad_filter=True)
                text=' '.join(s.text.strip() for s in segments).strip()
            self.send_json(200,{'text':text[:8000]})
        except Exception:
            self.send_json(500,{'error':'transcription failed'})
        finally: lock.release()
ThreadingHTTPServer(('0.0.0.0',8090),Handler).serve_forever()
