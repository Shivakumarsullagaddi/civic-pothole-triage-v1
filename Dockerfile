# Pothole MRV: one container serves the API and the website (Cloud Run).
# The ONNX models are not in git: the deploy workflow pulls the gated models from the
# models bucket into backend/models/ and checks their SHA-256 before this build runs.

# ---- 1. Build the website ----
FROM node:24-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Firebase web config is public by design (it ships in the browser bundle).
ARG VITE_FIREBASE_API_KEY VITE_FIREBASE_AUTH_DOMAIN VITE_FIREBASE_PROJECT_ID VITE_FIREBASE_APP_ID VITE_FIREBASE_MESSAGING_SENDER_ID
RUN npm run build

# ---- 2. API + website ----
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY backend/harness ./harness
COPY backend/models/*.onnx ./models/
COPY --from=web /web/dist ./static
RUN useradd --uid 10001 --no-create-home mrv && chown -R mrv /app
USER mrv
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
