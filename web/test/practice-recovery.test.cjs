const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {TrainingStore} = require('../core/training-store.cjs');
const {deriveQuality, practiceContentHash, renderPracticeCandidate, RULE_VERSION} = require('../core/practice-checks.cjs');
const {buildPracticeContext, hash} = require('../core/practice-context.cjs');
const taxonomy = require('../core/taxonomy.cjs');

test('editing a structured item rebuilds its figure and answer and preserves untouched evidence', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-practice-recovery-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const store = new TrainingStore(directory);
  const studentId = randomUUID();
  const context = await buildPracticeContext({topicId:'cnm_p010',count:3,questionTypes:['calculation']}, {studentId,taxonomy});
  const questions = [2,3,4].map(initial=>renderPracticeCandidate({criterionIndexes:[0],questionType:'calculation',answer:String(initial+1),
    mathSpec:{kind:'add',initial,steps:[{op:'+',value:1}],representation:'visual'}},context));
  const items = questions.map(q => ({itemId:q.itemId,contentHash:practiceContentHash(q),
    checks:[{name:'independent',status:'pass'},{name:'reading_load',status:'unknown'}],
    manualReview:{notes:[{checkName:'reading_load',basis:'已读题'}]}}));
  const quality = deriveQuality(items,{contentHash:hash(items.map(({itemId,contentHash})=>({itemId,contentHash}))),contextHash:context.contextHash,
    ruleVersion:RULE_VERSION,group:{status:'pass',reason:'通过'}});
  const draft = await store.createChecked({context,quality,topic:context.topic.name,questions,studentId,requestedCount:3});
  const input = draft.questions.map((q,i)=>i ? q : {...q,structuredEdit:{initial:6,steps:[{op:'+',value:2}],representation:'symbolic'}});
  const updated = await store.update(draft.id,input);
  assert.equal(updated.questions[0].answer,'8');
  assert.match(updated.questions[0].prompt,/6 \+ 2/);
  assert.equal(updated.questions[0].figure,undefined);
  assert.deepEqual(updated.questions.slice(1),draft.questions.slice(1));
  assert.deepEqual(updated.quality.items.slice(1),draft.quality.items.slice(1));
  assert.ok(updated.quality.items[0].checks.some(check=>check.name==='independent'&&check.status==='unknown'));
  assert.equal((await store.canPublish(updated)).allowed,false);
});
