import { describe, expect, it } from 'vitest';

import { safeEqual } from '../../../src/helpers/safe-equal.ts';

describe('safeEqual', () => {
  it('accepts the expected secret', () => {
    expect(safeEqual('a-secret', 'a-secret')).toBe(true);
  });

  it.each(['', 'a-secreT', 'a-secret-longer', 'a-secre'])('refuses %j', (received) => {
    expect(safeEqual(received, 'a-secret')).toBe(false);
  });
});
