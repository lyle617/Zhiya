const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const taxonomy = require('../core/taxonomy.cjs');
const { LearningWorkspace } = require('../core/learning-workspace.cjs');

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-self-study-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  return {learning:new LearningWorkspace(directory, taxonomy), student:randomUUID()};
}

test('one saved question per topic, then rotate through verified questions before repeating', async t => {
  const {learning, student} = await fixture(t);
  const request = {selfStudy:true, topicIds:['cnm_p040']};
  const seen = [];
  for (let index=0; index<6; index++) {
    const current = await learning.start(student, request);
    assert.equal(current.limit, 1);
    assert.equal(current.selfStudy, true);
    assert.equal((await learning.start(student, request)).id, current.id);
    const {questionId, topicId} = (await learning.get(student, current.id)).question;
    assert.equal(topicId, 'cnm_p040');
    assert.notEqual(questionId, seen.at(-1));
    if (index<3) assert.ok(!seen.includes(questionId));
    seen.push(questionId);
    const original = taxonomy.questions.find(q=>q.id===questionId);
    const done = await learning.answer(student, current.id, {questionId,text:original.answer}, {role:'child'});
    assert.equal(done.status, 'finished');
    assert.equal(done.feedback.result, 'correct');
    assert.equal(done.question, null);
  }
});

test('self-study rejects a secondary topic and ignores supplied selection controls', async t=>{
  const {learning,student} = await fixture(t);
  const outside=taxonomy.topics.find(topic=>topic.grade===7).id;
  await assert.rejects(learning.start(student,{selfStudy:true,topicIds:[outside]}), /小学/);
  await assert.rejects(learning.start(student,{selfStudy:true,topicIds:['cnm_p180']}), /已核验/);
  const current=await learning.start(student,{selfStudy:true,topicIds:['cnm_p040'],grade:8,limit:30,mode:'target'});
  assert.equal(current.question.topicId,'cnm_p040');
  assert.equal(current.limit,1);
});

test('picker pool requires a solved stem or passing calculation and serves both semesters of all primary grades', ()=>{
  const ids=new Set(taxonomy.selfStudyQuestions.map(q=>q.id));
  assert.ok(!ids.has('cnm_p040_q2'), 'literal 4 is not an independent check of the ruler');
  assert.ok(ids.has('cnm_p040_q1'), 'the stem solver verifies this choice even though its source expression is literal');
  assert.ok(ids.has('cnm_p040_q3'), '3+2 computes the length in centimeters');
  assert.ok(!ids.has('cnm_p053_q4'), 'review exclusion wins over any source checks');
  for (const grade of [1,2,3,4,5,6]) for (const semester of ['上','下']) {
    assert.ok(taxonomy.selfStudyQuestions.some(q=>{
      const topic=taxonomy.getTopic(q.topicId);
      return topic.grade===grade && topic.semester===semester;
    }));
  }
});

test('retry preserves reference exposure and a scheduled review stops when there are no unseen questions', async t=>{
  const {learning,student}=await fixture(t);
  const request={selfStudy:true,topicIds:['cnm_p040']};
  const prior=await learning.start(student,request);
  const qid=prior.question.questionId;
  const wrong=await learning.answer(student,prior.id,{questionId:qid,text:'999'},{role:'child'});
  assert.equal(wrong.feedback.result,'wrong');
  const retry=await learning.start(student,{...request,retryId:prior.id});
  assert.equal(retry.question.questionId,qid);
  assert.equal(retry.question.assisted,true);
  const done=await learning.answer(student,retry.id,{questionId:qid,text:taxonomy.questions.find(q=>q.id===qid).answer},{role:'child'});
  assert.equal(done.history[0].assisted,true);
  for(let index=0;index<2;index++){
    const next=await learning.start(student,{...request,reviewDue:true});
    assert.notEqual(next.question.questionId,qid);
    const question=taxonomy.questions.find(q=>q.id===next.question.questionId);
    await learning.answer(student,next.id,{questionId:question.id,text:question.answer},{role:'child'});
  }
  await assert.rejects(learning.start(student,{...request,reviewDue:true}),/其他知识点/);
});

test('starting the one available item again after seeing its answer retains assistance that day', async t=>{
  const {learning,student}=await fixture(t);
  const request={selfStudy:true,topicIds:['cnm_p002']};
  const first=await learning.start(student,request);
  await learning.answer(student,first.id,{questionId:first.question.questionId,text:'9'},{role:'child'});
  const repeated=await learning.start(student,request);
  assert.equal(repeated.question.questionId,first.question.questionId);
  assert.equal(repeated.question.assisted,true);
});

test('child growth suggests a later due topic when the first topic has no unseen audited question',async t=>{
  const {learning,student}=await fixture(t);
  const {createWorkspaceOperations}=require('../core/workspace-operations.cjs');
  const operations=createWorkspaceOperations({handlers:new Map(),posts:{},answers:{listPosts:async()=>[]},
    trainings:{list:async()=>[]},learning,studentId:()=>student});
  const growth=()=>operations.execute('growth:get',[],{role:'child'});
  const before=new Date(Date.now()-5*86400000).toISOString();
  for(const topicId of ['cnm_p002','cnm_p040']){
    const q=taxonomy.selfStudyQuestions.find(q=>q.topicId===topicId);
    await learning.recordPractice(student,randomUUID(),q.id,item=>{
      item.topicId=topicId;item.prompt=q.prompt;
      item.attempts.push({result:'wrong',at:before,hintLevel:0});
    });
  }
  const state=await growth();
  assert.deepEqual(state.reviewDue.map(t=>t.topicId),['cnm_p002','cnm_p040']);
  assert.deepEqual(state.nextSelfStudyReview,{topicId:'cnm_p040',name:'认识厘米及用厘米量'});
  for(const q of taxonomy.selfStudyQuestions.filter(q=>q.topicId==='cnm_p040')){
    await learning.recordPractice(student,randomUUID(),q.id,item=>{
      item.topicId=q.topicId;item.prompt=q.prompt;
      item.attempts.push({result:'wrong',at:before,hintLevel:0});
    });
  }
  assert.equal((await growth()).nextSelfStudyReview,null);
});

test('every self-study reference satisfies the child scorer including decimal-form integers',()=>{
  const {checkAnswer}=require('../core/practice-coaching.cjs');
  const mismatches=taxonomy.selfStudyQuestions.filter(q=>checkAnswer(q,q.answer).result!=='correct');
  assert.deepEqual(mismatches.map(q=>q.id),[]);
  for(const [id,expected] of [['cnm_p206_q4','4.0'],['cnm_p242_q4','12000.0']]){
    const question=taxonomy.selfStudyQuestions.find(q=>q.id===id);
    assert.equal(question.answer,expected);
    assert.equal(checkAnswer(question,expected.slice(0,-2)).result,'wrong');
  }
});

test('prior manifest results are validated against the answered question without reopening the retired session',async t=>{
  const {learning,student}=await fixture(t);
  const start=await learning.start(student,{selfStudy:true,topicIds:['cnm_p040']});
  await learning.answer(student,start.id,{questionId:start.question.questionId,text:'5'},{role:'child'});
  const record=await learning.read(student,start.id);
  record.selfStudyVersion='a'.repeat(64);
  assert.equal(taxonomy.graphForDiagnosis(record),null);
  assert.ok(taxonomy.graphForDiagnosisEvidence(record));
  const bad=structuredClone(record);
  bad.session.answers[0].prompt='题目内容已变化';
  assert.equal(taxonomy.graphForDiagnosisEvidence(bad),null);
  assert.equal(taxonomy.graphForDiagnosisEvidence({...record,status:'active'}),null);
  record.history[0].result='skip';
  await assert.rejects(learning.write(record),/证据/);
});
