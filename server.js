import "dotenv/config";
import { createMorseServer } from "./server/app.js";

const host = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
const realtime = {
  idleMs: Number(process.env.TRANSMISSION_IDLE_MS || 2000),
  jitterBufferMs: Number(process.env.JITTER_BUFFER_MS || 90),
  mailboxFile: process.env.MORSE_MAILBOX_FILE
};
const { httpServer } = createMorseServer({ allowedOrigins, realtime });

httpServer.listen(port, host, () => {
  console.log(`MORSE / ATELIER ecoute sur http://${host}:${port}`);
});

const shutdown = () => httpServer.close(() => process.exit(0));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
