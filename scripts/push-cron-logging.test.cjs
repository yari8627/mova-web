const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loader } = require('./push-test-fixture.cjs');

function harness({ pilotGate = 'true', pilot = 'synthetic', send = 'false', config = true, failure } = {}) {
  const logs = [], calls = [];
  const env = { NAMI_PUSH_AUTOMATIC_PILOT_ENABLED: pilotGate, NAMI_PUSH_PILOT_USER_ID: pilot, NAMI_PUSH_SEND_ENABLED: send };
  const response = (value, status = 200) => Response.json(value, { status });
  const load = loader({
    [path.resolve('lib/push-server')]: {
      authorizePushCron: request => { if (!request.headers.has('authorization')) throw new Policy.PushError(401, 'denied'); },
      pushConfig: () => config ? {} : null,
      pushResponse: response,
      pushFailure: e => e instanceof Policy.PushError ? response({ error: e.message }, e.status) : response({ error: 'unavailable' }, 503),
    },
    [path.resolve('lib/prisma')]: { prisma: new Proxy({}, { get() { throw Error('database must not be reached'); } }) },
    [path.resolve('lib/push-delivery')]: { deliverPush: () => { throw Error('delivery must not be reached'); } },
    ...(failure ? { [path.resolve('lib/push-scheduler')]: { runPushScheduler: async (...args) => { calls.push(args); throw failure; } } } : {}),
  }, { process: { env }, console: { info: (...args) => logs.push(args) } });
  const Policy = load('lib/push-policy.ts');
  return { logs, calls, route: load('app/api/cron/push/route.ts') };
}
const request = (query = '', authenticated = true) => new Request('https://nami.test/api/cron/push' + query, { headers: authenticated ? { authorization: 'synthetic' } : {} });

test('pilot gate OFF or missing ID logs only PILOT_GATE_BLOCKED and preserves 503', async () => {
  for (const options of [{ pilotGate: 'false' }, { pilot: '' }]) {
    const h = harness(options), result = await h.route.GET(request());
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), { error: 'Collaudo automatico pilota non abilitato.' });
    assert.deepEqual(h.logs, [['PILOT_GATE_BLOCKED']]);
  }
});
test('SEND OFF with valid config logs only SEND_DISABLED before database or delivery', async () => {
  const h = harness(), result = await h.route.GET(request());
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { error: 'Invio push non abilitato.' });
  assert.deepEqual(h.logs, [['SEND_DISABLED']]);
});
test('missing config including dry-run is OTHER_503, not SEND_DISABLED', async () => {
  for (const query of ['', '?dryRun=true']) {
    const h = harness({ config: false }), result = await h.route.GET(request(query));
    assert.equal(result.status, 503);
    assert.deepEqual(h.logs, [['OTHER_503']]);
  }
});
test('unknown errors log only OTHER_503 without error contents', async () => {
  const h = harness({ failure: Error('sensitive synthetic content') });
  const result = await h.route.GET(request('?dryRun=true'));
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { error: 'unavailable' });
  assert.deepEqual(h.logs, [['OTHER_503']]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][1], true);
});
test('unauthorized and invalid requests retain status with no diagnostic log or scheduler', async () => {
  const h = harness({ failure: Error('must not run') });
  assert.equal((await h.route.GET(request('', false))).status, 401);
  assert.equal((await h.route.GET(request('?dryRun=false'))).status, 400);
  assert.deepEqual(h.logs, []);
  assert.equal(h.calls.length, 0);
});
