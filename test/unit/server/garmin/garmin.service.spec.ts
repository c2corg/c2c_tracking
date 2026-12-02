import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import log from '../../../../src/helpers/logger.ts';
import { miniatureService } from '../../../../src/miniature.service.ts';
import { activityRepository } from '../../../../src/repository/activity.repository.ts';
import { userRepository } from '../../../../src/repository/user.repository.ts';
import { garminApi, type GarminAuth } from '../../../../src/server/garmin/garmin.api.ts';
import { GarminService } from '../../../../src/server/garmin/garmin.service.ts';
import { userService } from '../../../../src/user.service.ts';
import { vendorError } from '../../../utils.ts';

const AUTH: GarminAuth = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  expires_in: 86400,
  refresh_token_expires_in: 7776000,
};
const GARMIN = {
  userId: 'garminUser',
  accessToken: 'access-token',
  expiresAt: Math.floor(Date.now() / 1000) + 86400,
  refreshToken: 'refresh-token',
};

describe('Garmin service', () => {
  beforeEach(() => {
    vi.spyOn(log, 'info').mockImplementation(() => {
      /* do nothing */
    });
    vi.spyOn(log, 'warn').mockImplementation(() => {
      /* do nothing */
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('startAuthorization', () => {
    it('generates a PKCE pair and returns the authorization URL', () => {
      vi.spyOn(garminApi, 'generatePkce').mockReturnValueOnce({ codeVerifier: 'verifier', codeChallenge: 'challenge' });
      vi.spyOn(garminApi, 'generateState').mockReturnValueOnce('a-state');
      vi.spyOn(garminApi, 'getAuthorizationUrl').mockReturnValueOnce('https://garmin/consent');

      const service = new GarminService();
      expect(service.startAuthorization()).toEqual({
        url: 'https://garmin/consent',
        state: 'a-state',
        codeVerifier: 'verifier',
      });
      expect(garminApi.getAuthorizationUrl).toHaveBeenCalledWith('a-state', 'challenge');
    });
  });

  describe('requestAccessTokenAndSetupUser', () => {
    it('calls garmin API and setups user', async () => {
      vi.spyOn(garminApi, 'exchangeCode').mockResolvedValueOnce(AUTH);
      vi.spyOn(garminApi, 'getUserId').mockResolvedValueOnce('garminUser');
      vi.spyOn(userService, 'configureGarmin').mockResolvedValueOnce(undefined);
      vi.spyOn(garminApi, 'backfillActivities').mockResolvedValueOnce();

      const service = new GarminService();
      await service.requestAccessTokenAndSetupUser(1, 'code', 'verifier', 'state');

      expect(garminApi.exchangeCode).toHaveBeenCalledTimes(1);
      expect(garminApi.exchangeCode).toHaveBeenCalledWith('code', 'verifier', 'state');
      expect(garminApi.getUserId).toHaveBeenCalledWith('access-token');
      expect(userService.configureGarmin).toHaveBeenCalledTimes(1);
      expect(userService.configureGarmin).toHaveBeenCalledWith(1, AUTH, 'garminUser');
      expect(garminApi.backfillActivities).toHaveBeenCalledTimes(1);
      expect(garminApi.backfillActivities).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 'access-token');
    });

    it('throws if auth cannot be configured', async () => {
      vi.spyOn(garminApi, 'exchangeCode').mockResolvedValueOnce(AUTH);
      vi.spyOn(garminApi, 'getUserId').mockResolvedValueOnce('garminUser');
      vi.spyOn(userService, 'configureGarmin').mockRejectedValueOnce(new Error('test'));

      const service = new GarminService();
      await expect(
        service.requestAccessTokenAndSetupUser(1, 'code', 'verifier', 'state'),
      ).rejects.toThrowErrorMatchingInlineSnapshot(`[Error: test]`);
    });

    it('does not fail if the initial backfill request fails', async () => {
      vi.spyOn(garminApi, 'exchangeCode').mockResolvedValueOnce(AUTH);
      vi.spyOn(garminApi, 'getUserId').mockResolvedValueOnce('garminUser');
      vi.spyOn(userService, 'configureGarmin').mockResolvedValueOnce(undefined);
      vi.spyOn(garminApi, 'backfillActivities').mockRejectedValueOnce(new Error('boom'));

      const service = new GarminService();
      await expect(service.requestAccessTokenAndSetupUser(1, 'code', 'verifier', 'state')).resolves.toBeUndefined();
    });
  });

  describe('migrateLegacyUser', () => {
    it('reads the user id then exchanges the OAuth 1 token, keeping the legacy credentials', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({
        token: 'token-123456',
        tokenSecret: 'secret-123456',
      });
      vi.spyOn(garminApi, 'getLegacyUserId').mockResolvedValueOnce('garminUser');
      vi.spyOn(garminApi, 'exchangeLegacyToken').mockResolvedValueOnce(AUTH);
      vi.spyOn(userService, 'configureGarmin').mockResolvedValueOnce(undefined);

      const service = new GarminService();
      await service.migrateLegacyUser(1);

      expect(garminApi.getLegacyUserId).toHaveBeenCalledWith('token-123456', 'secret-123456');
      expect(garminApi.exchangeLegacyToken).toHaveBeenCalledWith('token-123456', 'secret-123456');
      expect(userService.configureGarmin).toHaveBeenCalledWith(1, AUTH, 'garminUser', true);
    });

    it('skips users already migrated', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'exchangeLegacyToken');

      const service = new GarminService();
      await service.migrateLegacyUser(1);

      expect(garminApi.exchangeLegacyToken).not.toHaveBeenCalled();
    });

    it('throws if the user has no OAuth 1 credentials', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(undefined);

      const service = new GarminService();
      await expect(service.migrateLegacyUser(1)).rejects.toThrowErrorMatchingInlineSnapshot(
        `[Error: User 1 has no Garmin OAuth 1 credentials]`,
      );
    });

    it('does not touch the user if the token exchange fails', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({
        token: 'token-123456',
        tokenSecret: 'secret-123456',
      });
      vi.spyOn(garminApi, 'getLegacyUserId').mockResolvedValueOnce('garminUser');
      vi.spyOn(garminApi, 'exchangeLegacyToken').mockRejectedValueOnce(new Error('exchange failed'));
      vi.spyOn(userService, 'configureGarmin');

      const service = new GarminService();
      await expect(service.migrateLegacyUser(1)).rejects.toThrowErrorMatchingInlineSnapshot(`[Error: exchange failed]`);
      expect(userService.configureGarmin).not.toHaveBeenCalled();
    });
  });

  describe('getAuth', () => {
    it('call garmin API', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({ token: 'token', tokenSecret: 'tokenSecret' });

      const service = new GarminService();
      const result = await service.getAuth(1);

      expect(result).toMatchInlineSnapshot(`
        {
          "token": "token",
          "tokenSecret": "tokenSecret",
        }
      `);
      expect(userService.getGarminInfo).toHaveBeenCalledTimes(1);
      expect(userService.getGarminInfo).toHaveBeenCalledWith(1);
    });
  });

  describe('getAccessToken', () => {
    it('returns the access token if still valid', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'refreshAuth');

      const service = new GarminService();
      expect(await service.getAccessToken(1)).toBe('access-token');
      expect(garminApi.refreshAuth).not.toHaveBeenCalled();
    });

    it('refreshes the access token if expired', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({ ...GARMIN, expiresAt: 1 });
      vi.spyOn(garminApi, 'refreshAuth').mockResolvedValueOnce({ ...AUTH, access_token: 'new-access-token' });
      vi.spyOn(userService, 'updateGarminAuth').mockResolvedValueOnce(undefined);

      const service = new GarminService();
      expect(await service.getAccessToken(1)).toBe('new-access-token');
      expect(garminApi.refreshAuth).toHaveBeenCalledWith('refresh-token');
      expect(userService.updateGarminAuth).toHaveBeenCalledTimes(1);
    });

    it('returns undefined if the refresh fails', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({ ...GARMIN, expiresAt: 1 });
      vi.spyOn(garminApi, 'refreshAuth').mockRejectedValueOnce(new Error('expired'));

      const service = new GarminService();
      expect(await service.getAccessToken(1)).toBeUndefined();
    });

    it('returns undefined for users not migrated to OAuth 2', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({
        token: 'token-123456',
        tokenSecret: 'secret-123456',
      });

      const service = new GarminService();
      expect(await service.getAccessToken(1)).toBeUndefined();
    });
  });

  describe('deauthorize', () => {
    it('throws if no matching user is found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userService, 'getGarminInfo');

      const service = new GarminService();
      await expect(service.deauthorize(1)).rejects.toThrowErrorMatchingInlineSnapshot(`[Error: User 1 not found]`);

      expect(userService.getGarminInfo).not.toHaveBeenCalled();
    });

    it('throws if no matching auth exists for user', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userService, 'getGarminInfo');

      const service = new GarminService();
      await expect(service.deauthorize(1)).rejects.toThrowErrorMatchingInlineSnapshot(`[Error: User 1 not found]`);

      expect(userService.getGarminInfo).not.toHaveBeenCalled();
    });

    it('only cleans up on our side if no valid access token is available', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token-123456', tokenSecret: 'secret-123456' },
      });
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce({
        token: 'token-123456',
        tokenSecret: 'secret-123456',
      });
      vi.spyOn(garminApi, 'deauthorize');
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockResolvedValueOnce([]);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new GarminService();
      await service.deauthorize(1);

      expect(garminApi.deauthorize).not.toHaveBeenCalled();
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(userRepository.update).toHaveBeenCalledWith({ c2cId: 1 });
    });

    it('calls garmin API then updates DB', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1, garmin: GARMIN });
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'deauthorize').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockResolvedValueOnce([]);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));
      vi.spyOn(miniatureService, 'deleteMiniature');

      const service = new GarminService();
      await service.deauthorize(1);

      expect(userService.getGarminInfo).toHaveBeenCalledTimes(1);
      expect(userService.getGarminInfo).toHaveBeenCalledWith(1);
      expect(garminApi.deauthorize).toHaveBeenCalledTimes(1);
      expect(garminApi.deauthorize).toHaveBeenCalledWith('access-token');
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect(userRepository.update).toHaveBeenCalledWith(expect.not.objectContaining({ garmin: expect.anything() }));
    });

    it('warns if no miniature info could be retrieved', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1, garmin: GARMIN });
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'deauthorize').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockRejectedValueOnce(undefined);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));
      vi.spyOn(miniatureService, 'deleteMiniature');

      const service = new GarminService();
      await service.deauthorize(1);

      expect(userService.getGarminInfo).toHaveBeenCalledTimes(1);
      expect(userService.getGarminInfo).toHaveBeenCalledWith(1);
      expect(garminApi.deauthorize).toHaveBeenCalledTimes(1);
      expect(garminApi.deauthorize).toHaveBeenCalledWith('access-token');
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(`Failed retrieving miniatures info for user 1 and vendor garmin`);
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect(userRepository.update).toHaveBeenCalledWith(expect.not.objectContaining({ garmin: expect.anything() }));
    });

    it('warns if miniature could not be deleted', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1, garmin: GARMIN });
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'deauthorize').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockResolvedValueOnce(['miniature.png']);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));
      vi.spyOn(miniatureService, 'deleteMiniature').mockRejectedValueOnce(new Error('test'));

      const service = new GarminService();
      await service.deauthorize(1);

      expect(userService.getGarminInfo).toHaveBeenCalledTimes(1);
      expect(userService.getGarminInfo).toHaveBeenCalledWith(1);
      expect(garminApi.deauthorize).toHaveBeenCalledTimes(1);
      expect(garminApi.deauthorize).toHaveBeenCalledWith('access-token');
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('miniature.png');
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(`Failed deleting miniature miniature.png`);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect(userRepository.update).toHaveBeenCalledWith(expect.not.objectContaining({ garmin: expect.anything() }));
    });

    it('deletes miniatures', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1, garmin: GARMIN });
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'deauthorize').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockResolvedValueOnce(['miniature.png']);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));
      vi.spyOn(miniatureService, 'deleteMiniature').mockImplementationOnce(() => Promise.resolve());

      const service = new GarminService();
      await service.deauthorize(1);

      expect(userService.getGarminInfo).toHaveBeenCalledTimes(1);
      expect(userService.getGarminInfo).toHaveBeenCalledWith(1);
      expect(garminApi.deauthorize).toHaveBeenCalledTimes(1);
      expect(garminApi.deauthorize).toHaveBeenCalledWith('access-token');
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('miniature.png');
      expect(log.warn).not.toHaveBeenCalled();
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect(userRepository.update).toHaveBeenCalledWith(expect.not.objectContaining({ garmin: expect.anything() }));
    });
  });

  describe('requestBackfill', () => {
    it('requests a backfill for the given day window', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(GARMIN);
      vi.spyOn(garminApi, 'backfillActivities').mockResolvedValueOnce();

      const service = new GarminService();
      await service.requestBackfill(1, 30);

      expect(garminApi.backfillActivities).toHaveBeenCalledTimes(1);
      expect(garminApi.backfillActivities).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 'access-token');
    });

    it('throws if no matching auth exists for user', async () => {
      vi.spyOn(userService, 'getGarminInfo').mockResolvedValueOnce(undefined);

      const service = new GarminService();
      await expect(service.requestBackfill(1, 30)).rejects.toThrowErrorMatchingInlineSnapshot(
        `[Error: Unable to retrieve Garmin auth for user 1]`,
      );
    });
  });

  describe('handleActivityWebhook', () => {
    it('adds activities for each user', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId')
        .mockResolvedValueOnce({ c2cId: 1 })
        .mockResolvedValueOnce({ c2cId: 2 });
      vi.spyOn(userService, 'addActivities').mockImplementation(() => Promise.resolve());

      const service = new GarminService();
      await service.handleActivityWebhook([
        {
          userId: '1',
          userAccessToken: 'user1Token',
          activityId: 1,
          summary: {
            activityType: 'RUNNING',
            deviceName: 'Garmin fenix 8',
            startTimeInSeconds: 1,
            startTimeOffsetInSeconds: 0,
          },
          samples: [
            { latitudeInDegree: 1.0, longitudeInDegree: 1.0, startTimeInSeconds: 1 },
            { latitudeInDegree: 2.0, longitudeInDegree: 2.0, startTimeInSeconds: 2 },
          ],
        },
        {
          userId: '2',
          userAccessToken: 'user2Token',
          activityId: 2,
          summary: {
            activityType: 'BACKCOUNTRY SKIING/SNOWBOARDING',
            startTimeInSeconds: 1,
            startTimeOffsetInSeconds: 0,
          },
          samples: [
            { latitudeInDegree: 1.0, longitudeInDegree: 1.0, startTimeInSeconds: 1 },
            { latitudeInDegree: 2.0, longitudeInDegree: 2.0, startTimeInSeconds: 2 },
          ],
        },
      ]);

      expect(userRepository.findByGarminUserId).toHaveBeenCalledTimes(2);
      expect(userRepository.findByGarminUserId).toHaveBeenNthCalledWith(1, '1');
      expect(userRepository.findByGarminUserId).toHaveBeenNthCalledWith(2, '2');
      expect(userService.addActivities).toHaveBeenCalledTimes(2);
      expect(userService.addActivities).toHaveBeenNthCalledWith(1, 1, {
        date: '1970-01-01T00:00:01Z',
        deviceName: 'Garmin fenix 8',
        geojson: {
          // no elevation: 0, and the times are kept
          coordinates: [
            [1, 1, 0, 1],
            [2, 2, 0, 2],
          ],
          type: 'LineString',
        },
        type: 'RUNNING',
        vendor: 'garmin',
        vendorId: '1',
      });
      expect(userService.addActivities).toHaveBeenNthCalledWith(2, 2, {
        date: '1970-01-01T00:00:01Z',
        geojson: {
          coordinates: [
            [1, 1, 0, 1],
            [2, 2, 0, 2],
          ],
          type: 'LineString',
        },
        type: 'BACKCOUNTRY SKIING/SNOWBOARDING',
        vendor: 'garmin',
        vendorId: '2',
      });
    });

    it('filters out activities without samples', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userService, 'addActivities');

      const service = new GarminService();
      await service.handleActivityWebhook([
        {
          userId: '1',
          userAccessToken: 'user1Token',
          activityId: 1,
          summary: { activityType: 'RUNNING', startTimeInSeconds: 1, startTimeOffsetInSeconds: 0 },
        },
      ]);

      expect(userRepository.findByGarminUserId).toHaveBeenCalledTimes(1);
      expect(userRepository.findByGarminUserId).toHaveBeenCalledWith('1');
      expect(userService.addActivities).not.toHaveBeenCalled();
    });

    it('falls back to the OAuth 1 token for users not migrated yet', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'findByGarminToken').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userService, 'addActivities').mockImplementation(() => Promise.resolve());

      const service = new GarminService();
      await service.handleActivityWebhook([
        {
          userId: '1',
          userAccessToken: 'user1Token',
          activityId: 1,
          summary: { activityType: 'RUNNING', startTimeInSeconds: 1, startTimeOffsetInSeconds: 0 },
          samples: [
            { latitudeInDegree: 1.0, longitudeInDegree: 1.0, startTimeInSeconds: 1 },
            { latitudeInDegree: 2.0, longitudeInDegree: 2.0, startTimeInSeconds: 2 },
          ],
        },
      ]);

      expect(userRepository.findByGarminToken).toHaveBeenCalledWith('user1Token');
      expect(userService.addActivities).toHaveBeenCalledTimes(1);
    });

    it('does not look up by token when the notification has none', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'findByGarminToken');
      vi.spyOn(userService, 'addActivities');

      const service = new GarminService();
      await service.handleActivityWebhook([
        {
          userId: '1',
          activityId: 1,
          summary: { activityType: 'RUNNING', startTimeInSeconds: 1, startTimeOffsetInSeconds: 0 },
        },
      ]);

      expect(userRepository.findByGarminToken).not.toHaveBeenCalled();
      expect(userService.addActivities).not.toHaveBeenCalled();
    });

    it('logs and returns if user for activity cannot be found', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'findByGarminToken').mockResolvedValueOnce(undefined);
      vi.spyOn(userService, 'addActivities');

      const service = new GarminService();
      await service.handleActivityWebhook([
        {
          userId: '1',
          userAccessToken: 'user1TokenNotMatchingInDb',
          activityId: 1,
          summary: { activityType: 'RUNNING', startTimeInSeconds: 1, startTimeOffsetInSeconds: 0 },
        },
      ]);

      expect(userService.addActivities).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(
        `Garmin activity webhook event for Garmin user 1 couldn't be processed: unable to find matching user in DB`,
      );
    });

    it(`logs if some activities couldn't be stored in db`, async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userService, 'addActivities').mockRejectedValueOnce(undefined);

      const service = new GarminService();
      await service.handleActivityWebhook([
        {
          userId: '1',
          userAccessToken: 'user1TokenNotMatchingInDb',
          activityId: 1,
          summary: { activityType: 'RUNNING', startTimeInSeconds: 1, startTimeOffsetInSeconds: 0 },
          samples: [
            { latitudeInDegree: 1.0, longitudeInDegree: 1.0, startTimeInSeconds: 1 },
            { latitudeInDegree: 2.0, longitudeInDegree: 2.0, startTimeInSeconds: 2 },
          ],
        },
      ]);

      expect(userService.addActivities).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(
        `Garmin activity creation webhook event for user 1 couldn't be processed: unable to insert activity data`,
      );
    });
  });

  describe('handleDeauthorizeWebhook', () => {
    const oauth2 = {
      userId: 'user1',
      accessToken: 'access_token',
      expiresAt: 999999999999,
      refreshToken: 'refresh_token',
    };

    it('cleans DB once Garmin refuses the credentials', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId')
        .mockResolvedValueOnce({ c2cId: 1, garmin: oauth2 })
        .mockResolvedValueOnce({ c2cId: 2, garmin: { ...oauth2, userId: 'user2', expiresAt: 1 } });
      vi.spyOn(garminApi, 'getUserId').mockRejectedValueOnce(vendorError(401));
      vi.spyOn(garminApi, 'refreshAuth').mockRejectedValueOnce(vendorError(400));
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor')
        .mockResolvedValueOnce(['miniature1.png'])
        .mockResolvedValueOnce([]);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementation(() => Promise.resolve());
      vi.spyOn(miniatureService, 'deleteMiniature').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new GarminService();
      await service.handleDeauthorizeWebhook([
        { userId: 'user1', userAccessToken: 'user1AccessToken' },
        { userId: 'user2', userAccessToken: 'user2AccessToken' },
      ]);

      expect(userRepository.findByGarminUserId).toHaveBeenCalledTimes(2);
      expect(userRepository.findByGarminUserId).toHaveBeenNthCalledWith(1, 'user1');
      expect(userRepository.findByGarminUserId).toHaveBeenNthCalledWith(2, 'user2');
      expect(garminApi.getUserId).toHaveBeenCalledWith('access_token');
      expect(garminApi.refreshAuth).toHaveBeenCalledWith('refresh_token');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledTimes(2);
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenNthCalledWith(1, 1, 'garmin');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenNthCalledWith(2, 2, 'garmin');
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('miniature1.png');
      expect(userRepository.update).toHaveBeenCalledTimes(2);
      expect(userRepository.update).toHaveBeenNthCalledWith(1, { c2cId: 1 });
      expect(userRepository.update).toHaveBeenNthCalledWith(2, { c2cId: 2 });
    });

    it('cleans DB of a legacy OAuth 1 user once Garmin refuses the credentials', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'findByGarminToken').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'user1AccessToken', tokenSecret: 'user1TokenSecret' },
      });
      vi.spyOn(garminApi, 'getLegacyUserId').mockRejectedValueOnce(vendorError(401));
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockResolvedValueOnce([]);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockImplementation(() => Promise.resolve());
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new GarminService();
      await service.handleDeauthorizeWebhook([{ userId: 'user1', userAccessToken: 'user1AccessToken' }]);

      expect(garminApi.getLegacyUserId).toHaveBeenCalledWith('user1AccessToken', 'user1TokenSecret');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(userRepository.update).toHaveBeenCalledWith({ c2cId: 1 });
    });

    it('ignores the event while Garmin accepts the credentials', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce({ c2cId: 1, garmin: oauth2 });
      vi.spyOn(garminApi, 'getUserId').mockResolvedValueOnce('user1');
      vi.spyOn(activityRepository, 'deleteByUserAndVendor');
      vi.spyOn(userRepository, 'update');

      const service = new GarminService();
      await service.handleDeauthorizeWebhook([{ userId: 'user1' }]);

      expect(activityRepository.deleteByUserAndVendor).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        `Garmin deauthorize webhook event for user 1 ignored: Garmin does not confirm the user deregistered`,
      );
    });

    it('ignores the event when Garmin does not answer', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce({ c2cId: 1, garmin: oauth2 });
      vi.spyOn(garminApi, 'getUserId').mockRejectedValueOnce(vendorError(503));
      vi.spyOn(activityRepository, 'deleteByUserAndVendor');
      vi.spyOn(userRepository, 'update');

      const service = new GarminService();
      await service.handleDeauthorizeWebhook([{ userId: 'user1' }]);

      expect(activityRepository.deleteByUserAndVendor).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('logs if matching user is not found', async () => {
      vi.spyOn(userRepository, 'findByGarminUserId').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'findByGarminToken').mockResolvedValueOnce(undefined);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor');
      vi.spyOn(userRepository, 'update');

      const service = new GarminService();
      await service.handleDeauthorizeWebhook([{ userId: 'user1', userAccessToken: 'user1AccessToken' }]);

      expect(userRepository.findByGarminUserId).toHaveBeenCalledTimes(1);
      expect(userRepository.findByGarminUserId).toHaveBeenCalledWith('user1');
      expect(activityRepository.deleteByUserAndVendor).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
    });
  });
});
