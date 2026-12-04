import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../src/errors.ts';
import { handleExternalApiError, vendorStatus } from '../../../src/helpers/error.ts';
import { HttpError } from '../../../src/helpers/http.ts';
import log from '../../../src/helpers/logger.ts';
import { promApiErrorsCounter } from '../../../src/metrics/prometheus.ts';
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

describe('handleExternalApiError', () => {
  beforeEach(() => {
    vi.spyOn(log, 'warn').mockImplementation(() => {
      /* do nothing */
    });
  });

  const countOf = async (labels: Record<string, string>): Promise<number> =>
    (await promApiErrorsCounter.get()).values.find(
      (value) => value.labels['vendor'] === labels['vendor'] && value.labels['status'] === labels['status'],
    )?.value ?? 0;

  it('counts the failed call by vendor and status, not by URL', async () => {
    const before = await countOf({ vendor: 'strava', status: '404' });

    expect(() =>
      handleExternalApiError(
        'strava',
        'failed',
        new HttpError('failed', { method: 'GET', url: 'https://strava/activities/123' }, { status: 404 }),
      ),
    ).toThrow('failed');

    expect(await countOf({ vendor: 'strava', status: '404' })).toBe(before + 1);
    expect(JSON.stringify((await promApiErrorsCounter.get()).values)).not.toContain('activities/123');
  });

  it('counts a call without answer by its network error code', async () => {
    const before = await countOf({ vendor: 'garmin', status: 'ETIMEDOUT' });

    expect(() =>
      handleExternalApiError(
        'garmin',
        'failed',
        new HttpError('failed', { method: 'GET', url: 'https://garmin' }, { code: 'ETIMEDOUT' }),
      ),
    ).toThrow('failed');

    expect(await countOf({ vendor: 'garmin', status: 'ETIMEDOUT' })).toBe(before + 1);
  });
});
