import { collectDefaultMetrics, Counter, Gauge, Histogram, register } from 'prom-client';

import config from '../config.ts';

// Every name starts with c2corg_tracking_: the Grafana Alloy agent keeps the c2corg_* metrics only. Labels have a few
// values each (no URL, id or user agent): the series of Grafana Cloud are counted.
const PREFIX = 'c2corg_tracking_';

register.setDefaultLabels({ service: 'c2c_tracking' });

// process and Node.js metrics (CPU, memory, event loop, GC)
if (config.get('env') !== 'test') {
  collectDefaultMetrics({ prefix: PREFIX });
}

// --- HTTP

// by route pattern, 'unmatched' when no route matched (src/app.ts)
export const promHttpRequestDuration = new Histogram({
  name: `${PREFIX}http_request_duration_seconds`,
  help: 'Duration of the HTTP requests, by route pattern',
  labelNames: ['method', 'route'] as const,
  // a webhook answers in ms, an activity import (vendor API, then FIT parsing) takes seconds
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

export const promUnhandledErrorsCounter = new Counter({
  name: `${PREFIX}unhandled_errors_total`,
  help: 'Errors answered with a 500 by the error handler',
});

// --- vendors

// status: the HTTP status of the vendor answer, or the network error code (ETIMEDOUT, ECONNREFUSED...) without one
export const promApiErrorsCounter = new Counter({
  name: `${PREFIX}vendor_api_errors_total`,
  help: 'Failed calls to the vendor APIs, by vendor and status',
  labelNames: ['vendor', 'status'] as const,
});

export const promWebhookCounter = new Counter({
  name: `${PREFIX}webhooks_total`,
  help: 'Webhook events processed, by vendor, subject and event',
  labelNames: ['vendor', 'subject', 'event'] as const,
});

export const promWebhookErrorsCounter = new Counter({
  name: `${PREFIX}webhook_errors_total`,
  help: 'Webhook events not processed, by vendor and cause',
  labelNames: ['vendor', 'cause'] as const,
});

export const promTokenRenewalErrorsCounter = new Counter({
  name: `${PREFIX}token_renewal_errors_total`,
  help: 'Failed renewals of a vendor access token, by vendor',
  labelNames: ['vendor'] as const,
});

// --- service

new Gauge({
  name: `${PREFIX}service_info`,
  help: 'Version and environment of the service',
  labelNames: ['version', 'env'] as const,
})
  .labels(config.get('version'), config.get('env'))
  .set(1);
