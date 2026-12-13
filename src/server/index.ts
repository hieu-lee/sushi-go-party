import { createSushiServer } from './app';

const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? '127.0.0.1';
const mode = process.env.SUSHI_API_ONLY === '1' ? 'api' : process.env.NODE_ENV === 'production' ? 'production' : 'dev';
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const server = createSushiServer({
  mode, allowedOrigins, releaseSha: process.env.SUSHI_RELEASE_SHA, restartFile: process.env.SUSHI_RESTART_FILE,
  log: (message) => console.error(message),
});
const address = await server.listen(port, host);
console.log(`Sushi Go Party (${mode}) on ${address.url}`);

let closing = false;
const shutdown = (): void => {
  if (closing) return;
  closing = true;
  void server.close().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
