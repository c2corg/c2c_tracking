import validator from 'validator';
import { z } from 'zod';

import config from '../../config.ts';
import { knownActivityType } from '../../helpers/activity-type.ts';
import { handleExternalApiError } from '../../helpers/error.ts';
import { http, isHttpError } from '../../helpers/http.ts';

// Activity and athlete IDs become 64-bit from 2027-06-01: `id` may then lose precision as a JS number,
// `id_str` carries the exact value. `id` is used only when `id_str` is missing and `id` is still exact.
const StravaIdFields = {
  id: z.number().positive().refine(Number.isInteger),
  id_str: z
    .string()
    .regex(/^[1-9]\d*$/)
    .optional(),
};

function canonicalId({ id, id_str }: { id: number; id_str?: string | undefined }, ctx: z.RefinementCtx): string {
  if (id_str !== undefined) {
    return id_str;
  }
  if (!Number.isSafeInteger(id)) {
    ctx.addIssue({ code: 'custom', message: 'id_str is required when id is not a safe integer', path: ['id_str'] });
    return z.NEVER;
  }
  return id.toString();
}

export const Athlete = z
  .object({
    ...StravaIdFields,
  })
  .transform((athlete, ctx) => ({ id: canonicalId(athlete, ctx) }));
export type Athlete = z.infer<typeof Athlete>;

export const StravaAuth = z.object({
  access_token: z.string().min(10).max(5000),
  refresh_token: z.string().min(10).max(5000),
  expires_at: z.number().int().positive(),
  expires_in: z.number().int().positive(),
  athlete: Athlete,
});
export type StravaAuth = z.infer<typeof StravaAuth>;

export const StravaRefreshAuth = StravaAuth.omit({ athlete: true });
export type StravaRefreshAuth = z.infer<typeof StravaRefreshAuth>;

// https://developers.strava.com/docs/reference/#api-models-SportType
const sportTypes = new Set([
  'AlpineSki',
  'BackcountrySki',
  'Badminton',
  'Basketball',
  'Canoeing',
  'Cricket',
  'Crossfit',
  'Dance',
  'EBikeRide',
  'Elliptical',
  'EMountainBikeRide',
  'Golf',
  'GravelRide',
  'Handcycle',
  'HighIntensityIntervalTraining',
  'Hike',
  'IceSkate',
  'InlineSkate',
  'Kayaking',
  'Kitesurf',
  'MountainBikeRide',
  'NordicSki',
  'Padel',
  'PhysicalTherapy',
  'Pickleball',
  'Pilates',
  'Racquetball',
  'Ride',
  'RockClimbing',
  'RollerSki',
  'Rowing',
  'Run',
  'Sail',
  'Skateboard',
  'Snowboard',
  'Snowshoe',
  'Soccer',
  'Squash',
  'StairStepper',
  'StandUpPaddling',
  'Surfing',
  'Swim',
  'TableTennis',
  'Tennis',
  'TrailRun',
  'Velomobile',
  'VirtualRide',
  'VirtualRow',
  'VirtualRun',
  'Volleyball',
  'Walk',
  'WeightTraining',
  'Wheelchair',
  'Windsurf',
  'Workout',
  'Yoga',
]);
export const SportType = z.preprocess((val) => knownActivityType('strava', String(val), sportTypes), z.string());
export type SportType = z.infer<typeof SportType>;

export const Activity = z
  .object({
    ...StravaIdFields,
    name: z.string(),
    device_name: z.string().min(1).nullable().optional(),
    sport_type: SportType,
    start_date: z.string().refine(validator.isISO8601, {
      message: 'String must be an ISO-8601 date',
    }),
    start_date_local: z.string().refine(validator.isISO8601, {
      message: 'String must be an ISO-8601 date',
    }),
    distance: z.number().nonnegative(), // in meters
    elapsed_time: z.number().int().nonnegative(), // in seconds
    total_elevation_gain: z.number().nonnegative(), // in meters
  })
  .transform(({ id, id_str, ...activity }, ctx) => ({ ...activity, id: canonicalId({ id, id_str }, ctx) }));
export type Activity = z.infer<typeof Activity>;

const ActivityStream = z.object({
  original_size: z.number().int().positive(),
  series_type: z.enum(['distance', 'time']),
  resolution: z.enum(['low', 'medium', 'high']),
});
type ActivityStream = z.infer<typeof ActivityStream>;

export const DistanceStream = ActivityStream.extend({
  data: z.array(z.number()),
});
export type DistanceStream = z.infer<typeof DistanceStream>;

export const TimeStream = ActivityStream.extend({
  data: z.array(z.number().int()),
});
export type TimeStream = z.infer<typeof TimeStream>;

export const LatLngStream = ActivityStream.extend({
  data: z.array(z.tuple([z.number(), z.number()])),
});
export type LatLngStream = z.infer<typeof LatLngStream>;

export const AltitudeStream = ActivityStream.extend({
  data: z.array(z.number()),
});
export type AltitudeStream = z.infer<typeof AltitudeStream>;

export const StreamSet = z.object({
  distance: DistanceStream.optional(),
  time: TimeStream.optional(),
  latlng: LatLngStream.optional(),
  altitude: AltitudeStream.optional(),
});

export type StreamSet = z.infer<typeof StreamSet>;

export const Subscription = z.object({
  id: z.number().int().positive(),
  application_id: z.number().int().positive(),
  callback_url: z.url(),
  created_at: z.string().refine(validator.isISO8601, {
    message: 'String must be an ISO-8601 date',
  }),
  updated_at: z.string().refine(validator.isISO8601, {
    message: 'String must be an ISO-8601 date',
  }),
});
export type Subscription = z.infer<typeof Subscription>;

export const WebhookSubscription = z.object({
  'hub.mode': z.literal('subscribe'),
  'hub.challenge': z.string().min(1).max(255),
  'hub.verify_token': z.string().min(1).max(255),
});
export type WebhookSubscription = z.infer<typeof WebhookSubscription>;

export const WebhookEvent = z.object({
  object_type: z.enum(['activity', 'athlete']),
  object_id: z.union([z.string().regex(/^[1-9]\d*$/), z.number().int().positive().refine(Number.isSafeInteger)]),
  aspect_type: z.enum(['create', 'update', 'delete']),
  updates: z.record(z.string(), z.string()).optional(),
  owner_id: z.union([z.string().regex(/^[1-9]\d*$/), z.number().int().positive().refine(Number.isSafeInteger)]),
  subscription_id: z.number().int().positive(),
  event_time: z.number().int().positive(),
});
export type WebhookEvent = z.infer<typeof WebhookEvent>;

export class StravaApi {
  private readonly baseUrl = 'https://www.strava.com/api/v3/';
  // oauth/revoke (unlike oauth/token) is not mirrored under /api/v3/ - it 404s there.
  private readonly oauthUrl = 'https://www.strava.com/oauth/';
  readonly #clientId: string;
  readonly #clientSecret: string;

  constructor() {
    this.#clientId = config.get('trackers.strava.clientId');
    this.#clientSecret = config.get('trackers.strava.clientSecret');
  }

  public async exchangeToken(code: string): Promise<StravaAuth> {
    try {
      const response = await http.post(`${this.baseUrl}oauth/token`, null, {
        params: {
          client_id: this.#clientId,
          client_secret: this.#clientSecret,
          code,
          grant_type: 'authorization_code',
        },
      });
      return StravaAuth.parse(response.data);
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava token exchange request', error);
    }
  }

  public async deauthorize(accessToken: string): Promise<void> {
    try {
      await http.post<void>(`${this.oauthUrl}revoke`, null, {
        params: { token: accessToken },
        auth: { username: this.#clientId, password: this.#clientSecret },
      });
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava deauthorize request', error);
    }
  }

  public async refreshAuth(refreshToken: string): Promise<StravaRefreshAuth> {
    try {
      const response = await http.post(`${this.baseUrl}oauth/token`, null, {
        params: {
          client_id: this.#clientId,
          client_secret: this.#clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        },
      });
      return StravaRefreshAuth.parse(response.data);
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava refresh token request', error);
    }
  }

  // the authenticated athlete: answers 401 once the athlete revoked the access
  public async getAthlete(accessToken: string): Promise<void> {
    try {
      await http.get(`${this.baseUrl}athlete`, { headers: { Authorization: `Bearer ${accessToken}` } });
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava getAthlete request', error);
    }
  }

  public async getAthleteActivities(accessToken: string): Promise<Activity[]> {
    try {
      const response = await http.get(`${this.baseUrl}athlete/activities`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      return z.array(Activity).parse(response.data);
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava getAthleteActivities request', error);
    }
  }

  public async getActivity(accessToken: string, id: string): Promise<Activity> {
    try {
      const response = await http.get(`${this.baseUrl}activities/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      return Activity.parse(response.data);
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava getActivity request', error);
    }
  }

  // undefined for an activity without GPS track (indoor, manual entry...): Strava answers 404
  public async getActivityStream(accessToken: string, id: string): Promise<StreamSet | undefined> {
    try {
      const response = await http.get(`${this.baseUrl}activities/${encodeURIComponent(id)}/streams`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        params: { keys: 'distance,time,latlng,altitude', key_by_type: true },
      });
      return StreamSet.parse(response.data);
    } catch (error: unknown) {
      if (isHttpError(error) && error.status === 404) {
        return undefined;
      }
      throw handleExternalApiError('strava', 'Error on Strava getActivityStream request', error);
    }
  }

  public async requestSubscriptionCreation(callbackUrl: string, verifyToken: string): Promise<number> {
    try {
      // Strava requires these params as HTTP form data (application/x-www-form-urlencoded), not JSON.
      // A URLSearchParams body is sent as a form, with its content type.
      const params = new URLSearchParams({
        client_id: this.#clientId,
        client_secret: this.#clientSecret,
        callback_url: callbackUrl,
        verify_token: verifyToken,
      });
      const response = await http.post(`${this.baseUrl}push_subscriptions`, params);
      return z.object({ id: z.number().int().positive() }).parse(response.data).id;
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava requestSubscriptionCreation request', error);
    }
  }

  public async getSubscriptions(): Promise<Subscription[]> {
    try {
      const response = await http.get(`${this.baseUrl}push_subscriptions`, {
        params: { client_id: this.#clientId, client_secret: this.#clientSecret },
      });
      return z.array(Subscription).parse(response.data);
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava getSubscriptions request', error);
    }
  }

  public async deleteSubscription(id: string): Promise<void> {
    try {
      await http.delete<void>(`${this.baseUrl}push_subscriptions/${id}`, {
        params: { client_id: this.#clientId, client_secret: this.#clientSecret },
      });
    } catch (error: unknown) {
      throw handleExternalApiError('strava', 'Error on Strava deleteSubscription request', error);
    }
  }
}

export const stravaApi = new StravaApi();
