import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Compares a received secret with the expected one in a time that tells nothing of either (length included). */
export const safeEqual = (received: string, expected: string): boolean =>
  timingSafeEqual(digest(received), digest(expected));
