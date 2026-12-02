import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AlreadyLinkedError, NotFoundError } from '../../src/errors.ts';
import log from '../../src/helpers/logger.ts';
import { miniatureService } from '../../src/miniature.service.ts';
import { activityRepository } from '../../src/repository/activity.repository.ts';
import type { Activity } from '../../src/repository/activity.ts';
import { userRepository } from '../../src/repository/user.repository.ts';
import type { CorosAuth } from '../../src/server/coros/coros.api.ts';
import type { DecathlonAuth } from '../../src/server/decathlon/decathlon.api.ts';
import type { GarminAuth } from '../../src/server/garmin/garmin.api.ts';
import type { PolarAuth } from '../../src/server/polar/polar.api.ts';
import type { StravaAuth } from '../../src/server/strava/strava.api.ts';
import type { SuuntoAuth } from '../../src/server/suunto/suunto.api.ts';
import { UserService } from '../../src/user.service.ts';

describe('User service', () => {
  beforeEach(() => {
    vi.spyOn(log, 'info').mockImplementation(() => {
      /* do nothing */
    });
    vi.spyOn(log, 'warn').mockImplementation(() => {
      /* do nothing */
    });
    const timers = vi.useFakeTimers();
    timers.setSystemTime(new Date('1970-01-01'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('getUserInfo', () => {
    it('should return user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        strava: { id: '1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 3 },
        suunto: { username: 'username' },
      });

      const service = new UserService();
      const info = await service.getUserInfo(1);

      expect(info).toMatchInlineSnapshot(`
        {
          "coros": "not-configured",
          "decathlon": "not-configured",
          "garmin": "not-configured",
          "polar": "not-configured",
          "strava": "configured",
          "suunto": "token-lost",
        }
      `);
      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
    });

    it('returns not configured state', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);

      const service = new UserService();
      const info = await service.getUserInfo(1);

      expect(info).toMatchInlineSnapshot(`
        {
          "coros": "not-configured",
          "decathlon": "not-configured",
          "garmin": "not-configured",
          "polar": "not-configured",
          "strava": "not-configured",
          "suunto": "not-configured",
        }
      `);
      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
    });

    it('should return token lost state', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        decathlon: { id: '1', webhookId: 'webhookId' },
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
        strava: { id: '1' },
        suunto: { username: 'username' },
        polar: { id: 1n, token: 'token' },
      });

      const service = new UserService();
      const info = await service.getUserInfo(1);

      expect(info).toMatchInlineSnapshot(`
        {
          "coros": "not-configured",
          "decathlon": "token-lost",
          "garmin": "configured",
          "polar": "configured",
          "strava": "token-lost",
          "suunto": "token-lost",
        }
      `);
      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
    });

    it('should return configured state', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        coros: {
          id: 'id',
          accessToken: 'access_token',
          expiresAt: 1,
          refreshToken: 'refrsh_token',
        },
        decathlon: {
          id: '1',
          webhookId: 'webhokid',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
        },
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
        strava: { id: '1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 3 },
        suunto: { username: 'username', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 3 },
        polar: { id: 1n, token: 'token' },
      });

      const service = new UserService();
      const info = await service.getUserInfo(1);

      expect(info).toMatchInlineSnapshot(`
        {
          "coros": "configured",
          "decathlon": "configured",
          "garmin": "configured",
          "polar": "configured",
          "strava": "configured",
          "suunto": "configured",
        }
      `);
      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
    });
  });

  describe('configureStrava', () => {
    it('creates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'insert').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: StravaAuth = {
        access_token: 'access_token',
        refresh_token: 'refresh_token',
        expires_at: 3,
        expires_in: 5,
        athlete: { id: '1' },
      };
      await service.configureStrava(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.insert).toHaveBeenCalledTimes(1);
      expect(userRepository.insert).toHaveBeenCalledWith({
        c2cId: 1,
        strava: {
          id: '1',
          accessToken: 'access_token',
          expiresAt: 3,
          refreshToken: 'refresh_token',
        },
      });
    });

    it('updates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: StravaAuth = {
        access_token: 'access_token',
        refresh_token: 'refresh_token',
        expires_at: 3,
        expires_in: 5,
        athlete: { id: '1' },
      };
      await service.configureStrava(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        strava: {
          id: '1',
          accessToken: 'access_token',
          expiresAt: 3,
          refreshToken: 'refresh_token',
        },
        garmin: {
          token: 'token',
          tokenSecret: 'tokenSecret',
        },
      });
    });
  });

  describe('updateStravaAuth', () => {
    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await expect(
        service.updateStravaAuth(1, {
          access_token: 'new_access_token',
          refresh_token: 'new_refresh_token',
          expires_at: 10,
          expires_in: 30,
        }),
      ).rejects.toMatchInlineSnapshot('[Error: User 1 not found]');
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('throws if user is not yet configured for strava', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await expect(
        service.updateStravaAuth(1, {
          access_token: 'new_access_token',
          refresh_token: 'new_refresh_token',
          expires_at: 10,
          expires_in: 30,
        }),
      ).rejects.toMatchInlineSnapshot('[Error: User 1 not configured for Strava]');

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('updates strava info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        strava: {
          id: '1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
        },
      });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await service.updateStravaAuth(1, {
        access_token: 'new_access_token',
        refresh_token: 'new_refresh_token',
        expires_at: 10,
        expires_in: 30,
      });
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        strava: {
          id: '1',
          accessToken: 'new_access_token',
          refreshToken: 'new_refresh_token',
          expiresAt: 10,
        },
      });
    });
  });

  describe('clearStravaTokens', () => {
    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await expect(service.clearStravaTokens(1)).rejects.toBeInstanceOf(NotFoundError);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('does nothing if no auth info is found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await service.clearStravaTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('clears tokens', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        strava: { id: '1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 1 },
      });
      vi.spyOn(userRepository, 'update').mockResolvedValueOnce({
        c2cId: 1,
        strava: { id: '1' },
      });

      const service = new UserService();
      await service.clearStravaTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        strava: { id: '1' },
      });
    });
  });

  describe('getStravaInfo', () => {
    it('retrieves user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        strava: { id: '1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 1 },
      });

      const service = new UserService();
      expect(await service.getStravaInfo(1)).toMatchInlineSnapshot(`
        {
          "accessToken": "access_token",
          "expiresAt": 1,
          "id": "1",
          "refreshToken": "refresh_token",
        }
      `);
    });

    it('returns undefined if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);

      const service = new UserService();
      expect(await service.getStravaInfo(1)).toMatchInlineSnapshot(`undefined`);
    });

    it('returns undefined if info does not exist for user', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });

      const service = new UserService();
      expect(await service.getStravaInfo(1)).toMatchInlineSnapshot(`undefined`);
    });
  });

  describe('configureSuunto', () => {
    beforeEach(() => {
      const timers = vi.useFakeTimers();
      timers.setSystemTime(new Date('1970-01-01'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('creates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'insert').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: SuuntoAuth = {
        access_token: 'access_token',
        token_type: 'bearer',
        refresh_token: 'refresh_token',
        expires_in: 5,
        user: 'user1',
      };
      await service.configureSuunto(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.insert).toHaveBeenCalledTimes(1);
      expect(userRepository.insert).toHaveBeenCalledWith({
        c2cId: 1,
        suunto: {
          username: 'user1',
          accessToken: 'access_token',
          expiresAt: 5,
          refreshToken: 'refresh_token',
        },
      });
    });

    it('updates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: SuuntoAuth = {
        access_token: 'access_token',
        token_type: 'bearer',
        refresh_token: 'refresh_token',
        expires_in: 5,
        user: 'user1',
      };
      await service.configureSuunto(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        suunto: {
          username: 'user1',
          accessToken: 'access_token',
          expiresAt: 5,
          refreshToken: 'refresh_token',
        },
        garmin: {
          token: 'token',
          tokenSecret: 'tokenSecret',
        },
      });
    });
  });

  describe('updateSuuntoAuth', () => {
    beforeEach(() => {
      const timers = vi.useFakeTimers();
      timers.setSystemTime(new Date('1970-01-01'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await expect(
        service.updateSuuntoAuth(1, {
          access_token: 'new_access_token',
          token_type: 'bearer',
          refresh_token: 'new_refresh_token',
          expires_in: 30,
        }),
      ).rejects.toMatchInlineSnapshot('[Error: User 1 not found]');

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('throws if user is not yet configured for suunto', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await expect(
        service.updateSuuntoAuth(1, {
          access_token: 'new_access_token',
          token_type: 'bearer',
          refresh_token: 'new_refresh_token',
          expires_in: 30,
        }),
      ).rejects.toMatchInlineSnapshot('[Error: User 1 not configured for Suunto]');

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('updates suunto info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        suunto: {
          username: 'user1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
        },
      });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await service.updateSuuntoAuth(1, {
        access_token: 'new_access_token',
        token_type: 'bearer',
        refresh_token: 'new_refresh_token',
        expires_in: 30,
      });
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        suunto: {
          username: 'user1',
          accessToken: 'new_access_token',
          refreshToken: 'new_refresh_token',
          expiresAt: 30,
        },
      });
    });
  });

  describe('clearSuuntoTokens', () => {
    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await expect(service.clearSuuntoTokens(1)).rejects.toBeInstanceOf(NotFoundError);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('does nothing if no auth info is found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await service.clearSuuntoTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('clears tokens', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        suunto: { username: '1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 1 },
      });
      vi.spyOn(userRepository, 'update').mockResolvedValueOnce({
        c2cId: 1,
        suunto: { username: '1' },
      });

      const service = new UserService();
      await service.clearSuuntoTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        suunto: { username: '1' },
      });
    });
  });

  describe('getSuuntoInfo', () => {
    it('retrieves user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        suunto: { username: 'user1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 1 },
      });

      const service = new UserService();
      expect(await service.getSuuntoInfo(1)).toMatchInlineSnapshot(`
        {
          "accessToken": "access_token",
          "expiresAt": 1,
          "refreshToken": "refresh_token",
          "username": "user1",
        }
      `);
    });

    it('returns undefined if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);

      const service = new UserService();
      expect(await service.getSuuntoInfo(1)).toMatchInlineSnapshot(`undefined`);
    });

    it('returns undefined if info does not exist for user', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });

      const service = new UserService();
      expect(await service.getSuuntoInfo(1)).toMatchInlineSnapshot(`undefined`);
    });
  });

  describe('configureGarmin', () => {
    it('creates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'insert').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: GarminAuth = {
        access_token: 'access_token',
        refresh_token: 'refresh_token',
        expires_in: 86400,
        refresh_token_expires_in: 7776000,
      };
      await service.configureGarmin(1, auth, 'garminUser');

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.insert).toHaveBeenCalledTimes(1);
      expect(userRepository.insert).toHaveBeenCalledWith({
        c2cId: 1,
        garmin: {
          userId: 'garminUser',
          accessToken: 'access_token',
          expiresAt: expect.any(Number) as number,
          refreshToken: 'refresh_token',
          refreshExpiresAt: expect.any(Number) as number,
        },
      });
    });

    it('drops the legacy OAuth 1 credentials when the user links again', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'old_token_123', tokenSecret: 'old_secret_123' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      await service.configureGarmin(
        1,
        { access_token: 'access_token', refresh_token: 'refresh_token', expires_in: 86400 },
        'garminUser',
      );

      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        garmin: {
          userId: 'garminUser',
          accessToken: 'access_token',
          expiresAt: expect.any(Number) as number,
          refreshToken: 'refresh_token',
        },
      });
    });

    it('keeps the legacy OAuth 1 credentials when migrating a user', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'old_token_123', tokenSecret: 'old_secret_123' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      await service.configureGarmin(
        1,
        { access_token: 'access_token', refresh_token: 'refresh_token', expires_in: 86400 },
        'garminUser',
        true,
      );

      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        garmin: {
          userId: 'garminUser',
          accessToken: 'access_token',
          expiresAt: expect.any(Number) as number,
          refreshToken: 'refresh_token',
          token: 'old_token_123',
          tokenSecret: 'old_secret_123',
        },
      });
    });

    it('updates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        suunto: {
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 5,
          username: 'user1',
        },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: GarminAuth = {
        access_token: 'new_access_token',
        refresh_token: 'new_refresh_token',
        expires_in: 86400,
      };
      await service.configureGarmin(1, auth, 'garminUser');

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        suunto: {
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 5,
          username: 'user1',
        },
        garmin: {
          userId: 'garminUser',
          accessToken: 'new_access_token',
          expiresAt: expect.any(Number) as number,
          refreshToken: 'new_refresh_token',
        },
      });
    });
  });

  describe('updateGarminAuth', () => {
    const auth: GarminAuth = {
      access_token: 'new_access_token',
      refresh_token: 'new_refresh_token',
      expires_in: 86400,
    };

    it('throws if user does not exist', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);

      const service = new UserService();
      await expect(service.updateGarminAuth(1, auth)).rejects.toThrowErrorMatchingInlineSnapshot(
        `[Error: User 1 not found]`,
      );
    });

    it('throws if user is not linked through OAuth 2', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'old_token_123', tokenSecret: 'old_secret_123' },
      });

      const service = new UserService();
      await expect(service.updateGarminAuth(1, auth)).rejects.toThrowErrorMatchingInlineSnapshot(
        `[Error: User 1 not configured for Garmin OAuth 2]`,
      );
    });

    it('updates tokens and keeps the Garmin user id', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { userId: 'garminUser', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 5 },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      await service.updateGarminAuth(1, auth);

      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        garmin: {
          userId: 'garminUser',
          accessToken: 'new_access_token',
          expiresAt: expect.any(Number) as number,
          refreshToken: 'new_refresh_token',
        },
      });
    });
  });

  describe('getGarminInfo', () => {
    it('retrieves user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
      });

      const service = new UserService();
      expect(await service.getGarminInfo(1)).toMatchInlineSnapshot(`
        {
          "token": "token",
          "tokenSecret": "tokenSecret",
        }
      `);
    });

    it('returns undefined if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);

      const service = new UserService();
      expect(await service.getGarminInfo(1)).toMatchInlineSnapshot(`undefined`);
    });

    it('returns undefined if info does not exist for user', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });

      const service = new UserService();
      expect(await service.getGarminInfo(1)).toMatchInlineSnapshot(`undefined`);
    });
  });

  describe('configureDecathlon', () => {
    beforeEach(() => {
      const timers = vi.useFakeTimers();
      timers.setSystemTime(new Date('1970-01-01'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('creates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'insert').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: DecathlonAuth = {
        access_token: 'access_token',
        token_type: 'bearer',
        refresh_token: 'refresh_token',
        expires_in: 5,
      };
      await service.configureDecathlon(1, auth, '1', 'webhookId');

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.insert).toHaveBeenCalledTimes(1);
      expect(userRepository.insert).toHaveBeenCalledWith({
        c2cId: 1,
        decathlon: {
          id: '1',
          accessToken: 'access_token',
          expiresAt: 5,
          refreshToken: 'refresh_token',
          webhookId: 'webhookId',
        },
      });
    });

    it('updates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: DecathlonAuth = {
        access_token: 'access_token',
        token_type: 'bearer',
        refresh_token: 'refresh_token',
        expires_in: 5,
      };
      await service.configureDecathlon(1, auth, '1', 'webhookId');

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        decathlon: {
          id: '1',
          accessToken: 'access_token',
          expiresAt: 5,
          refreshToken: 'refresh_token',
          webhookId: 'webhookId',
        },
        garmin: {
          token: 'token',
          tokenSecret: 'tokenSecret',
        },
      });
    });
  });

  describe('updateDecathlonAuth', () => {
    beforeEach(() => {
      const timers = vi.useFakeTimers();
      timers.setSystemTime(new Date('1970-01-01'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await expect(
        service.updateDecathlonAuth(1, {
          access_token: 'new_access_token',
          refresh_token: 'new_refresh_token',
          token_type: 'bearer',
          expires_in: 30,
        }),
      ).rejects.toMatchInlineSnapshot('[Error: User 1 not found]');

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('throws if user is not yet configured for decathlon', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await expect(
        service.updateDecathlonAuth(1, {
          access_token: 'new_access_token',
          refresh_token: 'new_refresh_token',
          token_type: 'bearer',
          expires_in: 30,
        }),
      ).rejects.toMatchInlineSnapshot('[Error: User 1 not configured for Decathlon]');

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('updates decathlon info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        decathlon: {
          id: '1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
          webhookId: 'webhookId',
        },
      });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await service.updateDecathlonAuth(1, {
        access_token: 'new_access_token',
        refresh_token: 'new_refresh_token',
        token_type: 'bearer',
        expires_in: 30,
      });
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        decathlon: {
          id: '1',
          accessToken: 'new_access_token',
          refreshToken: 'new_refresh_token',
          expiresAt: 30,
          webhookId: 'webhookId',
        },
      });
    });
  });

  describe('clearDecathlonTokens', () => {
    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await expect(service.clearDecathlonTokens(1)).rejects.toBeInstanceOf(NotFoundError);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('does nothing if no auth info is found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await service.clearDecathlonTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('clears tokens', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        decathlon: {
          id: '1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
          webhookId: 'webhookId',
        },
      });
      vi.spyOn(userRepository, 'update').mockResolvedValueOnce({
        c2cId: 1,
        decathlon: { id: '1', webhookId: 'webhookId' },
      });

      const service = new UserService();
      await service.clearDecathlonTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        decathlon: { id: '1', webhookId: 'webhookId' },
      });
    });
  });

  describe('getDecathlonInfo', () => {
    it('retrieves user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        decathlon: {
          id: '1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
          webhookId: 'webhookId',
        },
      });

      const service = new UserService();
      expect(await service.getDecathlonInfo(1)).toMatchInlineSnapshot(`
        {
          "accessToken": "access_token",
          "expiresAt": 1,
          "id": "1",
          "refreshToken": "refresh_token",
          "webhookId": "webhookId",
        }
      `);
    });

    it('returns undefined if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);

      const service = new UserService();
      expect(await service.getDecathlonInfo(1)).toMatchInlineSnapshot(`undefined`);
    });

    it('returns undefined if info does not exist for user', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });

      const service = new UserService();
      expect(await service.getDecathlonInfo(1)).toMatchInlineSnapshot(`undefined`);
    });
  });

  describe('configurePolar', () => {
    it('creates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'insert').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: PolarAuth = {
        x_user_id: 1n,
        access_token: 'access_token',
        token_type: 'bearer',
      };
      await service.configurePolar(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.insert).toHaveBeenCalledTimes(1);
      expect(userRepository.insert).toHaveBeenCalledWith({
        c2cId: 1,
        polar: {
          id: 1n,
          token: 'access_token',
        },
      });
    });

    it('updates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: PolarAuth = {
        x_user_id: 1n,
        access_token: 'access_token',
        token_type: 'bearer',
      };
      await service.configurePolar(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        polar: {
          id: 1n,
          token: 'access_token',
        },
        garmin: {
          token: 'token',
          tokenSecret: 'tokenSecret',
        },
      });
    });
  });

  describe('configureCoros', () => {
    beforeEach(() => {
      const timers = vi.useFakeTimers();
      timers.setSystemTime(new Date('1970-01-01'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('creates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'insert').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: CorosAuth = {
        access_token: 'access_token',
        refresh_token: 'refresh_token',
        openId: '1',
      };
      await service.configureCoros(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.insert).toHaveBeenCalledTimes(1);
      expect(userRepository.insert).toHaveBeenCalledWith({
        c2cId: 1,
        coros: {
          id: '1',
          accessToken: 'access_token',
          expiresAt: 2505600,
          refreshToken: 'refresh_token',
        },
      });
    });

    it('updates user info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        garmin: { token: 'token', tokenSecret: 'tokenSecret' },
      });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      const service = new UserService();
      const auth: CorosAuth = {
        access_token: 'access_token',
        refresh_token: 'refresh_token',
        openId: '1',
      };
      await service.configureCoros(1, auth);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        coros: {
          id: '1',
          accessToken: 'access_token',
          expiresAt: 2505600,
          refreshToken: 'refresh_token',
        },
        garmin: {
          token: 'token',
          tokenSecret: 'tokenSecret',
        },
      });
    });
  });

  describe('resetCorosAuthExpiration', () => {
    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await expect(service.resetCorosAuthExpiration(1)).rejects.toMatchInlineSnapshot('[Error: User 1 not found]');

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('throws if user is not yet configured for suunto', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await expect(service.resetCorosAuthExpiration(1)).rejects.toMatchInlineSnapshot(
        '[Error: User 1 not configured for Coros]',
      );

      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('updates coros info', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        coros: {
          id: '1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 1,
        },
      });
      vi.spyOn(userRepository, 'update').mockImplementation((user) => Promise.resolve(user));

      const service = new UserService();
      await service.resetCorosAuthExpiration(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        coros: {
          id: '1',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          expiresAt: 2505600,
        },
      });
    });
  });

  describe('clearCorosTokens', () => {
    it('throws if user is not found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(undefined);
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await expect(service.clearCorosTokens(1)).rejects.toBeInstanceOf(NotFoundError);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('does nothing if no auth info is found', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update');

      const service = new UserService();
      await service.clearCorosTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('clears tokens', async () => {
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({
        c2cId: 1,
        coros: { id: '1', accessToken: 'access_token', refreshToken: 'refresh_token', expiresAt: 1 },
      });
      vi.spyOn(userRepository, 'update').mockResolvedValueOnce({
        c2cId: 1,
        coros: { id: '1' },
      });

      const service = new UserService();
      await service.clearCorosTokens(1);

      expect(userRepository.findById).toHaveBeenCalledTimes(1);
      expect(userRepository.findById).toHaveBeenCalledWith(1);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update).toHaveBeenCalledWith({
        c2cId: 1,
        coros: { id: '1' },
      });
    });
  });

  describe('linking an account already linked to another user', () => {
    const strava: StravaAuth = {
      access_token: 'access_token',
      refresh_token: 'refresh_token',
      expires_at: 3,
      expires_in: 5,
      athlete: { id: '1' },
    };
    const suunto: SuuntoAuth = {
      access_token: 'access_token',
      token_type: 'bearer',
      refresh_token: 'refresh_token',
      expires_in: 5,
      user: 'user1',
    };
    const garmin: GarminAuth = { access_token: 'access_token', refresh_token: 'refresh_token', expires_in: 86400 };
    const decathlon: DecathlonAuth = {
      access_token: 'access_token',
      token_type: 'bearer',
      refresh_token: 'refresh_token',
      expires_in: 5,
    };
    const polar: PolarAuth = { x_user_id: 1n, access_token: 'access_token', token_type: 'bearer' };
    const coros: CorosAuth = { access_token: 'access_token', refresh_token: 'refresh_token', openId: '1' };

    const cases = [
      {
        vendor: 'strava',
        finder: 'findByStravaId',
        configure: (service: UserService): Promise<void> => service.configureStrava(1, strava),
      },
      {
        vendor: 'suunto',
        finder: 'findBySuuntoUsername',
        configure: (service: UserService): Promise<void> => service.configureSuunto(1, suunto),
      },
      {
        vendor: 'garmin',
        finder: 'findByGarminUserId',
        configure: (service: UserService): Promise<void> => service.configureGarmin(1, garmin, 'garminUser'),
      },
      {
        vendor: 'decathlon',
        finder: 'findByDecathlonId',
        configure: (service: UserService): Promise<void> => service.configureDecathlon(1, decathlon, '1', 'webhookId'),
      },
      {
        vendor: 'polar',
        finder: 'findByPolarId',
        configure: (service: UserService): Promise<void> => service.configurePolar(1, polar),
      },
      {
        vendor: 'coros',
        finder: 'findByCorosId',
        configure: (service: UserService): Promise<void> => service.configureCoros(1, coros),
      },
    ] as const;

    it.each(cases)('refuses a $vendor account linked to another user', async ({ finder, configure }) => {
      vi.spyOn(userRepository, finder).mockResolvedValueOnce({ c2cId: 2 });
      vi.spyOn(userRepository, 'insert');
      vi.spyOn(userRepository, 'update');

      await expect(configure(new UserService())).rejects.toBeInstanceOf(AlreadyLinkedError);
      expect(userRepository.insert).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it.each(cases)('relinks a $vendor account to the same user', async ({ finder, configure }) => {
      vi.spyOn(userRepository, finder).mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ c2cId: 1 });
      vi.spyOn(userRepository, 'update').mockImplementationOnce((user) => Promise.resolve(user));

      await configure(new UserService());
      expect(userRepository.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('addActivities', () => {
    it('ignores the activities never a c2c outing', async () => {
      vi.spyOn(activityRepository, 'findByUser');
      vi.spyOn(activityRepository, 'upsert');

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1000',
        date: '2022-06-06T00:00:01Z',
        type: 'Sail',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.findByUser).not.toHaveBeenCalled();
      expect(activityRepository.upsert).not.toHaveBeenCalled();
    });

    it('sorts activities and keep only the most recent ones', async () => {
      const activities: Activity[] = [...Array(30).keys()]
        .map((k) => k + 1)
        .map((k) => ({
          id: k,
          userId: 1,
          vendor: 'strava',
          vendorId: k.toString(),
          date: '2022-01-' + k.toString().padStart(2, '0') + 'T00:00:01Z',
          type: 'RUN',
          geojson: {
            type: 'LineString',
            coordinates: [
              [1.0, 1.0],
              [2.0, 2.0],
            ],
          },
          miniature: `${k}.png`,
        }));
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce(activities);
      vi.spyOn(activityRepository, 'upsert').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1000',
        date: '2022-06-06T00:00:01Z',
        type: 'RUN',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.upsert).toHaveBeenCalledTimes(1);
      expect(activityRepository.upsert).toHaveBeenCalledWith(
        [],
        expect.arrayContaining([expect.objectContaining({ vendorId: '1000' })]),
        expect.arrayContaining([expect.objectContaining({ vendorId: '1' })]),
      );
    });

    it('computes miniature for new activities, deletes for deleted ones', async () => {
      const activities: Activity[] = [...Array(30).keys()]
        .map((k) => k + 1)
        .map((k) => ({
          id: k,
          userId: 1,
          vendor: 'strava',
          vendorId: k.toString(),
          date: '2022-01-' + k.toString().padStart(2, '0') + 'T00:00:01Z',
          type: 'RUN',
          geojson: {
            type: 'LineString',
            coordinates: [
              [1.0, 1.0],
              [2.0, 2.0],
            ],
          },
          miniature: `${k}.png`,
        }));
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce(activities);
      vi.spyOn(miniatureService, 'generateMiniature').mockResolvedValueOnce('toto.png');
      vi.spyOn(miniatureService, 'deleteMiniature').mockResolvedValueOnce(undefined);
      vi.spyOn(activityRepository, 'upsert').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1000',
        date: '2022-06-06T00:00:01Z',
        type: 'RUN',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('1.png');
      expect(miniatureService.generateMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.generateMiniature).toHaveBeenCalledWith({
        type: 'LineString',
        coordinates: [
          [1.0, 1.0],
          [2.0, 2.0],
        ],
      });
      expect(activityRepository.upsert).toHaveBeenCalledTimes(1);
      expect(activityRepository.upsert).toHaveBeenCalledWith(
        [],
        expect.arrayContaining([expect.objectContaining({ vendorId: '1000' })]),
        expect.arrayContaining([expect.objectContaining({ vendorId: '1' })]),
      );
    });

    it('updates activity if already present', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
        },
      ]);
      vi.spyOn(activityRepository, 'upsert').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1',
        date: '2022-01-01T00:00:01Z',
        name: 'newname',
        type: 'FLY',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.upsert).toHaveBeenCalledTimes(1);
      expect(activityRepository.upsert).toHaveBeenCalledWith(
        [
          {
            id: 1,
            userId: 1,
            vendor: 'strava',
            vendorId: '1',
            date: '2022-01-01T00:00:01Z',
            type: 'FLY',
            name: 'newname',
            geojson: {
              type: 'LineString',
              coordinates: [
                [1.0, 1.0],
                [2.0, 2.0],
              ],
            },
          },
        ],
        [],
        [],
      );
    });

    it('deletes the miniature of an updated activity once replaced', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
          miniature: 'old.png',
        },
      ]);
      vi.spyOn(miniatureService, 'generateMiniature').mockResolvedValueOnce('new.png');
      const deleteMiniature = vi.spyOn(miniatureService, 'deleteMiniature').mockResolvedValueOnce(undefined);
      const upsert = vi.spyOn(activityRepository, 'upsert').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1',
        date: '2022-01-01T00:00:01Z',
        type: 'RUN',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.upsert).toHaveBeenCalledWith(
        [expect.objectContaining({ id: 1, miniature: 'new.png' })],
        [],
        [],
      );
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('old.png');
      expect(deleteMiniature.mock.invocationCallOrder[0]).toBeGreaterThan(upsert.mock.invocationCallOrder[0]!);
    });

    it('keeps the miniature of an updated activity if a new one cannot be generated', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
          miniature: 'old.png',
        },
      ]);
      vi.spyOn(miniatureService, 'generateMiniature').mockRejectedValueOnce(new Error('test'));
      vi.spyOn(miniatureService, 'deleteMiniature');
      vi.spyOn(activityRepository, 'upsert').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1',
        date: '2022-01-01T00:00:01Z',
        type: 'RUN',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.upsert).toHaveBeenCalledWith(
        [expect.objectContaining({ id: 1, miniature: 'old.png' })],
        [],
        [],
      );
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        { err: new Error('test'), points: 2 },
        'Failed generating miniature for strava activity 1',
      );
    });

    it('deletes the new miniatures and keeps the old ones if DB cannot be updated', async () => {
      const activities: Activity[] = [...Array(30).keys()]
        .map((k) => k + 1)
        .map((k) => ({
          id: k,
          userId: 1,
          vendor: 'strava',
          vendorId: k.toString(),
          date: '2022-01-' + k.toString().padStart(2, '0') + 'T00:00:01Z',
          type: 'RUN',
          miniature: `${k}.png`,
        }));
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce(activities);
      vi.spyOn(miniatureService, 'generateMiniature').mockResolvedValueOnce('toto.png');
      vi.spyOn(miniatureService, 'deleteMiniature').mockResolvedValueOnce(undefined);
      vi.spyOn(activityRepository, 'upsert').mockRejectedValueOnce(new Error('test'));

      const service = new UserService();
      await expect(
        service.addActivities(1, {
          vendor: 'strava',
          vendorId: '1000',
          date: '2022-06-06T00:00:01Z',
          type: 'RUN',
          geojson: {
            type: 'LineString',
            coordinates: [
              [1.0, 1.0],
              [2.0, 2.0],
            ],
          },
        }),
      ).rejects.toThrow('test');

      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('toto.png');
    });

    it('logs if a miniature cannot be deleted', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
          miniature: 'old.png',
        },
      ]);
      vi.spyOn(miniatureService, 'generateMiniature').mockResolvedValueOnce('new.png');
      vi.spyOn(miniatureService, 'deleteMiniature').mockRejectedValueOnce(new Error('test'));
      vi.spyOn(activityRepository, 'upsert').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.addActivities(1, {
        vendor: 'strava',
        vendorId: '1',
        date: '2022-01-01T00:00:01Z',
        type: 'RUN',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(log.warn).toHaveBeenCalledWith('Failed deleting miniature old.png');
    });
  });

  describe('updateActivity', () => {
    it('deletes the activity changed to a type never a c2c outing', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          name: 'name',
          type: 'Run',
        },
      ]);
      vi.spyOn(activityRepository, 'update');
      const deleteActivity = vi.spyOn(UserService.prototype, 'deleteActivity').mockResolvedValueOnce(undefined);

      const service = new UserService();
      await service.updateActivity(1, { vendor: 'strava', vendorId: '1', type: 'VirtualRun' });

      expect(activityRepository.update).not.toHaveBeenCalled();
      expect(deleteActivity).toHaveBeenCalledWith(1, 'strava', '1');
      deleteActivity.mockRestore();
    });

    it('updates activity', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          name: 'name',
          type: 'RUN',
        },
      ]);
      vi.spyOn(activityRepository, 'update').mockImplementationOnce((activity) => Promise.resolve(activity));

      const service = new UserService();
      await service.updateActivity(1, {
        vendor: 'strava',
        vendorId: '1',
        date: '2022-06-01T00:00:01Z',
        name: 'new name',
        type: 'FLY',
      });

      expect(activityRepository.update).toHaveBeenCalledTimes(1);
      expect(activityRepository.update).toHaveBeenCalledWith({
        id: 1,
        userId: 1,
        vendor: 'strava',
        vendorId: '1',
        date: '2022-06-01T00:00:01Z',
        name: 'new name',
        type: 'FLY',
      });
    });

    it('replaces the miniature when the geometry changes', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
          miniature: 'old.png',
        },
      ]);
      vi.spyOn(miniatureService, 'generateMiniature').mockResolvedValueOnce('new.png');
      vi.spyOn(miniatureService, 'deleteMiniature').mockResolvedValueOnce(undefined);
      vi.spyOn(activityRepository, 'update').mockImplementationOnce((activity) => Promise.resolve(activity));

      const service = new UserService();
      await service.updateActivity(1, {
        vendor: 'strava',
        vendorId: '1',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.update).toHaveBeenCalledWith(expect.objectContaining({ id: 1, miniature: 'new.png' }));
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('old.png');
    });

    it('keeps the miniature if a new one cannot be generated', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
          miniature: 'old.png',
        },
      ]);
      vi.spyOn(miniatureService, 'generateMiniature').mockRejectedValueOnce(new Error('test'));
      vi.spyOn(miniatureService, 'deleteMiniature');
      vi.spyOn(activityRepository, 'update').mockImplementationOnce((activity) => Promise.resolve(activity));

      const service = new UserService();
      await service.updateActivity(1, {
        vendor: 'strava',
        vendorId: '1',
        geojson: {
          type: 'LineString',
          coordinates: [
            [1.0, 1.0],
            [2.0, 2.0],
          ],
        },
      });

      expect(activityRepository.update).toHaveBeenCalledWith(expect.objectContaining({ id: 1, miniature: 'old.png' }));
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        { err: new Error('test'), points: 2 },
        'Failed generating miniature for strava activity 1',
      );
    });

    it('deletes the new miniature if DB cannot be updated', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
          miniature: 'old.png',
        },
      ]);
      vi.spyOn(miniatureService, 'generateMiniature').mockResolvedValueOnce('new.png');
      vi.spyOn(miniatureService, 'deleteMiniature').mockResolvedValueOnce(undefined);
      vi.spyOn(activityRepository, 'update').mockRejectedValueOnce(new Error('test'));

      const service = new UserService();
      await expect(
        service.updateActivity(1, {
          vendor: 'strava',
          vendorId: '1',
          geojson: {
            type: 'LineString',
            coordinates: [
              [1.0, 1.0],
              [2.0, 2.0],
            ],
          },
        }),
      ).rejects.toThrow('test');

      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('new.png');
    });

    it('fails silently and do nothing if activity is not found', async () => {
      vi.spyOn(activityRepository, 'findByUser').mockResolvedValueOnce([
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          name: 'name',
          type: 'RUN',
        },
      ]);
      vi.spyOn(activityRepository, 'update').mockImplementationOnce((activity) => Promise.resolve(activity));

      const service = new UserService();
      await service.updateActivity(1, {
        vendor: 'strava',
        vendorId: '2',
        date: '2022-06-01T00:00:01Z',
        name: 'new name',
        type: 'FLY',
      });

      expect(activityRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteActivity', () => {
    it('deletes in DB', async () => {
      vi.spyOn(activityRepository, 'getMiniatureByUserAndVendorId').mockResolvedValueOnce(undefined);
      vi.spyOn(activityRepository, 'deleteByUserAndVendorId').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(miniatureService, 'deleteMiniature');

      const service = new UserService();
      await service.deleteActivity(1, 'strava', '1');

      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
    });

    it('logs if miniature info cannot be retrieved', async () => {
      vi.spyOn(activityRepository, 'getMiniatureByUserAndVendorId').mockRejectedValueOnce(undefined);
      vi.spyOn(activityRepository, 'deleteByUserAndVendorId').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(miniatureService, 'deleteMiniature');

      const service = new UserService();
      await service.deleteActivity(1, 'strava', '1');

      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(`Failed retrieving miniature info for 1`);
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
    });

    it('logs if miniature cannot be deleted', async () => {
      vi.spyOn(activityRepository, 'getMiniatureByUserAndVendorId').mockResolvedValueOnce('miniature.png');
      vi.spyOn(activityRepository, 'deleteByUserAndVendorId').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(miniatureService, 'deleteMiniature').mockRejectedValueOnce(new Error('test'));

      const service = new UserService();
      await service.deleteActivity(1, 'strava', '1');

      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('miniature.png');
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(`Failed deleting miniature miniature.png`);
    });

    it('deletes miniature', async () => {
      vi.spyOn(activityRepository, 'getMiniatureByUserAndVendorId').mockResolvedValueOnce('miniature.png');
      vi.spyOn(activityRepository, 'deleteByUserAndVendorId').mockImplementationOnce(() => Promise.resolve());
      vi.spyOn(miniatureService, 'deleteMiniature').mockImplementationOnce(() => Promise.resolve());

      const service = new UserService();
      await service.deleteActivity(1, 'strava', '1');

      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.getMiniatureByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledTimes(1);
      expect(activityRepository.deleteByUserAndVendorId).toHaveBeenCalledWith(1, 'strava', '1');
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(1);
      expect(miniatureService.deleteMiniature).toHaveBeenCalledWith('miniature.png');
      expect(log.warn).not.toHaveBeenCalled();
    });
  });

  describe('deleteActivitiesByVendor', () => {
    it('deletes activities in DB, then their miniatures', async () => {
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockResolvedValueOnce(['1.png', '2.png']);
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockResolvedValueOnce(undefined);
      vi.spyOn(miniatureService, 'deleteMiniature').mockRejectedValueOnce(new Error('test')).mockResolvedValueOnce();

      const service = new UserService();
      await service.deleteActivitiesByVendor(1, 'garmin');

      expect(activityRepository.getMiniaturesByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(miniatureService.deleteMiniature).toHaveBeenCalledTimes(2);
      expect(miniatureService.deleteMiniature).toHaveBeenNthCalledWith(1, '1.png');
      expect(miniatureService.deleteMiniature).toHaveBeenNthCalledWith(2, '2.png');
      expect(log.warn).toHaveBeenCalledWith('Failed deleting miniature 1.png');
    });

    it('deletes activities in DB even if miniatures cannot be retrieved', async () => {
      vi.spyOn(activityRepository, 'getMiniaturesByUserAndVendor').mockRejectedValueOnce(new Error('test'));
      vi.spyOn(activityRepository, 'deleteByUserAndVendor').mockResolvedValueOnce(undefined);
      vi.spyOn(miniatureService, 'deleteMiniature');

      const service = new UserService();
      await service.deleteActivitiesByVendor(1, 'garmin');

      expect(activityRepository.deleteByUserAndVendor).toHaveBeenCalledWith(1, 'garmin');
      expect(miniatureService.deleteMiniature).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith('Failed retrieving miniatures info for user 1 and vendor garmin');
    });
  });

  describe('getActivities', () => {
    it('returns user activities', async () => {
      const activities: Activity[] = [
        {
          id: 1,
          userId: 1,
          vendor: 'strava',
          vendorId: '1',
          date: '2022-01-01T00:00:01Z',
          type: 'RUN',
        },
      ];
      vi.spyOn(activityRepository, 'findByUser').mockImplementationOnce(() => Promise.resolve(activities));

      const service = new UserService();
      const result = await service.getActivities(1);

      expect(result).toEqual(activities);
      expect(activityRepository.findByUser).toHaveBeenCalledTimes(1);
      expect(activityRepository.findByUser).toHaveBeenCalledWith(1);
    });
  });

  describe('getActivity', () => {
    it('returns user activity', async () => {
      const activity: Activity = {
        id: 2,
        userId: 1,
        vendor: 'strava',
        vendorId: '1',
        date: '2022-01-01T00:00:01Z',
        type: 'RUN',
      };
      vi.spyOn(activityRepository, 'findByUserAndId').mockResolvedValueOnce(activity);

      const service = new UserService();
      const result = await service.getActivity(1, 2);

      expect(result).toEqual(activity);
      expect(activityRepository.findByUserAndId).toHaveBeenCalledTimes(1);
      expect(activityRepository.findByUserAndId).toHaveBeenCalledWith(1, 2);
    });

    it('returns undefined if activity was not found', async () => {
      vi.spyOn(activityRepository, 'findByUserAndId').mockResolvedValueOnce(undefined);

      const service = new UserService();
      const result = await service.getActivity(1, 2);

      expect(result).toBeUndefined();
      expect(activityRepository.findByUserAndId).toHaveBeenCalledTimes(1);
      expect(activityRepository.findByUserAndId).toHaveBeenCalledWith(1, 2);
    });
  });
});
