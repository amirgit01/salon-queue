import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function hash(secret) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(String(secret), salt, 32).toString('hex')}`;
}

export function matches(secret, stored) {
  const [salt, key] = stored.split(':');
  return timingSafeEqual(scryptSync(String(secret), salt, 32), Buffer.from(key, 'hex'));
}
