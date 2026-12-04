# Jakhnoon — one Node process, one port, SQLite + uploads on a mounted volume.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY web ./web
ENV NODE_ENV=production \
    PORT=8080 \
    SINGLE_PORT=1 \
    DATA_DIR=/data
EXPOSE 8080
VOLUME ["/data"]
CMD ["node", "server/index.js"]
