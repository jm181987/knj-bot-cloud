FROM python:3.11-slim-bookworm
RUN pip install --no-cache-dir faster-whisper==1.2.1
WORKDIR /speech
COPY server.py .
RUN useradd -m -u 10001 speech
USER speech
ENV HF_HOME=/home/speech/.cache/huggingface OMP_NUM_THREADS=2
CMD ["python","server.py"]
