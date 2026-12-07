const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { TenantRegistry } = require('../lib/tenant.cjs');
const { buildPracticeContext } = require('../core/practice-context.cjs');
const { renderPracticeCandidate } = require('../core/practice-checks.cjs');
const { prepareCheckedPractice } = require('../core/ai-practice-service.cjs');
const { practiceAudit } = require('../scripts/pi-fixture.cjs');
const taxonomy = require('../core/taxonomy.cjs');
const { chatStream } = require('./pi-sse.cjs');

const addition = (initial, { criteria = 0, type = 'calculation' } = {}) => ({
  criterionIndexes: [criteria], questionType: type, answer: String(initial + 1),
  mathSpec: {kind: 'add', initial, steps: [{op: '+', value: 1}], representation: 'symbolic'}
});
const fixtureAudit = (items, causeIndex = []) => {
  const review = practiceAudit(items, causeIndex);
  for (const [index, item] of items.entries()) {
    if (!review.items[index].questionType) review.items[index].questionType = 'calculation';
  }
  return review;
};
const solveAddition = item => {
  const found = item.prompt.match(/(\d+) \+ (\d+)/);
  return {itemId: item.itemId, answer: item.choices?.length ? 'A' : String(Number(found?.[1]) + Number(found?.[2])), ambiguous: false};
};

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-practice-recovery-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const registry = new TenantRegistry({root, key: randomBytes(32), accounts: {hasChild: () => false}, pdf: {}});
  const tenant = await registry.get(randomUUID());
  const session = {id: randomUUID(), userId: randomUUID(), tenantId: tenant.id, studentId: tenant.initialStudentId, role: 'parent', generation: 0};
  const execute = (channel, args, extra = {}) => tenant.execute(channel, args, {...session, ...extra});
  const recovery = (record, fill, extra, request) => execute('training:recover-draft', [{trainingId: record.id, snapshot: record._snapshot, fill, request}], extra);
  const requests = [];
  tenant.credentials = async () => ({baseUrl: 'http://127.0.0.1/v1', model: 'gpt-6.1-sol', apiKey: 'synthetic-key', allowInsecureHttp: true,
    fetchImpl: async (_url, options) => {
      const message = JSON.parse(options.body).messages[0].content;
      const prompt = typeof message === 'string' ? message : message[0].text;
      requests.push(prompt);
      if (prompt.startsWith('独立解答')) {
        const rows = JSON.parse(prompt.slice(prompt.lastIndexOf('\n题目：') + '\n题目：'.length));
        const ids = JSON.parse(prompt.split('本次解题 ID：')[1].split('\n')[0]);
        const items = rows.filter(row => ids.includes(row.itemId));
        return chatStream(JSON.stringify({...fixtureAudit(items), solutions: items.map(solveAddition)}));
      }
      if (prompt.startsWith('验收即将给学生使用')) {
        const items = JSON.parse(prompt.slice(prompt.lastIndexOf('\n验收题目：') + '\n验收题目：'.length));
        return chatStream(JSON.stringify(fixtureAudit(items)));
      }
      assert.match(prompt, /恰好 1 道练习/);
      return chatStream(JSON.stringify({questions: [addition(6)]}));
    }});
  return {tenant, session, execute, recovery, requests};
}

async function seedDraft({tenant, session}, candidates, {failed = [], groupFlagged = [], manual = false, causes = []} = {}) {
  const questionTypes = [...new Set(candidates.map(q => q.questionType))];
  const context = await buildPracticeContext({topicId: 'cnm_p010', mode: 'ai', count: candidates.length,
    questionTypes, presentation: 'symbolic', causeRefs: causes}, {
    taxonomy, studentId: session.studentId, resolveCause: ref => tenant.rawAnswers.causeEvidence(ref.answerId, ref.questionNo)
  });
  const questions = candidates.map(candidate => renderPracticeCandidate(candidate, context));
  const prepared = await prepareCheckedPractice({context, questions}, {complete: async ({items}) => ({text: JSON.stringify({
    ...fixtureAudit(items, context.causes.map((_, causeIndex) => ({causeIndex}))), solutions: items.map(solveAddition)
  })})});
  assert.ok(prepared.quality.items.every(item => !item.checks.some(check => check.status === 'fail')));
  if (manual) {
    const item = prepared.quality.items[0];
    assert.ok(item.checks.some(check => check.name === 'learning_goal' && check.status === 'unknown'));
    item.manualReview = {checkedBy: session.userId, checkedAt: new Date().toISOString(),
      notes: [{checkName: 'learning_goal', conclusion: 'confirmed', basis: '我核对了该题与当前掌握目标。'}]};
  }
  for (const index of failed) {
    prepared.quality.items[index].checks.push({name: 'parent_issue', status: 'fail', scope: '需更换的原题', reason: '样例题退回'});
    prepared.quality.items[index].state = 'blocked';
    prepared.quality.state = 'blocked';
  }
  if (groupFlagged.length) {
    prepared.quality.group.status = 'fail';
    prepared.quality.group.reviseItemIds = groupFlagged.map(index => questions[index].itemId);
    prepared.quality.state = 'blocked';
  }
  if (causes.length) prepared.quality.group.causeCoverage[0].itemIds = [questions.at(-1).itemId];
  return tenant.rawTrainings.createChecked({...prepared, studentId: session.studentId});
}

test('a parent recovers a reduced draft with the three original passing questions', async t => {
  const f = await fixture(t);
  const original = await seedDraft(f, [addition(1, {criteria: 1}), addition(2), addition(3), addition(4)], {failed: [3], manual: true});
  await assert.rejects(f.recovery(original, false, {role: 'child'}), {status: 403});
  await assert.rejects(f.recovery({...original, _snapshot: 'stale'}, false), {status: 409});
  const recovered = await f.recovery(original, false);
  assert.notEqual(recovered.id, original.id);
  assert.equal(recovered.revisionOf, original.id);
  assert.equal(recovered.requestedCount, 3);
  assert.equal(recovered.quality.group.status, 'pass');
  assert.deepEqual(recovered.questions, original.questions.slice(0, 3));
  assert.deepEqual(recovered.quality.items[0].manualReview, original.quality.items[0].manualReview);
  assert.equal(f.requests.filter(prompt => prompt.startsWith('独立解答')).length, 0);
  assert.equal((await f.tenant.rawTrainings.get(original.id)).quality.state, 'blocked');
  const published = await f.execute('training:set-status', [recovered.id, 'approved'], {expected: {['training:' + recovered.id]: recovered._snapshot}});
  assert.equal(published.status, 'approved');
});

test('concurrent and subsequent recovery requests return the same draft', async t => {
  const f = await fixture(t);
  const original = await seedDraft(f, [1, 2, 3, 4].map(n => addition(n)), {failed: [3]});
  const [first, second] = await Promise.all([f.recovery(original, false), f.recovery(original, false)]);
  const replay = await f.recovery(original, false);
  assert.equal(second.id, first.id);
  assert.equal(replay.id, first.id);
  assert.equal((await f.tenant.rawTrainings.list()).filter(draft => draft.revisionOf === original.id).length, 1);
});

test('reduction leaves out questions named in a failed group review', async t => {
  const f = await fixture(t);
  const original = await seedDraft(f, [1, 2, 3, 4].map(n => addition(n)), {groupFlagged: [3]});
  assert.ok(original.quality.items[3].checks.every(check => check.status !== 'fail'));
  const recovered = await f.recovery(original, false);
  assert.deepEqual(recovered.questions, original.questions.slice(0, 3));
});

test('reducing a draft rejects a shortage, an unmet requested type and lost verified cause coverage', async t => {
  const f = await fixture(t);
  const shortage = await seedDraft(f, [1, 2, 3].map(n => addition(n)), {failed: [2]});
  await assert.rejects(f.recovery(shortage, false), /不足三道/);
  const choice = {criterionIndexes: [0], questionType: 'choice', prompt: '哪一个是 1 + 4 的得数？', answer: 'A', choices: [{key: 'A', text: '5'}, {key: 'B', text: '6'}]};
  const wrongType = await seedDraft(f, [...[1, 2, 3].map(n => addition(n)), choice], {failed: [3]});
  await assert.rejects(f.recovery(wrongType, false), /缺少已选题型/);

  const image = {mime: 'image/png', base64: Buffer.from('synthetic image').toString('base64'), width: 2, height: 2};
  const created = await f.execute('answers:create', [{title: '验证错因', subject: '数学', images: [image]}]);
  const answerId = created.post.id;
  const reviewed = await f.execute('answers:save-review', [answerId, [{questionNo: '1', result: '错误', errorType: '计算', knowledgePoints: ['10以内加法'],
    studentAnswer: '4', correctAnswer: '3', solutionSummary: '1+2=3', topicRefs: [{topicId: 'cnm_p010', sourceVersion: taxonomy.version, status: 'confirmed'}]}], true],
    {expected: {['answers:' + answerId]: created.post._snapshot}});
  const confirmed = await f.execute('learning:confirm-cause', [{answerId, questionNo: '1', reviewRevision: reviewed.reviewRevision,
    errorType: '计算', note: '把两个数量合并时多算了一个', legacyReadableChecked: true, legacyReferenceChecked: true}],
    {expected: {['answers:' + answerId]: reviewed._snapshot}});
  const missedCause = await seedDraft(f, [1, 2, 3, 4].map(n => addition(n)), {failed: [3], causes: [{answerId, questionNo: '1', reviewRevision: confirmed.reviewRevision}]});
  await assert.rejects(f.recovery(missedCause, false), /缺少已确认错因的覆盖/);
  assert.equal(f.requests.length, 0);
});

test('filling a draft keeps unchanged questions and their manual evidence', async t => {
  const f = await fixture(t);
  const original = await seedDraft(f, [addition(1, {criteria: 1}), addition(2), addition(3), addition(4)], {manual: true, failed: [3]});
  const recovered = await f.recovery(original, true);
  assert.deepEqual(recovered.questions.slice(0, 3), original.questions.slice(0, 3));
  assert.deepEqual(recovered.quality.items[0].manualReview, original.quality.items[0].manualReview);
  assert.equal(recovered.questions.length, 4);
  assert.match(recovered.questions[3].prompt, /6 \+ 1/);
  assert.equal(f.requests.filter(prompt => prompt.includes('恰好 1 道练习')).length, 1);
  assert.equal((await f.tenant.rawTrainings.get(original.id)).quality.state, 'blocked');
});

test('changing the requested count keeps the compatible questions and fills just the gap', async t => {
  const f = await fixture(t);
  const original = await seedDraft(f, [1, 2, 3, 4, 5].map(n => addition(n)), {failed: [3, 4]});
  const recovered = await f.recovery(original, true, {}, {...original.context.request, count: 4});
  assert.equal(recovered.requestedCount, 4);
  assert.deepEqual(recovered.questions.slice(0, 3), original.questions.slice(0, 3));
  assert.equal(f.requests.filter(prompt => prompt.includes('恰好 1 道练习')).length, 1);
});
