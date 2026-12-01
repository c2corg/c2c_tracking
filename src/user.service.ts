import config from './config.ts';
import { AlreadyLinkedError, NotFoundError } from './errors.ts';
import { isExcludedActivityType } from './excluded-activity-types.ts';
import log from './helpers/logger.ts';
import { epochSeconds, nowSeconds } from './helpers/time.ts';
import { truthy, type Optional } from './helpers/utils.ts';
import { miniatureService } from './miniature.service.ts';
import { activityRepository } from './repository/activity.repository.ts';
import type { Activity, NewActivityWithGeometry, UpdateActivity, Vendor } from './repository/activity.ts';
import { userRepository } from './repository/user.repository.ts';
import type { DecathlonInfo, GarminInfo, StravaInfo, SuuntoInfo, User } from './repository/user.ts';
import type { CorosAuth } from './server/coros/coros.api.ts';
import type { DecathlonAuth } from './server/decathlon/decathlon.api.ts';
import type { GarminAuth } from './server/garmin/garmin.api.ts';
import type { PolarAuth } from './server/polar/polar.api.ts';
import type { StravaAuth, StravaRefreshAuth } from './server/strava/strava.api.ts';
import type { SuuntoAuth, SuuntoRefreshAuth } from './server/suunto/suunto.api.ts';

type Status = 'not-configured' | 'configured' | 'token-lost';

const MAX_ACTIVITIES_PER_USER = 30;

const byDate = (a1: Optional<Activity, 'id'>, a2: Optional<Activity, 'id'>): number => {
  const d1 = epochSeconds(a1.date);
  const d2 = epochSeconds(a2.date);
  return d1 === d2 ? 0 : d1 < d2 ? -1 : 1;
};

const isInDb = (activity: Optional<Activity, 'id'>): activity is Activity => !!activity.id;

const isActivityToUpdate = (
  activity: Optional<Activity, 'id'> & {
    update?: boolean;
  },
): activity is Activity & {
  update?: boolean;
} => !!activity.id && !!activity.update;

const stravaEnabled = config.get('trackers.strava.enabled');
const suuntoEnabled = config.get('trackers.suunto.enabled');
const garminEnabled = config.get('trackers.garmin.enabled');
const decathlonEnabled = config.get('trackers.decathlon.enabled');
const polarEnabled = config.get('trackers.polar.enabled');
const corosEnabled = config.get('trackers.coros.enabled');

export class UserService {
  public async getUserInfo(c2cId: number): Promise<{ [key in Vendor]?: Status }> {
    const { strava, suunto, garmin, decathlon, polar, coros } = (await userRepository.findById(c2cId)) || {};
    return {
      ...(stravaEnabled && {
        strava: strava ? (strava.refreshToken ? 'configured' : 'token-lost') : 'not-configured',
      }),
      ...(suuntoEnabled && {
        suunto: suunto ? (suunto.refreshToken ? 'configured' : 'token-lost') : 'not-configured',
      }),
      ...(garminEnabled && { garmin: garmin ? 'configured' : 'not-configured' }),
      ...(decathlonEnabled && {
        decathlon: decathlon ? (decathlon.refreshToken ? 'configured' : 'token-lost') : 'not-configured',
      }),
      ...(polarEnabled && { polar: polar ? 'configured' : 'not-configured' }),
      ...(corosEnabled && { coros: coros ? 'configured' : 'not-configured' }),
    };
  }

  public async configureStrava(c2cId: number, auth: StravaAuth): Promise<void> {
    this.#assertNotLinkedElsewhere(c2cId, 'strava', await userRepository.findByStravaId(auth.athlete.id));
    let user: User | undefined = await userRepository.findById(c2cId);
    if (user) {
      user = {
        ...user,
        strava: {
          id: auth.athlete.id,
          accessToken: auth.access_token,
          expiresAt: auth.expires_at,
          refreshToken: auth.refresh_token,
        },
      };
      await userRepository.update(user);
    } else {
      user = {
        c2cId,
        strava: {
          id: auth.athlete.id,
          accessToken: auth.access_token,
          expiresAt: auth.expires_at,
          refreshToken: auth.refresh_token,
        },
      };
      await userRepository.insert(user);
    }
  }

  public async updateStravaAuth(c2cId: number, auth: StravaRefreshAuth): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.strava || !user.strava.id) {
      throw new NotFoundError(`User ${c2cId} not configured for Strava`);
    }
    user = {
      ...user,
      strava: {
        id: user.strava?.id,
        accessToken: auth.access_token,
        expiresAt: auth.expires_at,
        refreshToken: auth.refresh_token,
      },
    };
    await userRepository.update(user);
  }

  public async clearStravaTokens(c2cId: number): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.strava) {
      return;
    }
    const { accessToken, refreshToken, expiresAt, ...strava } = user.strava;
    user = { ...user, strava };
    await userRepository.update(user);
  }

  public async getStravaInfo(c2cId: number): Promise<StravaInfo | undefined> {
    const user = await userRepository.findById(c2cId);
    return user?.strava;
  }

  public async configureSuunto(c2cId: number, auth: SuuntoAuth): Promise<void> {
    this.#assertNotLinkedElsewhere(c2cId, 'suunto', await userRepository.findBySuuntoUsername(auth.user));
    let user: User | undefined = await userRepository.findById(c2cId);
    if (user) {
      user = {
        ...user,
        suunto: {
          username: auth.user,
          accessToken: auth.access_token,
          expiresAt: this.#expiresAt(auth.expires_in),
          refreshToken: auth.refresh_token,
        },
      };
      await userRepository.update(user);
    } else {
      user = {
        c2cId,
        suunto: {
          username: auth.user,
          accessToken: auth.access_token,
          expiresAt: this.#expiresAt(auth.expires_in),
          refreshToken: auth.refresh_token,
        },
      };
      await userRepository.insert(user);
    }
  }

  public async updateSuuntoAuth(c2cId: number, auth: SuuntoRefreshAuth): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.suunto || !user.suunto.username) {
      throw new NotFoundError(`User ${c2cId} not configured for Suunto`);
    }
    user = {
      ...user,
      suunto: {
        username: user.suunto?.username,
        accessToken: auth.access_token,
        expiresAt: this.#expiresAt(auth.expires_in),
        refreshToken: auth.refresh_token,
      },
    };
    await userRepository.update(user);
  }

  public async clearSuuntoTokens(c2cId: number): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.suunto) {
      return;
    }
    const { accessToken, refreshToken, expiresAt, ...suunto } = user.suunto;
    user = { ...user, suunto };
    await userRepository.update(user);
  }

  public async getSuuntoInfo(c2cId: number): Promise<SuuntoInfo | undefined> {
    const user = await userRepository.findById(c2cId);
    return user?.suunto;
  }

  /*
   * Links the user to Garmin through OAuth 2. With `keepLegacy`, the OAuth 1 credentials of a user being migrated
   * are kept so that webhooks still carrying the OAuth 1 token can be matched until Garmin stops sending it.
   */
  public async configureGarmin(
    c2cId: number,
    auth: GarminAuth,
    garminUserId: string,
    keepLegacy = false,
  ): Promise<void> {
    this.#assertNotLinkedElsewhere(c2cId, 'garmin', await userRepository.findByGarminUserId(garminUserId));
    let user: User | undefined = await userRepository.findById(c2cId);
    const garmin: GarminInfo = {
      userId: garminUserId,
      ...this.#garminTokens(auth),
      ...(keepLegacy && user?.garmin?.token && { token: user.garmin.token, tokenSecret: user.garmin.tokenSecret }),
    };
    if (user) {
      user = { ...user, garmin };
      await userRepository.update(user);
    } else {
      user = { c2cId, garmin };
      await userRepository.insert(user);
    }
  }

  public async updateGarminAuth(c2cId: number, auth: GarminAuth): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.garmin?.userId) {
      throw new NotFoundError(`User ${c2cId} not configured for Garmin OAuth 2`);
    }
    user = { ...user, garmin: { ...user.garmin, ...this.#garminTokens(auth) } };
    await userRepository.update(user);
  }

  #garminTokens(auth: GarminAuth): Pick<GarminInfo, 'accessToken' | 'expiresAt' | 'refreshToken' | 'refreshExpiresAt'> {
    return {
      accessToken: auth.access_token,
      expiresAt: this.#expiresAt(auth.expires_in),
      refreshToken: auth.refresh_token,
      ...(auth.refresh_token_expires_in && { refreshExpiresAt: this.#expiresAt(auth.refresh_token_expires_in) }),
    };
  }

  public async getGarminInfo(c2cId: number): Promise<GarminInfo | undefined> {
    const user = await userRepository.findById(c2cId);
    return user?.garmin;
  }

  public async configureDecathlon(
    c2cId: number,
    auth: DecathlonAuth,
    userId: string,
    webhookId: string,
  ): Promise<void> {
    this.#assertNotLinkedElsewhere(c2cId, 'decathlon', await userRepository.findByDecathlonId(userId));
    let user: User | undefined = await userRepository.findById(c2cId);
    if (user) {
      user = {
        ...user,
        decathlon: {
          id: userId,
          accessToken: auth.access_token,
          expiresAt: this.#expiresAt(auth.expires_in),
          refreshToken: auth.refresh_token,
          webhookId: webhookId,
        },
      };
      await userRepository.update(user);
    } else {
      user = {
        c2cId,
        decathlon: {
          id: userId,
          accessToken: auth.access_token,
          expiresAt: this.#expiresAt(auth.expires_in),
          refreshToken: auth.refresh_token,
          webhookId: webhookId,
        },
      };
      await userRepository.insert(user);
    }
  }

  public async updateDecathlonAuth(c2cId: number, auth: DecathlonAuth): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.decathlon || !user.decathlon.id) {
      throw new NotFoundError(`User ${c2cId} not configured for Decathlon`);
    }
    user = {
      ...user,
      decathlon: {
        id: user.decathlon.id,
        accessToken: auth.access_token,
        expiresAt: this.#expiresAt(auth.expires_in),
        refreshToken: auth.refresh_token,
        webhookId: user.decathlon.webhookId,
      },
    };
    await userRepository.update(user);
  }

  public async clearDecathlonTokens(c2cId: number): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.decathlon) {
      return;
    }
    const { accessToken, refreshToken, expiresAt, ...decathlon } = user.decathlon;
    user = { ...user, decathlon };
    await userRepository.update(user);
  }

  public async getDecathlonInfo(c2cId: number): Promise<DecathlonInfo | undefined> {
    const user = await userRepository.findById(c2cId);
    return user?.decathlon;
  }

  public async configurePolar(c2cId: number, auth: PolarAuth): Promise<void> {
    this.#assertNotLinkedElsewhere(c2cId, 'polar', await userRepository.findByPolarId(auth.x_user_id));
    let user: User | undefined = await userRepository.findById(c2cId);
    if (user) {
      user = {
        ...user,
        polar: {
          id: auth.x_user_id,
          token: auth.access_token,
        },
      };
      await userRepository.update(user);
    } else {
      user = {
        c2cId,
        polar: {
          id: auth.x_user_id,
          token: auth.access_token,
        },
      };
      await userRepository.insert(user);
    }
  }

  public async configureCoros(c2cId: number, auth: CorosAuth): Promise<void> {
    this.#assertNotLinkedElsewhere(c2cId, 'coros', await userRepository.findByCorosId(auth.openId));
    let user: User | undefined = await userRepository.findById(c2cId);
    if (user) {
      user = {
        ...user,
        coros: {
          id: auth.openId,
          accessToken: auth.access_token,
          expiresAt: nowSeconds() + this.corosTokenDurationDays * 24 * 60 * 60,
          refreshToken: auth.refresh_token,
        },
      };
      await userRepository.update(user);
    } else {
      user = {
        c2cId,
        coros: {
          id: auth.openId,
          accessToken: auth.access_token,
          expiresAt: nowSeconds() + this.corosTokenDurationDays * 24 * 60 * 60,
          refreshToken: auth.refresh_token,
        },
      };
      await userRepository.insert(user);
    }
  }

  public async resetCorosAuthExpiration(c2cId: number): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.coros || !user.coros.id) {
      throw new NotFoundError(`User ${c2cId} not configured for Coros`);
    }
    user = {
      ...user,
      coros: { ...user.coros, expiresAt: nowSeconds() + this.corosTokenDurationDays * 24 * 60 * 60 },
    };
    await userRepository.update(user);
  }

  public async clearCorosTokens(c2cId: number): Promise<void> {
    let user: User | undefined = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    if (!user.coros) {
      return;
    }
    const { accessToken, refreshToken, expiresAt, ...coros } = user.coros;
    user = { ...user, coros };
    await userRepository.update(user);
  }

  private corosTokenDurationDays = 29; // 30, but let's have a lower limit because we aren't sur of the exact time

  public async addActivities(c2cId: number, ...activities: NewActivityWithGeometry[]): Promise<void> {
    const newActivities = activities.filter(({ vendor, type }) => !isExcludedActivityType(vendor, type));
    if (!newActivities.length) {
      return;
    }
    const userActivities: Optional<Activity, 'id'>[] = await activityRepository.findByUser(c2cId);
    const userActivitiesKeys = new Set(userActivities.map((activity) => `${activity.vendor}_${activity.vendorId}`));
    const newActivitiesKeys = new Set(newActivities.map((activity) => `${activity.vendor}_${activity.vendorId}`));
    const mergedActivities: (Optional<Activity, 'id'> & { update?: boolean })[] = [
      ...userActivities.filter((activity) => !newActivitiesKeys.has(`${activity.vendor}_${activity.vendorId}`)),
      ...newActivities
        .map((activity) => {
          if (userActivitiesKeys.has(`${activity.vendor}_${activity.vendorId}`)) {
            // replace
            const userActivity = userActivities.find(
              ({ vendor, vendorId }) => vendor === activity.vendor && vendorId === activity.vendorId,
            )!;

            return {
              ...userActivity,
              ...activity,
              update: true,
            };
          }
          return activity;
        })
        .map((activity) => ({ ...activity, userId: c2cId })),
    ]
      .sort(byDate)
      .reverse();
    const activitiesToUpdate = mergedActivities
      .slice(0, MAX_ACTIVITIES_PER_USER)
      .filter(isActivityToUpdate)
      .map((act) => {
        const { update, ...a } = act;
        return a;
      });

    const activitiesToInsert = mergedActivities.slice(0, MAX_ACTIVITIES_PER_USER).filter((act) => !act.id);
    const activitiesToDelete = mergedActivities.slice(MAX_ACTIVITIES_PER_USER).filter(isInDb);

    const generatedMiniatures: string[] = [];
    const replacedMiniatures: string[] = [];
    await Promise.allSettled(
      [...activitiesToUpdate, ...activitiesToInsert].map(async (act) => {
        if (!act.geojson) {
          return;
        }
        let miniature: string;
        try {
          miniature = await miniatureService.generateMiniature(act.geojson);
        } catch (error: unknown) {
          // the activity is stored without miniature: say why
          log.warn(
            { err: error, points: act.geojson.coordinates.length },
            `Failed generating miniature for ${act.vendor} activity ${act.vendorId}`,
          );
          return;
        }
        generatedMiniatures.push(miniature);
        if (act.miniature) {
          replacedMiniatures.push(act.miniature);
        }
        act.miniature = miniature;
      }),
    );
    try {
      await activityRepository.upsert(activitiesToUpdate, activitiesToInsert, activitiesToDelete);
    } catch (error: unknown) {
      // nothing references the new miniatures, and the DB still references the old ones
      await this.#deleteMiniatures(generatedMiniatures);
      throw error;
    }
    await this.#deleteMiniatures([
      ...replacedMiniatures,
      ...activitiesToDelete.map(({ miniature }) => miniature).filter(truthy),
    ]);
  }

  public async updateActivity(c2cId: number, activity: UpdateActivity): Promise<void> {
    const savedActivity = (await activityRepository.findByUser(c2cId)).find(
      (act) => act.vendor === activity.vendor && act.vendorId === activity.vendorId,
    );
    if (!savedActivity) {
      return;
    }
    if (isExcludedActivityType(activity.vendor, activity.type)) {
      // the user changed the activity to a type that is never a c2c outing
      await this.deleteActivity(c2cId, activity.vendor, activity.vendorId);
      return;
    }
    let miniature: string | undefined;
    if (activity.geojson) {
      try {
        miniature = await miniatureService.generateMiniature(activity.geojson);
      } catch (error: unknown) {
        log.warn(
          { err: error, points: activity.geojson.coordinates.length },
          `Failed generating miniature for ${activity.vendor} activity ${activity.vendorId}`,
        );
      }
    }
    try {
      await activityRepository.update({
        ...savedActivity,
        ...(activity.date && { date: activity.date }),
        ...(activity.type && { type: activity.type }),
        ...(activity.name && { name: activity.name }),
        ...(activity.deviceName && { deviceName: activity.deviceName }),
        ...(activity.length && { length: activity.length }),
        ...(activity.heightDiffUp && { heightDiffUp: activity.heightDiffUp }),
        ...(activity.duration && { duration: activity.duration }),
        ...(activity.geojson && { geojson: activity.geojson }),
        ...(miniature && { miniature }),
      });
    } catch (error: unknown) {
      if (miniature) {
        await this.#deleteMiniatures([miniature]);
      }
      throw error;
    }
    if (miniature && savedActivity.miniature) {
      await this.#deleteMiniatures([savedActivity.miniature]);
    }
  }

  public async deleteActivity(c2cId: number, vendor: Vendor, vendorId: string): Promise<void> {
    let miniature: string | undefined;
    try {
      miniature = await activityRepository.getMiniatureByUserAndVendorId(c2cId, vendor, vendorId);
    } catch {
      log.warn(`Failed retrieving miniature info for ${vendorId}`);
    }
    await activityRepository.deleteByUserAndVendorId(c2cId, vendor, vendorId);
    if (miniature) {
      await this.#deleteMiniatures([miniature]);
    }
  }

  public async deleteActivitiesByVendor(c2cId: number, vendor: Vendor): Promise<void> {
    const miniatures: string[] = [];
    try {
      miniatures.push(...(await activityRepository.getMiniaturesByUserAndVendor(c2cId, vendor)));
    } catch {
      log.warn(`Failed retrieving miniatures info for user ${c2cId} and vendor ${vendor}`);
    }
    await activityRepository.deleteByUserAndVendor(c2cId, vendor);
    await this.#deleteMiniatures(miniatures);
  }

  public async getActivities(c2cId: number): Promise<Activity[]> {
    return await activityRepository.findByUser(c2cId);
  }

  public async getActivity(c2cId: number, activityId: number): Promise<Activity | undefined> {
    return await activityRepository.findByUserAndId(c2cId, activityId);
  }

  async #deleteMiniatures(miniatures: string[]): Promise<void> {
    for (const miniature of miniatures) {
      try {
        await miniatureService.deleteMiniature(miniature);
      } catch {
        log.warn(`Failed deleting miniature ${miniature}`);
      }
    }
  }

  // A vendor account can only be linked to one c2c user (unique columns in the users table): linking it to a second
  // user is refused with an explicit error, instead of failing on the database constraint
  #assertNotLinkedElsewhere(c2cId: number, vendor: Vendor, owner: User | undefined): void {
    if (owner && owner.c2cId !== c2cId) {
      throw new AlreadyLinkedError(
        `User ${c2cId} tried to link a ${vendor} account already linked to user ${owner.c2cId}`,
      );
    }
  }

  #expiresAt(expiresIn: number): number {
    return Math.floor(Date.now() / 1000) + expiresIn;
  }
}

export const userService = new UserService();
