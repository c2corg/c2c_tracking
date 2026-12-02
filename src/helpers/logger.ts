import { type DestinationStream, type Logger, pino } from 'pino';

import { isHttpError } from './http.ts';
import { currentRequestId } from './request-id.ts';

/*
 * The request of a failed API call holds secrets: client secrets and tokens in its parameters, body, headers and
 * basic auth. Its error (HttpError) keeps only what tells which call failed and why, and so does the log.
 */
export const serializeError = (error: unknown): unknown => {
  if (isHttpError(error)) {
    // the request headers, body and query string are not in the error
    return {
      type: 'HttpError',
      message: error.message,
      code: error.code,
      method: error.method,
      url: error.url,
      status: error.status,
      response: error.data,
    };
  }
  return error instanceof Error ? pino.stdSerializers.err(error) : error;
};

/*
 * The request logs of pino-http: the URL without its query string, which may hold an OAuth code or the Strava
 * subscription verify token. The query stays, parsed (`req.query`), with these values redacted.
 */
export const serializeRequest = <T extends { url?: string }>(req: T): T =>
  typeof req.url === 'string' ? { ...req, url: req.url.split('?')[0] } : req;

export const createLogger = (destination?: DestinationStream): Logger => {
  const options = {
    mixin(): object {
      return { requestId: currentRequestId() };
    },
    serializers: { err: serializeError },
    // the request logs of pino-http hold the headers: the user's camptocamp.org JWT and cookies, the Coros client and
    // secret of its webhook events; and the query: OAuth codes, the Strava subscription verify token
    redact: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers.client',
      'req.headers.secret',
      'res.headers["set-cookie"]',
      'req.query.code',
      'req.query["hub.verify_token"]',
    ],
  };
  return destination ? pino(options, destination) : pino(options);
};

const log = createLogger();

export default log;
