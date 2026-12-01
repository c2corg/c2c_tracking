import { createKeyv, type KeyvRedisConnect } from '@keyv/redis';
import type { Request, Response } from 'express';
import createHttpError from 'http-errors';
import { Keyv } from 'keyv';
import { z } from 'zod';

import { authenticatedUserId } from '../../auth/user.ts';
import config from '../../config.ts';
import { AlreadyLinkedError } from '../../errors.ts';
import log from '../../helpers/logger.ts';

import type { GarminActivity } from './garmin.api.ts';
import { garminService as service } from './garmin.service.ts';

const PendingAuthorization = z.object({ state: z.string(), codeVerifier: z.string() });
type PendingAuthorization = z.infer<typeof PendingAuthorization>;

class GarminController {
  private readonly keyv;

  constructor() {
    const connectionUri = config.get('keyv.connectionUri');
    // RESP2: @redis/client 6 defaults to RESP3, whose `HELLO 3` handshake Redis < 6 rejects; the client then reconnects
    // forever and every store call hangs. Prod now runs Redis 8, but RESP3 brings nothing to these GET/SET/DEL calls,
    // so RESP2 stays and any Redis works. The cast: @keyv/redis types its options for RESP3 only, but hands them to
    // @redis/client unchanged
    const redisOptions = { url: connectionUri, RESP: 2 } as unknown as KeyvRedisConnect;
    this.keyv = connectionUri
      ? createKeyv(redisOptions, { namespace: 'tracking' })
      : new Keyv({ namespace: 'tracking' });
    // a store error must not crash the service (throwing from this listener did): the calls then return false or
    // undefined, see below. The URI is not logged, it may hold the Redis password
    this.keyv.on('error', (error: unknown) => {
      log.warn({ err: error }, 'Garmin pending authorization store error');
    });
  }

  private pendingKey(c2cId: number): string {
    return `garmin-pkce-${c2cId}`;
  }

  /** Starts the OAuth 2 flow: remembers the PKCE verifier and returns the Garmin consent page URL */
  public async requestAuthorization(req: Request, res: Response): Promise<void> {
    const c2cId = authenticatedUserId(req);
    const { url, state, codeVerifier } = service.startAuthorization();
    const pending: PendingAuthorization = { state, codeVerifier };
    const stored = await this.keyv.set(this.pendingKey(c2cId), pending, 1000 * 60 * 60); // 1 hour TTL
    if (!stored) {
      // without the verifier, the token exchange would fail when the user comes back from Garmin
      throw createHttpError(502, 'setup-failed');
    }
    res.status(200).json({ url });
  }

  public async exchangeToken(req: Request, res: Response): Promise<void> {
    const c2cId = authenticatedUserId(req);

    const code = req.query['code'] as string | undefined;
    const state = req.query['state'] as string | undefined;

    if (req.query['error'] || !code) {
      req.log.info(`User ${c2cId} denied Garmin authorization`);
      throw createHttpError(403, 'auth-denied');
    }

    const pending = PendingAuthorization.safeParse(await this.keyv.get(this.pendingKey(c2cId))).data;
    if (!pending) {
      req.log.info(`No pending Garmin authorization found in mem for user ${c2cId}: unable to request Garmin token`);
      throw createHttpError(502, 'setup-failed');
    }
    if (pending.state !== state) {
      req.log.warn(`Garmin authorization state mismatch for user ${c2cId}`);
      throw createHttpError(502, 'setup-failed');
    }
    await this.keyv.delete(this.pendingKey(c2cId)); // single use

    try {
      await service.requestAccessTokenAndSetupUser(c2cId, code, pending.codeVerifier, pending.state);
      res.sendStatus(204);
    } catch (error: unknown) {
      req.log.info({ err: error }, 'Garmin token request failed');
      if (error instanceof AlreadyLinkedError) {
        throw error;
      }
      throw createHttpError(502, 'setup-failed');
    }
  }

  public async deauthorize(req: Request, res: Response): Promise<void> {
    const c2cId = authenticatedUserId(req);
    await service.deauthorize(c2cId);
    res.sendStatus(204);
  }

  public activityWebhook(req: Request, res: Response): void {
    const body = req.body as {
      activityDetails: (GarminActivity & { userId: string; userAccessToken?: string })[];
    };
    void service.handleActivityWebhook(body.activityDetails); // async
    res.sendStatus(200);
  }

  public deauthorizeWebhook(req: Request, res: Response): void {
    const body = req.body as { deregistrations: { userId: string; userAccessToken?: string }[] };
    void service.handleDeauthorizeWebhook(body.deregistrations); // async
    res.sendStatus(200);
  }
}

export const controller = new GarminController();
