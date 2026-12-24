FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY index.html communication.html communication.css communication.js race.html race.css race.js live-key.js live-timeline.js server.js ./
COPY site-atmosphere.css site-network.js audio-settings.js physical-key.js live-invite.js solo-race.js ./
COPY mission.html mission.css mission.js mission-places.js mission-island.webp mission-scenes.webp mission-journeys.webp live-signal-audio.js station-calls.js station-signal-inspector.js station-mail.js ./
COPY mission-heights.webp mission-depths.webp ./
COPY server ./server
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
USER node
CMD ["node", "server.js"]
