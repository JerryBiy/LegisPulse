FROM node:24-slim

# ffmpeg (audio chunking) + yt-dlp (YouTube live audio).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev
COPY monitor.js ./

USER node
CMD ["node", "monitor.js"]
