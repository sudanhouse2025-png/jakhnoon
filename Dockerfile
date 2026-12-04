# Jakhnoon - one Node process, one port. Data lives in Supabase (Postgres + Storage),
# so nothing here needs a durable disk.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY web ./web
# PORT is what the host routes to; 3000 is the default most PaaS platforms use.
ENV NODE_ENV=production \
    PORT=3000 \
    SINGLE_PORT=1 \
    DATA_DIR=/tmp/jakhnoon
EXPOSE 3000
CMD ["node", "server/index.js"]
