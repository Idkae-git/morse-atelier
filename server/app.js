import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { attachRealtime } from "./realtime.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/communication.html", "communication.html"],
  ["/communication.css", "communication.css"],
  ["/communication.js", "communication.js"],
  ["/race.html", "race.html"],
  ["/race.css", "race.css"],
  ["/race.js", "race.js"],
  ["/mission.html", "mission.html"],
  ["/mission.css", "mission.css"],
  ["/mission.js", "mission.js"],
  ["/mission-places.js", "mission-places.js"],
  ["/mission-island.webp", "mission-island.webp"],
  ["/mission-scenes.webp", "mission-scenes.webp"],
  ["/mission-journeys.webp", "mission-journeys.webp"],
  ["/mission-heights.webp", "mission-heights.webp"],
  ["/mission-depths.webp", "mission-depths.webp"],
  ["/live-key.js", "live-key.js"],
  ["/audio-settings.js", "audio-settings.js"],
  ["/physical-key.js", "physical-key.js"],
  ["/live-invite.js", "live-invite.js"],
  ["/live-signal-audio.js", "live-signal-audio.js"],
  ["/station-calls.js", "station-calls.js"],
  ["/station-signal-inspector.js", "station-signal-inspector.js"],
  ["/station-mail.js", "station-mail.js"],
  ["/solo-race.js", "solo-race.js"],
  ["/morse-engine.js", "server/morse-engine.js"],
  ["/morse-alphabet.js", "server/morse-alphabet.js"],
  ["/morse-recording.js", "server/morse-recording.js"],
  ["/race-prompts.js", "server/race-prompts.js"],
  ["/race-review.js", "server/race-review.js"],
  ["/live-timeline.js", "live-timeline.js"],
  ["/site-atmosphere.css", "site-atmosphere.css"],
  ["/site-network.js", "site-network.js"]
]);

export function createMorseServer({ allowedOrigins = [], realtime = {} } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    const trainingPage = request.path === "/" || request.path === "/index.html";
    const scriptPolicy = trainingPage ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'";
    const stylePolicy = trainingPage ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'";
    response.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Content-Security-Policy": `default-src 'self'; ${scriptPolicy}; ${stylePolicy}; connect-src 'self' ws: wss:; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`
    });
    next();
  });
  for (const [route, file] of WEB_FILES) app.get(route, (_request, response) => response.sendFile(path.join(root, file)));
  app.get("/healthz", (_request, response) => response.json({ status: "ok" }));
  app.use((_request, response) => response.status(404).type("text").send("Not found"));

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    serveClient: true,
    maxHttpBufferSize: 10_000,
    cors: allowedOrigins.length ? { origin: allowedOrigins, methods: ["GET", "POST"] } : undefined,
    connectionStateRecovery: false,
    pingInterval: 10000,
    pingTimeout: 8000
  });
  const state = attachRealtime(io, realtime);
  return { app, httpServer, io, state };
}
