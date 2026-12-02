import { EventEmitter } from 'node:events';

import type { Request, RequestHandler, Response } from 'express';
import { sign } from 'jsonwebtoken';
import {
  createRequest,
  createResponse,
  type MockRequest,
  type MockResponse,
  type RequestOptions,
} from 'node-mocks-http';
import CustomStrategy from 'passport-custom';
import type { Test } from 'supertest';

import { ExternalApiError } from '../src/errors.ts';
import { HttpError, type HttpResponse } from '../src/helpers/http.ts';

export const AuthenticatedUserStrategy = (userId?: number): CustomStrategy =>
  new CustomStrategy((_req: Request, callback: CustomStrategy.VerifiedCallback) => {
    if (userId) {
      callback(null, { id: userId, apiUserId: userId });
    } else {
      callback(null, false);
    }
  });

export const generateC2cValidToken = (id: number): string => {
  return sign({}, process.env['JWT_SECRET_KEY']!, { expiresIn: '1m', subject: id.toString() });
};

export const authenticated = (request: Test, c2cId: number): Test =>
  request.set('Authorization', `JWT token="${generateC2cValidToken(c2cId)}"`);

// A token of the second API (JWT_SECRET_KEY_EXTRA), for its user `apiUserId`
export const authenticatedExtra = (request: Test, apiUserId: number): Test =>
  request.set(
    'Authorization',
    `JWT token="${sign({}, process.env['JWT_SECRET_KEY_EXTRA']!, { expiresIn: '1m', subject: apiUserId.toString() })}"`,
  );

export type MiddlewareResult = {
  req: MockRequest<Request>;
  res: MockResponse<Response>;
  // whether the middleware passed the request on (`next`), and with which error
  next: boolean;
  error?: unknown;
};

// Runs a middleware on a mocked request, until it calls `next` or ends the response
export const runMiddleware = (handler: RequestHandler, options: RequestOptions = {}): Promise<MiddlewareResult> =>
  new Promise((resolve) => {
    const req = createRequest<Request>(options);
    const res = createResponse<Response>({ eventEmitter: EventEmitter });
    res.on('end', () => resolve({ req, res, next: false }));
    void handler(req, res, (error?: unknown) => resolve({ req, res, next: true, error }));
  });

// A successful response of the mocked HTTP client
export const respond = <T>(data?: T): HttpResponse<T | undefined> => ({ status: 200, data });

/** The error a vendor API client throws when the vendor answers `status` (no status: the vendor did not answer) */
export const vendorError = (status?: number): ExternalApiError =>
  new ExternalApiError(
    'failed',
    new HttpError('failed', { method: 'GET', url: 'https://vendor' }, status ? { status } : { code: 'ETIMEDOUT' }),
  );
