import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../src/errors.ts';
import { vendorStatus } from '../../../src/helpers/error.ts';
import { HttpError } from '../../../src/helpers/http.ts';
import log from '../../../src/helpers/logger.ts';
import { vendorError } from '../../utils.ts';

describe('vendorStatus', () => {
  beforeEach(() => {
    vi.spyOn(log, 'warn').mockImplementation(() => {
      /* do nothing */
    });
  });

  it('returns the status of the vendor answer behind an app error', () => {
    expect(vendorStatus(vendorError(404))).toBe(404);
  });

  it('returns the status of a vendor answer', () => {
    expect(vendorStatus(new HttpError('failed', { method: 'GET', url: 'https://vendor' }, { status: 401 }))).toBe(401);
  });

  it('returns undefined when the vendor did not answer', () => {
    expect(vendorStatus(vendorError())).toBeUndefined();
    expect(vendorStatus(new AppError(500, 'failed', new Error('parse')))).toBeUndefined();
    expect(vendorStatus(new Error('failed'))).toBeUndefined();
    expect(vendorStatus(undefined)).toBeUndefined();
  });
});
