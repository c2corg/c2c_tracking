import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getExternalFile } from '../../../../src/helpers/external-url.ts';
import { http } from '../../../../src/helpers/http.ts';
import log from '../../../../src/helpers/logger.ts';
import type { CorosAuth, WorkoutRecord, WorkoutRecords } from '../../../../src/server/coros/coros.api.ts';
import { CorosApi } from '../../../../src/server/coros/coros.api.ts';
import { respond } from '../../../utils.ts';

// the HTTP calls are mocked, not the errors
vi.mock('../../../../src/helpers/http.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  http: { get: vi.fn(), post: vi.fn(), postForm: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../src/helpers/external-url.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getExternalFile: vi.fn(),
}));

describe('Coros API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(log, 'info').mockImplementation(() => {
      /* do nothing */
    });
    vi.spyOn(log, 'warn').mockImplementation(() => {
      /* do nothing */
    });
  });

  describe('exchangeToken', () => {
    it('throws if request fails', async () => {
      vi.mocked(http).post.mockRejectedValueOnce(undefined);

      const api = new CorosApi();

      await expect(api.exchangeToken('code')).rejects.toMatchInlineSnapshot(
        `[Error: Error on Coros token exchange request]`,
      );
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('calls coros API', async () => {
      const auth: CorosAuth = { access_token: 'access_token', refresh_token: 'refresh_token', openId: '1' };
      vi.mocked(http).post.mockResolvedValueOnce(respond(auth));

      const api = new CorosApi();
      const result = await api.exchangeToken('code');

      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(
        'https://open.coros.com/oauth2/accesstoken',
        {
          code: 'code',
          grant_type: 'authorization_code',
          redirect_uri: 'http://localhost:8080/trackers/coros/exchange-token',
          client_id: 'f263ed9257c74e808befaf548a27852c',
          client_secret: '902d20cc-c2a8-4536-89a9-41e0f7626977',
        },
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
      expect(result).toMatchInlineSnapshot(`
        {
          "access_token": "access_token",
          "openId": "1",
          "refresh_token": "refresh_token",
        }
      `);
    });
  });

  describe('deauthorize', () => {
    it('throws if request fails', async () => {
      vi.mocked(http).post.mockRejectedValueOnce(undefined);

      const api = new CorosApi();

      await expect(api.deauthorize('token')).rejects.toMatchInlineSnapshot(
        `[Error: Error on Coros deauthorize request]`,
      );
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('calls coros API', async () => {
      vi.mocked(http).post.mockResolvedValueOnce(respond());

      const api = new CorosApi();
      await api.deauthorize('token');

      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(
        'https://open.coros.com/oauth2/deauthorize',
        { token: 'token' },
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
    });
  });

  describe('refreshAuth', () => {
    it('throws if request fails', async () => {
      vi.mocked(http).post.mockRejectedValueOnce(undefined);

      const api = new CorosApi();

      await expect(api.refreshAuth('token')).rejects.toMatchInlineSnapshot(
        `[Error: Error on Coros refresh token request]`,
      );
      expect(http.post).toHaveBeenCalledTimes(1);
    });

    it('calls coros API', async () => {
      vi.mocked(http).post.mockResolvedValueOnce(respond());

      const api = new CorosApi();
      await api.refreshAuth('token');

      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(
        'https://open.coros.com/oauth2/refresh-token',
        {
          grant_type: 'refresh_token',
          refresh_token: 'token',
          client_id: 'f263ed9257c74e808befaf548a27852c',
          client_secret: '902d20cc-c2a8-4536-89a9-41e0f7626977',
        },
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
    });
  });

  describe('getWorkouts', () => {
    it('throws if request fails', async () => {
      vi.mocked(http).get.mockRejectedValueOnce(undefined);

      const api = new CorosApi();

      await expect(api.getWorkouts('token', '1', 20230201, 20230228)).rejects.toMatchInlineSnapshot(
        `[Error: Error on Coros getWorkouts request]`,
      );
      expect(http.get).toHaveBeenCalledTimes(1);
    });

    it('calls coros API', async () => {
      const workouts: WorkoutRecords = {
        data: [
          {
            labelId: '1234',
            mode: 8,
            subMode: 1,
            startTime: 1516096869,
            endTime: 1516097362,
            startTimezone: 32,
            endTimezone: 32,
            deviceName: 'COROS PACE',
            fitUrl: 'https://oss.coros.com/fit/407419767966679040/418173292602490880.fit',
          },
        ],
        message: 'OK',
        result: '0000',
      };
      vi.mocked(http).get.mockResolvedValueOnce(respond(workouts));

      const api = new CorosApi();
      const result = await api.getWorkouts('token', '1', 20230201, 20230228);

      expect(http.get).toHaveBeenCalledTimes(1);
      expect(http.get).toHaveBeenCalledWith('https://open.coros.com/v2/coros/sport/list', {
        params: { token: 'token', openId: '1', startDate: 20230201, endDate: 20230228 },
      });
      expect(result).toMatchInlineSnapshot(`
        {
          "data": [
            {
              "deviceName": "COROS PACE",
              "endTime": 1516097362,
              "endTimezone": 32,
              "fitUrl": "https://oss.coros.com/fit/407419767966679040/418173292602490880.fit",
              "labelId": "1234",
              "mode": 8,
              "startTime": 1516096869,
              "startTimezone": 32,
              "subMode": 1,
            },
          ],
          "message": "OK",
          "result": "0000",
        }
      `);
    });
  });

  describe('getWorkoutDetails', () => {
    it('throws if request fails', async () => {
      vi.mocked(http).get.mockRejectedValueOnce(undefined);

      const api = new CorosApi();

      await expect(api.getWorkoutDetails('token', 'workoutId', 8, 1, 'openId')).rejects.toMatchInlineSnapshot(
        `[Error: Error on Coros getWorkoutDetails request]`,
      );
      expect(http.get).toHaveBeenCalledTimes(1);
    });

    it('calls coros API', async () => {
      const workout: WorkoutRecord = {
        data: {
          labelId: '1234',
          mode: 8,
          subMode: 1,
          startTime: 1516096869,
          endTime: 1516097362,
          startTimezone: 32,
          endTimezone: 32,
          fitUrl: 'https://oss.coros.com/fit/407419767966679040/418173292602490880.fit',
        },
        message: 'OK',
        result: '0000',
      };
      vi.mocked(http).get.mockResolvedValueOnce(respond(workout));

      const api = new CorosApi();
      const result = await api.getWorkoutDetails('token', 'workoutId', 8, 1, 'openId');

      expect(result).toMatchInlineSnapshot(`
        {
          "data": {
            "endTime": 1516097362,
            "endTimezone": 32,
            "fitUrl": "https://oss.coros.com/fit/407419767966679040/418173292602490880.fit",
            "labelId": "1234",
            "mode": 8,
            "startTime": 1516096869,
            "startTimezone": 32,
            "subMode": 1,
          },
          "message": "OK",
          "result": "0000",
        }
      `);
      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('getFIT', () => {
    it('refuses URLs that are not external', async () => {
      const api = new CorosApi();

      await expect(api.getFIT('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/not an external URL/);
      expect(getExternalFile).not.toHaveBeenCalled();
    });

    it('throws if request fails', async () => {
      vi.mocked(getExternalFile).mockRejectedValueOnce(new Error('File over 20971520 bytes'));

      const api = new CorosApi();

      await expect(api.getFIT('https://oss.coros.com/fit/1.fit')).rejects.toMatchInlineSnapshot(
        `[Error: Error on Coros getFIT request]`,
      );
      expect(getExternalFile).toHaveBeenCalledTimes(1);
    });

    it('returns FIT, downloaded with a size cap', async () => {
      vi.mocked(getExternalFile).mockResolvedValueOnce(new ArrayBuffer(1));

      const api = new CorosApi();
      const result = await api.getFIT('https://oss.coros.com/fit/1.fit');

      expect(result).toMatchInlineSnapshot(`
        ArrayBuffer [
          0,
        ]
      `);
      expect(getExternalFile).toHaveBeenCalledWith('https://oss.coros.com/fit/1.fit', { maxBytes: 20 * 1024 * 1024 });
    });
  });

  describe('getSport', () => {
    it('computes sport based on mode and submode', () => {
      const api = new CorosApi();
      expect(api.getSport(8, 1)).toEqual('Outdoor Run');
      expect(api.getSport(8, 3)).toEqual('Unknown');
      expect(api.getSport(29, 1)).toEqual('Ski Touring');
      expect(api.getSport(30, 1)).toEqual('Multi-Pitch');
      expect(api.getSport(99, 2)).toEqual('Custom Sport Indoor');
    });

    it('does not mix up a subMode above 9 with the next mode', () => {
      const api = new CorosApi();
      expect(api.getSport(32, 10)).toEqual('Unknown');
      expect(api.getSport(33, 3)).toEqual('Bouldering');
    });

    it('logs the unknown mode and subMode', () => {
      const api = new CorosApi();
      api.getSport(100, 12);
      expect(log.warn).toHaveBeenCalledWith({ vendor: 'coros', activityType: '100/12' }, 'Unknown coros activity type');
    });
  });
});
