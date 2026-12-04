import config from '../../config.ts';
import { NotFoundError } from '../../errors.ts';
import { isExcludedActivityType } from '../../excluded-activity-types.ts';
import { vendorStatus } from '../../helpers/error.ts';
import log from '../../helpers/logger.ts';
import { epochSeconds, expiresLater, formatWithOffset } from '../../helpers/time.ts';
import { truthy } from '../../helpers/utils.ts';
import {
  promTokenRenewalErrorsCounter,
  promWebhookCounter,
  promWebhookErrorsCounter,
} from '../../metrics/prometheus.ts';
import type { NewActivityWithGeometry, UpdateActivity } from '../../repository/activity.ts';
import type { LineString } from '../../repository/geojson.ts';
import { stravaRepository } from '../../repository/strava.repository.ts';
import { userRepository } from '../../repository/user.repository.ts';
import { userService } from '../../user.service.ts';

import type {
  Activity,
  AltitudeStream,
  DistanceStream,
  LatLngStream,
  StravaAuth,
  StreamSet,
  TimeStream,
  WebhookEvent,
} from './strava.api.ts';
import { stravaApi } from './strava.api.ts';

const webhookCallbackUrl = `${config.get('server.baseUrl')}strava/webhook`;

export class StravaService {
  public readonly stravaWebhookSubscriptionVerifyToken: string;

  constructor() {
    this.stravaWebhookSubscriptionVerifyToken = config.get('trackers.strava.webhookSubscriptionVerifyToken');
  }

  public containsRequiredScopes(scopes: string[]): boolean {
    return scopes.some((scope) => ['activity:read', 'activity:read_all'].includes(scope));
  }

  public async requestShortLivedAccessTokenAndSetupUser(c2cId: number, authorizationCode: string): Promise<void> {
    const auth = await stravaApi.exchangeToken(authorizationCode);
    await this.setupUser(c2cId, auth);
  }

  private async setupUser(c2cId: number, auth: StravaAuth): Promise<void> {
    await userService.configureStrava(c2cId, auth);

    try {
      await this.resyncActivities(c2cId, auth.access_token);
    } catch {
      // failing to retrieve activities should not break the registration process
      log.info(`Unable to retrieve Strava activities for user ${c2cId}`);
    }
  }

  /*
   * Re-fetches the athlete's most recent activities (and their geometry) from Strava and merges them
   * into the user's stored activities. Used both right after linking a Strava account, and standalone
   * to backfill activities that failed to sync in the past (e.g. scripts/backfill-strava-activities.ts).
   * Returns the number of activities that were successfully retrieved and stored.
   */
  public async resyncActivities(c2cId: number, accessToken?: string): Promise<number> {
    const token = accessToken ?? (await this.getToken(c2cId));
    if (!token) {
      throw new NotFoundError(`Unable to retrieve a valid Strava token for user ${c2cId}`);
    }
    // retrieve last 30 outings
    const activities: Activity[] = (await stravaApi.getAthleteActivities(token)).filter(
      ({ sport_type }) => !isExcludedActivityType('strava', sport_type),
    );
    const geometries = (
      await Promise.allSettled(
        activities.map((activity) =>
          this.retrieveActivityGeometry(
            token,
            activity.id,
            this.localDate(activity.start_date, activity.start_date_local),
          ),
        ),
      )
    ).map((result, i) => {
      if (result.status === 'fulfilled') {
        return result.value;
      }
      // eslint-disable-next-line security/detect-object-injection
      log.info(`Unable to retrieve geometry for Strava activity ${activities[i]!.id} for user ${c2cId}`);
      return undefined;
    });

    const repositoryActivities = activities.flatMap((activity, i) => {
      // index of the unfiltered list: a filter before it would pair activities with the geometry of others
      // eslint-disable-next-line security/detect-object-injection
      const geometry = geometries[i];
      return geometry ? [this.asNewRepositoryActivity(activity, geometry)] : [];
    });
    await userService.addActivities(c2cId, ...repositoryActivities);
    return repositoryActivities.length;
  }

  public async deauthorize(c2cId: number): Promise<void> {
    const user = await userRepository.findById(c2cId);
    if (!user) {
      throw new NotFoundError(`User ${c2cId} not found`);
    }
    const token = await this.getToken(c2cId);
    if (!token) {
      throw new NotFoundError(`Unable to retrieve token for user ${c2cId}`);
    }

    await stravaApi.deauthorize(token);

    // clear user Strava activities
    await userService.deleteActivitiesByVendor(c2cId, 'strava');
    // clear user Strava data
    const { strava, ...userWithoutData } = user;
    await userRepository.update({ ...userWithoutData });
  }

  public async getToken(c2cId: number): Promise<string | undefined> {
    // regenerate auth tokens as needed if expired
    const { accessToken, expiresAt, refreshToken } = (await userService.getStravaInfo(c2cId)) ?? {};
    if (accessToken && expiresAt && expiresLater(expiresAt)) {
      return accessToken;
    }
    if (refreshToken) {
      log.debug('Strava access token expired, requiring refresh');
      try {
        const auth = await stravaApi.refreshAuth(refreshToken);
        await userService.updateStravaAuth(c2cId, auth);
        return auth.access_token;
      } catch {
        log.warn(`Strava access token refresh failed for user ${c2cId}`);
      }
    }
    promTokenRenewalErrorsCounter.labels({ vendor: 'strava' }).inc(1);
    // clear token, user needs to log again
    await userService.clearStravaTokens(c2cId);
    return undefined;
  }

  private async retrieveActivityGeometry(
    token: string,
    activityId: string,
    startDateLocal: string,
  ): Promise<LineString | undefined> {
    try {
      const stream = await stravaApi.getActivityStream(token, activityId);
      if (!stream) {
        log.debug(`Strava activity ${activityId} has no GPS track`);
        return undefined;
      }
      return this.streamSetToGeoJSON(stream, epochSeconds(startDateLocal));
    } catch (error: unknown) {
      log.info({ err: error }, `Unable to retrieve Strava geometry for ${activityId}`);
      return undefined;
    }
  }

  private streamSetToGeoJSON(stream: StreamSet, startDate: number): LineString | undefined {
    const distanceStream: DistanceStream | undefined = stream.distance;
    const timeStream: TimeStream | undefined = stream.time;
    const latlngStream: LatLngStream | undefined = stream.latlng;
    const altStream: AltitudeStream | undefined = stream.altitude;

    if (!distanceStream || !latlngStream) {
      // a plain error, not a NotFoundError, which would log a warning: an activity without coordinates is expected
      throw new Error('Available data cannot be converted to a valid geometry');
    }
    if (
      Object.values(stream)
        .filter(truthy)
        .some((s) => s.series_type !== 'distance') ||
      new Set(
        Object.values(stream)
          .filter(truthy)
          .map((s) => s.original_size),
      )?.size > 1
    ) {
      // for now, we cannot handle streams where not everything is synchronized with the distance stream
      throw new Error('Available data cannot be converted to a valid geometry');
    }

    // GeoJSON has no layout: 3 values are read as an elevation. Times without elevations go with an elevation of 0,
    // the value of the points without one
    const layout = timeStream ? 'XYZM' : altStream ? 'XYZ' : 'XY';
    const coordinates: number[][] = [];
    for (let i = 0; i < distanceStream.original_size; i++) {
      // eslint-disable-next-line security/detect-object-injection
      const [lat, lng] = latlngStream.data[i]!;
      const coordinate: number[] = [lng, lat];
      if (layout.includes('Z')) {
        // eslint-disable-next-line security/detect-object-injection
        coordinate.push(altStream ? altStream.data[i]! : 0);
      }
      if (layout.includes('M')) {
        // eslint-disable-next-line security/detect-object-injection
        coordinate.push(startDate + timeStream!.data[i]!);
      }
      coordinates.push(coordinate);
    }
    if (coordinates.length < 2) {
      return undefined;
    }
    return {
      type: 'LineString',
      coordinates,
    };
  }

  public async setupWebhook(): Promise<void> {
    if (!(await this.checkWebhookSubscription())) {
      void this.requestWebhookSubscription();
    }
  }

  private async checkWebhookSubscription(): Promise<boolean> {
    const subscriptionId = await stravaRepository.findSubscription();
    if (!subscriptionId) {
      log.info('No Strava webhook subscription found in DB');
      return false;
    }
    try {
      const foundCurrent = (await stravaApi.getSubscriptions()).some(
        (subscription) => subscription.id === subscriptionId && subscription.callback_url === webhookCallbackUrl,
      );
      log.info(
        foundCurrent ? 'Found matching Strava webhook subscription' : 'No matching Strava webhook subscription found',
      );
      return foundCurrent;
    } catch {
      log.warn(
        `Strava webhook subscription status couldn't be checked: unable to retrieve current subscription. Assuming not set`,
      );
      return false;
    }
  }

  private async requestWebhookSubscription(): Promise<void> {
    log.info('Requesting new Strava webhook subscription');
    let subscriptionId: number;
    try {
      subscriptionId = await stravaApi.requestSubscriptionCreation(
        webhookCallbackUrl,
        this.stravaWebhookSubscriptionVerifyToken,
      );
    } catch {
      log.warn(`Strava subscription couldn't be requested, maybe another webhook is already registered`);
      return;
    }
    try {
      await stravaRepository.setSubscription(subscriptionId);
    } catch {
      log.warn(`Strava subscription couldn't be stored in DB`);
    }
  }

  public async handleWebhookEvent(event: WebhookEvent): Promise<void> {
    if (!(await this.isWebhookEventvalid(event))) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'auth' }).inc(1);
      log.warn(`Invalid webhook event: subscription id ${event.subscription_id} doesn't match`);
      return;
    }
    switch (event.object_type) {
      case 'athlete':
        switch (event.aspect_type) {
          case 'delete':
            if (event.updates?.['authorized'] === 'false') {
              await this.handleAthleteDeleteEvent(String(event.owner_id));
            }
            break;
          default:
            promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'not_handled' }).inc(1);
            log.info(`Not handling event athlete/${event.aspect_type}`);
            break;
        }
        break;
      case 'activity':
        switch (event.aspect_type) {
          case 'create':
            await this.handleActivityCreateEvent(String(event.owner_id), String(event.object_id));
            break;
          case 'update':
            await this.handleActivityUpdateEvent(String(event.owner_id), String(event.object_id));
            break;
          case 'delete':
            await this.handleActivityDeleteEvent(String(event.owner_id), String(event.object_id));
            break;
          default:
            promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'not_handled' }).inc(1);
            break;
        }
    }
  }

  private async isWebhookEventvalid(event: WebhookEvent): Promise<boolean> {
    const subscriptionId = await stravaRepository.findSubscription();
    return subscriptionId === event.subscription_id;
  }

  /*
   * On athlete delete event received, it means our app isn't authorized anymore. We should thus clean up all
   * Strava-related data from our DB.
   */
  private async handleAthleteDeleteEvent(userStravaId: string): Promise<void> {
    const user = await userRepository.findByStravaId(userStravaId);
    if (!user) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'user_not_found' }).inc(1);
      log.warn(
        `Strava athlete deletion webhook event for Strava user ${userStravaId} couldn't be processed: unable to find matching user in DB`,
      );
      return;
    }
    if (!(await this.isAccessRevoked(user.c2cId))) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'not_confirmed' }).inc(1);
      log.warn(
        `Strava athlete deletion webhook event for user ${user.c2cId} ignored: Strava does not confirm the access was revoked`,
      );
      return;
    }
    // clear user Strava activities
    await userService.deleteActivitiesByVendor(user.c2cId, 'strava');
    // clear user Strava data
    const { strava, ...userWithoutData } = user;
    await userRepository.update({ ...userWithoutData });
    promWebhookCounter.labels({ vendor: 'strava', subject: 'user', event: 'delete' }).inc();
  }

  /*
   * On activity creation, retrieve data, then add activity to user's activity (sorting and triaging is handled through
   * user service).
   */
  private async handleActivityCreateEvent(userStravaId: string, activityId: string): Promise<void> {
    const user = await userRepository.findByStravaId(userStravaId);
    if (!user) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'user_not_found' }).inc(1);
      log.warn(
        `Strava activity creation webhook event for Strava user ${userStravaId} couldn't be processed: unable to find matching user in DB`,
      );
      return;
    }
    const token = await this.getToken(user.c2cId);
    if (!token) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity creation webhook event for user ${user.c2cId} couldn't be processed: unable to acquire valid token`,
      );
      return;
    }
    let activity: Activity;
    let geojson: LineString | undefined;
    try {
      activity = await stravaApi.getActivity(token, activityId);
      if (isExcludedActivityType('strava', activity.sport_type)) {
        return;
      }
      geojson = await this.retrieveActivityGeometry(
        token,
        activityId,
        this.localDate(activity.start_date, activity.start_date_local),
      );
      if (!geojson) {
        return;
      }
    } catch {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity creation webhook event for user ${user.c2cId} couldn't be processed: unable to retrieve activity data`,
      );
      return;
    }
    try {
      await userService.addActivities(user.c2cId, this.asNewRepositoryActivity(activity, geojson));
      promWebhookCounter.labels({ vendor: 'strava', subject: 'activity', event: 'create' }).inc();
    } catch {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity creation webhook event for user ${user.c2cId} couldn't be processed: unable to insert activity data`,
      );
    }
  }

  /*
   * On activity update, retrieve activity data and update DB.
   */
  private async handleActivityUpdateEvent(userStravaId: string, activityId: string): Promise<void> {
    // retrieve activity
    const user = await userRepository.findByStravaId(userStravaId);
    if (!user) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'user_not_found' }).inc(1);
      log.warn(
        `Strava activity update webhook event for Strava user ${userStravaId} couldn't be processed: unable to find matching user in DB`,
      );
      return;
    }
    const token = await this.getToken(user.c2cId);
    if (!token) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity update webhook event for user ${user.c2cId} couldn't be processed: unable to acquire valid token`,
      );
      return;
    }
    let activity: Activity;
    try {
      activity = await stravaApi.getActivity(token, activityId);
    } catch {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity update webhook event for user ${user.c2cId} couldn't be processed: unable to retrieve activity data`,
      );
      return;
    }
    try {
      await userService.updateActivity(user.c2cId, this.asUpdateRepositoryActivity(activity));
      promWebhookCounter.labels({ vendor: 'strava', subject: 'activity', event: 'update' }).inc();
    } catch {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity update webhook event for user ${user.c2cId} couldn't be processed: unable to update activity data in DB`,
      );
    }
  }

  private async handleActivityDeleteEvent(userStravaId: string, activityId: string): Promise<void> {
    const user = await userRepository.findByStravaId(userStravaId);
    if (!user) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'user_not_found' }).inc(1);
      log.warn(
        `Strava activity delete webhook event for Strava user ${userStravaId} couldn't be processed: unable to find matching user in DB`,
      );
      return;
    }
    const token = await this.getToken(user.c2cId);
    if (!token) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity delete webhook event for user ${user.c2cId} couldn't be processed: unable to acquire valid token`,
      );
      return;
    }
    if (!(await this.isActivityGone(token, activityId))) {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'not_confirmed' }).inc(1);
      log.warn(
        `Strava activity delete webhook event for activity ${activityId} ignored: Strava does not confirm the activity was deleted`,
      );
      return;
    }
    try {
      await userService.deleteActivity(user.c2cId, 'strava', activityId);
      promWebhookCounter.labels({ vendor: 'strava', subject: 'activity', event: 'delete' }).inc();
    } catch {
      promWebhookErrorsCounter.labels({ vendor: 'strava', cause: 'processing_failed' }).inc(1);
      log.warn(
        `Strava activity delete webhook event for activity ${activityId} couldn't be processed: unable to delete activity data in DB`,
      );
    }
  }

  /*
   * The webhook events are not signed: anyone can send one. Before deleting anything, Strava is asked with the user's
   * token whether the access was really revoked: the token is refused.
   */
  private async isAccessRevoked(c2cId: number): Promise<boolean> {
    const { accessToken, expiresAt, refreshToken } = (await userService.getStravaInfo(c2cId)) ?? {};
    try {
      if (accessToken && expiresAt && expiresLater(expiresAt)) {
        await stravaApi.getAthlete(accessToken);
      } else if (refreshToken) {
        const auth = await stravaApi.refreshAuth(refreshToken);
        await userService.updateStravaAuth(c2cId, auth);
      }
      // the token still works, or there is no token to ask with
      return false;
    } catch (error: unknown) {
      // a refused refresh token is a 400 (invalid_grant), a refused access token a 401
      const status = vendorStatus(error);
      return status === 400 || status === 401;
    }
  }

  // same as above for an activity: Strava answers 404 for the deleted activity
  private async isActivityGone(token: string, activityId: string): Promise<boolean> {
    try {
      await stravaApi.getActivity(token, activityId);
      return false;
    } catch (error: unknown) {
      return vendorStatus(error) === 404;
    }
  }

  private asNewRepositoryActivity(activity: Activity, geojson: LineString): NewActivityWithGeometry {
    return {
      vendor: 'strava',
      vendorId: activity.id,
      ...(activity.device_name && { deviceName: activity.device_name }),
      date: this.localDate(activity.start_date, activity.start_date_local),
      name: activity.name,
      type: activity.sport_type,
      duration: activity.elapsed_time,
      geojson,
      ...(activity.distance && { length: Math.round(activity.distance) }), // float in Strava API, integer in DB
      ...(activity.total_elevation_gain && { heightDiffUp: Math.round(activity.total_elevation_gain) }), // float in Strava API, integer in DB
    };
  }

  private asUpdateRepositoryActivity(activity: Activity): UpdateActivity {
    return {
      vendor: 'strava',
      vendorId: activity.id,
      ...(activity.device_name && { deviceName: activity.device_name }),
      date: this.localDate(activity.start_date, activity.start_date_local),
      name: activity.name,
      type: activity.sport_type,
    };
  }

  private localDate(startDateString: string, startDateLocalString: string): string {
    // start_date_local is the local time written as UTC: the difference is the offset of the activity time zone
    const start = epochSeconds(startDateString);
    return formatWithOffset(start, Math.round((epochSeconds(startDateLocalString) - start) / 60));
  }
}

export const stravaService = new StravaService();
