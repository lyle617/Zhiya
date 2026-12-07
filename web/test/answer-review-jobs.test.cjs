const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { startWebServer } = require('../server.cjs');
const { chatStream } = require('./pi-sse.cjs');

test('AI review jobs deduplicate across sessions and keep a separate recoverable draft', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-review-jobs-'));
  const password = 'test-strong-123';
  let server, finishModel, calls = 0;
  let gate;
  const blockModel = () => { gate = new Promise(resolve => { finishModel = resolve; }); };
  blockModel();
  const options = {
    dataDir, host: '127.0.0.1', port: 0, registration: true,
    pdf: { close: async () => {} },
    sub2apiBaseUrl: 'https://gateway.example.test/v1', sub2apiApiKey: 'fixture',
    sub2apiReviewVerifierModel: '', sub2apiReviewVerifierApiKey: '',
    fetchImpl: async () => {
      calls++;
      await gate;
      return chatStream(JSON.stringify({ questions: [{ questionNo: '1', result: '正确', studentAnswer: '4', correctAnswer: '4' }] }));
    }
  };
  const endpoint = '/api/answer-review-jobs';
  const post = (route, input, session) => fetch(server.url + route, { method: 'POST', headers: {
    origin: server.url, 'content-type': 'application/json', ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrf } : {})
  }, body: JSON.stringify(input) });
  const login = async username => {
    const response = await post('/api/login', { username, password });
    assert.equal(response.status, 200);
    return { cookie: response.headers.get('set-cookie').split(';')[0], ...await response.json() };
  };
  const register = async username => {
    const response = await post('/api/register', { username, password, name: '合成家长', familyName: '合成家庭' });
    assert.equal(response.status, 201);
    return login(username);
  };
  const rpc = async (session, channel, args, expected = {}) => {
    const response = await post('/api/rpc', { channel, args, generation: session.generation, expected }, session);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data.result;
  };
  const poll = (session, answerId) => fetch(server.url + endpoint + '?' + new URLSearchParams({ answerId, generation: session.generation }), {
    headers: { cookie: session.cookie }
  });
  try {
    server = await startWebServer(options);
    const owner = await register('review.jobs'), peer = await login('review.jobs'), other = await register('review.jobs.other');
    const ownerSession = await (await fetch(server.url + '/api/session', { headers: { cookie: owner.cookie } })).json();
    const childSetup = await post('/api/members', { action: 'create', username: 'review.jobs.child', password, name: '合成孩子', role: 'child', studentId: ownerSession.studentId }, owner);
    assert.equal(childSetup.status, 201);
    const child = await login('review.jobs.child');
    const { post: answer } = await rpc(owner, 'answers:create', [{ title: '合成作答', images: [{ mime: 'image/png', base64: 'cGFnZQ==' }] }]);
    const input = { answerId: answer.id, snapshot: answer._snapshot, requestId: randomUUID() };
    const joinedRequestId = randomUUID();
    const [first, repeated] = await Promise.all([
      post(endpoint, { ...input, generation: owner.generation }, owner),
      post(endpoint, { ...input, requestId: joinedRequestId, generation: peer.generation }, peer)
    ]);
    assert.equal(first.status, 202);
    assert.equal(repeated.status, 202);
    const job = (await first.json()).job;
    assert.equal((await repeated.json()).job.id, job.id);
    assert.equal((await poll(other, answer.id)).status, 404);
    assert.equal((await poll(child, answer.id)).status, 403);
    assert.equal((await (await poll(peer, answer.id)).json()).job.state, 'pending');
    finishModel();
    let result;
    for (let i = 0; i < 150; i++) {
      result = await (await poll(peer, answer.id)).json();
      if (result.job?.state !== 'pending') break;
      await delay(25);
    }
    assert.equal(result.job?.state, 'complete', JSON.stringify(result));
    assert.equal(result.draft.review[0].correctAnswer, '4');
    assert.equal(calls, 1);
    assert.deepEqual((await rpc(owner, 'answers:get', [answer.id])).review, []);
    const renamed = await rpc(owner, 'answers:rename', [answer.id, '改名后的合成作答'], { ['answers:' + answer.id]: answer._snapshot });
    assert.equal(renamed.title, '改名后的合成作答');
    const afterRename = await (await poll(peer, answer.id)).json();
    assert.equal(afterRename.answerSnapshot, renamed._snapshot);
    assert.equal(afterRename.job?.id, job.id);
    assert.deepEqual(afterRename.draft, result.draft);
    const statuses = session => fetch(server.url + '/api/answer-review-statuses?' + new URLSearchParams({ids:answer.id,generation:session.generation}),
      {headers:{cookie:session.cookie}});
    assert.deepEqual(await (await statuses(owner)).json(), {[answer.id]:'complete'});
    assert.deepEqual(await (await statuses(other)).json(), {});
    assert.equal((await statuses(child)).status, 403);
    const backup = await rpc(owner, 'backup:create', []);
    const backupResponse = await fetch(server.url + backup.download, { headers: { cookie: owner.cookie } });
    assert.equal(backupResponse.status, 200);
    const backupBytes = Buffer.from(await backupResponse.arrayBuffer());
    await server.close(); server = null;
    server = await startWebServer(options);
    const recovered = await (await poll(peer, answer.id)).json();
    assert.deepEqual(recovered.draft, result.draft);
    assert.equal(recovered.job.id, job.id);
    assert.equal((await (await post(endpoint, { ...input, snapshot:renamed._snapshot, generation: peer.generation }, peer)).json()).job.id, job.id);
    assert.equal((await (await post(endpoint, { ...input, snapshot:renamed._snapshot, requestId: joinedRequestId, generation: peer.generation }, peer)).json()).job.id, job.id);

    const saved = await rpc(owner, 'answers:save-review', [answer.id, [{ questionNo: '1', result: '待核对', studentAnswer: '需人工检查' }], false], { ['answers:' + answer.id]: renamed._snapshot });
    assert.equal(saved.review[0].studentAnswer, '需人工检查');
    const updated = await (await poll(peer, answer.id)).json();
    assert.equal(updated.draft, null);
    assert.equal(updated.answerSnapshot, saved._snapshot);
    assert.equal((await post(endpoint, { ...input, generation: peer.generation }, peer)).status, 409);

    const { post: original } = await rpc(owner, 'posts:create', [{ title: '合成原卷', images: [{ mime: 'image/png', base64: 'cGFnZTI=' }] }]);
    const attached = await rpc(owner, 'answers:link-post', [answer.id, original.id], { ['answers:' + answer.id]: saved._snapshot });
    blockModel();
    const staleRequestId = randomUUID();
    const staleResponse = await post(endpoint, { ...input, requestId: staleRequestId, snapshot: attached._snapshot, generation: owner.generation }, owner);
    assert.equal(staleResponse.status, 202);
    for (let i = 0; calls < 2 && i < 100; i++) await delay(25);
    assert.equal(calls, 2);
    await rpc(owner, 'posts:rotate-page', [original.id, original.pageOrder[0], 90], { ['posts:' + original.id]: original._snapshot });
    finishModel();
    const stale = await (await poll(peer, answer.id)).json();
    assert.equal(stale.job, null);
    assert.equal(stale.draft, null);
    assert.equal((await rpc(peer, 'answers:get', [answer.id])).review[0].studentAnswer, '需人工检查');
    assert.equal((await post(endpoint, { ...input, requestId: staleRequestId, snapshot: attached._snapshot, generation: owner.generation }, owner)).status, 409);
    await rpc(owner, 'backup:restore', [{ confirmed: true, base64: backupBytes.toString('base64') }]);
    assert.equal((await poll(owner, answer.id)).status, 409);
    const restoredOwner = await login('review.jobs');
    const restored = await (await poll(restoredOwner, answer.id)).json();
    assert.equal(restored.job?.state, 'complete');
    assert.deepEqual(restored.draft, result.draft);
    assert.deepEqual((await rpc(restoredOwner, 'answers:get', [answer.id])).review, []);
  } finally {
    finishModel();
    await server?.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
