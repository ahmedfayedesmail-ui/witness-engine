import { TargetGrantAuthorityError } from './service.js';

// Node request handler for the target-grant Authority. NOT DEPLOYED: nothing under api/
// mounts it, and exposing it requires a separate, explicit owner approval.
export const MAX_REQUEST_BYTES = 16 * 1024;

function send(res, status, payload) {
  res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] || ''))) {
    throw new TargetGrantAuthorityError('CONTENT_TYPE_INVALID', 'Requests must use Content-Type: application/json.', 415);
  }
  let raw = '';
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new TargetGrantAuthorityError('BODY_TOO_LARGE', 'Request body too large.', 413);
    raw += chunk;
  }
  try {
    const body = raw ? JSON.parse(raw) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw new TargetGrantAuthorityError('BODY_INVALID', 'Request body must be a JSON object.', 400);
  }
}

export function createTargetGrantHttpHandler(authority) {
  return async function handle(req, res) {
    try {
      const path = new URL(req.url, 'http://authority.invalid').pathname;
      if (req.method !== 'POST' || !['/v1/target-grants/challenges', '/v1/target-grants'].includes(path)) {
        send(res, 404, {error: 'NOT_FOUND'});
        return;
      }
      const body = await readJson(req);
      const authorization = req.headers.authorization;
      if (path === '/v1/target-grants/challenges') {
        send(res, 201, await authority.createChallenge({authorization, url: body.url, method: body.method}));
      } else {
        send(res, 201, {grant: await authority.issueGrant({authorization, challengeId: body.challengeId, ttlHours: body.ttlHours, scopes: body.scopes})});
      }
    } catch (error) {
      if (error instanceof TargetGrantAuthorityError) send(res, error.status || 400, {error: error.code, message: error.message});
      else send(res, 500, {error: 'INTERNAL'});
    }
  };
}
