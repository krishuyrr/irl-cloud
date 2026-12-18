FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV SRT_PORT=9000

EXPOSE 3000/tcp
EXPOSE 9000/udp

VOLUME ["/app/data"]

CMD ["npm", "start"]
