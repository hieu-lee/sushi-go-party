import { createHmac } from 'node:crypto';
import type { IceServer } from '../shared/protocol';

/** STUN/TURN settings for voice. Credentials are only ever sent to seated players, never served from a public URL. */
export interface IceConfig {
  stunUrls: string[];
  turnUrls: string[];
  /** Static long-term credentials. */
  turnUsername?: string;
  turnCredential?: string;
  /** coturn `use-auth-secret`: per-seat credentials that expire. Takes precedence over static credentials. */
  turnSecret?: string;
  turnTtlSeconds: number;
}

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export function iceConfigFromEnv(env: NodeJS.ProcessEnv): IceConfig {
  const stunUrls = list(env.STUN_URLS);
  const ttl = Number(env.TURN_TTL_SECONDS);
  return {
    stunUrls: stunUrls.length > 0 ? stunUrls : ['stun:stun.l.google.com:19302'],
    turnUrls: list(env.TURN_URLS),
    turnUsername: env.TURN_USERNAME || undefined,
    turnCredential: env.TURN_CREDENTIAL || undefined,
    turnSecret: env.TURN_SECRET || undefined,
    turnTtlSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl : 3600,
  };
}

export function iceServersFor(config: IceConfig, now: number, seatId: string): IceServer[] {
  const servers: IceServer[] = [];
  if (config.stunUrls.length > 0) servers.push({ urls: config.stunUrls });
  if (config.turnUrls.length === 0) return servers;
  if (config.turnSecret) {
    const username = `${Math.floor(now / 1000) + config.turnTtlSeconds}:${seatId}`;
    const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
    servers.push({ urls: config.turnUrls, username, credential });
  } else if (config.turnUsername && config.turnCredential) {
    servers.push({ urls: config.turnUrls, username: config.turnUsername, credential: config.turnCredential });
  }
  return servers;
}
