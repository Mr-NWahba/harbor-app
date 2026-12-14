# Packages the app for a hosting service.
FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json ./
# The one outside package is Anthropic's official SDK, used for AI recommendations.
RUN npm ci --omit=dev
COPY server ./server
COPY scripts ./scripts
COPY public ./public
# Starter settings, read once when the database is empty.
COPY config ./config
# The database and backups live on a separate, persistent disk mounted at /data.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 TRACKER_DB=/data/tracker.db TRACKER_BACKUPS=/data/backups
EXPOSE 8080
CMD ["node", "server/index.js"]
