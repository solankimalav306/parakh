# ---- build the Angular app and the Nest API
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY apps/web/package*.json apps/web/
RUN cd apps/web && npm ci
COPY apps/api/package*.json apps/api/
RUN cd apps/api && npm ci
COPY apps ./apps
RUN cd apps/web && npx ng build && cd ../api && npx nest build

# ---- runtime: Node + Python (local OCR) 
FROM node:24-bookworm-slim
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=512
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv python3-pip ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN python3 -m venv /opt/ocr && /opt/ocr/bin/pip install --no-cache-dir liteparse
ENV OCR_BIN=/opt/ocr/bin/lit
COPY apps/api/package*.json apps/api/
RUN cd apps/api && npm ci --omit=dev
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY data data
# the recognition models download on first use; do it now so the first upload is fast
RUN mkdir -p /tmp/w && cd /tmp/w && printf 'warm' > w.txt && (/opt/ocr/bin/lit parse w.txt --format text -q || true)
# the multilingual local models download on first use; fetch them now
RUN cd apps/api && node -e "import('@huggingface/transformers').then(async t=>{await t.pipeline('feature-extraction','Xenova/all-MiniLM-L6-v2',{dtype:'q8'});await t.pipeline('text-classification','Xenova/ms-marco-MiniLM-L-6-v2',{dtype:'q8'});console.log('models cached')}).catch(e=>console.log('skip',e.message))"
RUN mkdir -p data/uploads data/cache
EXPOSE 3000
WORKDIR /app/apps/api
CMD ["node","dist/main"]
