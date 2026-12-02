import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';

import { pinoHttp } from 'pino-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { http, type HttpError } from '../../../src/helpers/http.ts';
import { createLogger, serializeRequest } from '../../../src/helpers/logger.ts';

const SECRETS = ['client-secret-value', 'refresh-token-value', 'basic-password', 'bearer-token-value', 'body-secret'];

// An API that refuses every request
const server: Server = createServer((_req, res) => {
  res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'Authorization Error' }));
});
let url: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}/oauth/token`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

// A failed call with a secret in each part of the request
const failedCall = (): Promise<HttpError> =>
  http
    .post(
      `${url}?client_secret=client-secret-value`,
      { client_id: 1, client_secret: 'body-secret' },
      {
        params: { refresh_token: 'refresh-token-value' },
        auth: { username: 'client-id', password: 'basic-password' },
        headers: { 'X-Token': 'Bearer bearer-token-value' },
      },
    )
    .then(
      () => {
        throw new Error('the call should fail');
      },
      (error: unknown) => error as HttpError,
    );

// Logs with a logger writing into a string
const logged = (write: (log: ReturnType<typeof createLogger>) => void): string => {
  let output = '';
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      output += chunk.toString();
      callback();
    },
  });
  write(createLogger(destination));
  return output;
};

describe('logger', () => {
  it.each([
    ['as the object', (log: ReturnType<typeof createLogger>, error: HttpError): void => log.warn(error)],
    ['under err', (log: ReturnType<typeof createLogger>, error: HttpError): void => log.warn({ err: error }, 'failed')],
  ])('keeps the secrets of a failed API call out of the logs, when logged %s', async (_label, write) => {
    const error = await failedCall();
    const output = logged((log) => write(log, error));

    for (const secret of SECRETS) {
      expect(output).not.toContain(secret);
    }
    expect(JSON.parse(output)).toMatchObject({
      err: {
        type: 'HttpError',
        message: 'Request failed with status code 401',
        code: 'ERR_BAD_REQUEST',
        method: 'POST',
        url,
        status: 401,
        response: { message: 'Authorization Error' },
      },
    });
  });

  it('hides the credentials in the request logs', () => {
    const output = logged((log) =>
      log.info(
        {
          req: { method: 'GET', headers: { authorization: 'Bearer jwt-value', cookie: 'session=cookie-value' } },
          res: { statusCode: 200, headers: { 'set-cookie': 'session=set-cookie-value' } },
        },
        'request completed',
      ),
    );

    for (const secret of ['jwt-value', 'cookie-value', 'set-cookie-value']) {
      expect(output).not.toContain(secret);
    }
    expect(JSON.parse(output)).toMatchObject({
      req: { method: 'GET', headers: { authorization: '[Redacted]', cookie: '[Redacted]' } },
      res: { statusCode: 200, headers: { 'set-cookie': '[Redacted]' } },
    });
  });

  it('hides the webhook credentials, OAuth codes and verify tokens of the requests', async () => {
    let output = '';
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback): void {
        output += chunk.toString();
        callback();
      },
    });
    // as app.ts logs the requests; express parses the query
    const requestLogs = pinoHttp({ logger: createLogger(destination), serializers: { req: serializeRequest } });
    const app = createServer((req, res) => {
      Object.assign(req, { query: Object.fromEntries(new URL(req.url ?? '', 'http://localhost').searchParams) });
      requestLogs(req, res);
      res.end();
    });
    await new Promise<void>((resolve) => app.listen(0, resolve));
    try {
      const { port } = app.address() as AddressInfo;
      await fetch(
        `http://localhost:${port}/coros/webhook?code=oauth-code-value&hub.verify_token=verify-token-value&lang=fr`,
        {
          headers: { client: 'coros-client-value', secret: 'coros-secret-value' },
        },
      );
    } finally {
      app.closeAllConnections();
      app.close();
    }

    for (const secret of ['oauth-code-value', 'verify-token-value', 'coros-client-value', 'coros-secret-value']) {
      expect(output).not.toContain(secret);
    }
    expect(JSON.parse(output)).toMatchObject({
      req: {
        url: '/coros/webhook',
        query: { code: '[Redacted]', 'hub.verify_token': '[Redacted]', lang: 'fr' },
        headers: { client: '[Redacted]', secret: '[Redacted]' },
      },
    });
  });

  it('still logs other errors with their stack', () => {
    const output = logged((log) => log.warn(new Error('boom')));

    expect(JSON.parse(output)).toMatchObject({
      err: { type: 'Error', message: 'boom', stack: expect.any(String) as unknown },
    });
  });
});
