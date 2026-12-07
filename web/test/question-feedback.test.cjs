const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomBytes,randomUUID} = require('node:crypto');
const {TenantRegistry} = require('../lib/tenant.cjs');
const {chatStream} = require('./pi-sse.cjs');

const image = {mime:'image/png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4/+8/AAX8Av3wvF+iAAAAAElFTkSuQmCC',width:1,height:1};
const questions = [
  {questionNo:'1-1',questionText:'1 + 2',result:'正确',studentAnswer:'3',correctAnswer:'3',solutionSummary:'3'},
  {questionNo:'2-1',questionText:'private stem',result:'错误',studentAnswer:'private handwriting',correctAnswer:'private reference',errorType:'计算'}
];

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'sun-feedback-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const registry = new TenantRegistry({root,key:randomBytes(32),accounts:{hasChild:()=>false},pdf:{}});
  const tenant = await registry.get(randomUUID());
  const parent = {id:randomUUID(),tenantId:tenant.id,studentId:tenant.initialStudentId,role:'parent',generation:0};
  const child = {...parent,id:randomUUID(),role:'child'};
  const {post} = await tenant.execute('answers:create',[{title:'合成试卷',images:[image,image]}],child);
  const save = (rows,confirmed,snapshot)=>tenant.execute('answers:save-review',[post.id,rows,confirmed],{...parent,expected:{['answers:'+post.id]:snapshot}});
  const report = await save(questions,true,post._snapshot);
  const target = (record,index=1)=>({questionIndex:index,questionNo:record.review[index].questionNo,reviewRevision:record.reviewRevision});
  const change = (actor,record,action,fields={},index=1)=>tenant.execute('answers:feedback-question',[post.id,{...target(record,index),action,...fields}],actor);
  return {tenant,parent,child,id:post.id,report,target,save,change};
}

test('dispute, single-question retake, independent reread and parent decisions retain neighboring rows and draft visibility',async t=>{
  const {tenant,parent,child,id,report,target,save,change} = await fixture(t);
  const neighbor = report.review[0];
  const childNeighbor = (await tenant.execute('answers:get',[id],child)).review[0];
  const held = await change(child,report,'dispute',{note:'笔迹读错了'});
  assert.equal(held.review[1].result,'待核对');
  assert.doesNotMatch(JSON.stringify(held),/private stem|private reference|private handwriting/);
  assert.deepEqual(held.review[0],childNeighbor);
  const heldStats = await tenant.execute('answers:learning-stats',[],parent);
  assert.equal(heldStats.questionCount,1);
  assert.equal(heldStats.mistakes.length,0);
  const detail = await tenant.execute('answers:feedback-detail',[id,target(held)],parent);
  assert.equal(detail.previous.correctAnswer,'private reference');
  await assert.rejects(tenant.execute('answers:feedback-detail',[id,target(held)],child),{status:403});
  await assert.rejects(change(child,held,'resolve',{result:'正确'}),{status:403});
  await assert.rejects(change(parent,report,'retract'),{status:409});
  const sibling = await tenant.rawStudents.create('同家庭另一位学生');
  await assert.rejects(change({...parent,studentId:sibling.id},held,'resolve',{result:'正确'}));
  const requested = await change(parent,held,'request-retake');
  await assert.rejects(change(child,requested,'retake',{image:{...image,base64:'aGVsbG8='}}),/格式/);
  const retake = await change(child,requested,'retake',{image});
  assert.deepEqual(retake.review[0],childNeighbor);
  assert.deepEqual(retake.pageOrder,report.pageOrder);
  const photo = retake.review[1].feedbackIssue.photo.file;
  assert.deepEqual((await tenant.media(id,photo,parent)).data,Buffer.from(image.base64,'base64'));
  await assert.rejects(tenant.media(id,photo,{...child,studentId:sibling.id}));
  let called = false;
  tenant.credentials = async()=>({baseUrl:'http://127.0.0.1/v1',model:'fixture',apiKey:'synthetic',allowInsecureHttp:true,
    fetchImpl:async(url,options)=>{
      const content = JSON.parse(options.body).messages[0].content;
      assert.equal(content.filter(part=>part.type==='image_url').length,2);
      assert.match(JSON.stringify(content),/作答原图第 2 页/);
      assert.doesNotMatch(JSON.stringify(content),/private stem|private reference|private handwriting|作答原图第 1 页/);
      called = true;
      return chatStream(JSON.stringify({questions:[{...questions[1],result:'正确',correctAnswer:'4'}]}));
    }});
  const reread = await tenant.execute('answers:reread-question',[id,target(retake)],parent);
  assert.equal(called,true);
  assert.equal(reread.result,'正确');
  assert.equal((await tenant.execute('answers:get',[id],child)).review[1].result,'待核对');
  const ordered = await save([retake.review[1],neighbor],true,retake._snapshot);
  const moved = await tenant.execute('answers:feedback-detail',[id,target(ordered,0)],parent);
  assert.equal(moved.previous.correctAnswer,'private reference');
  assert.equal(ordered.review[0].feedbackIssue.photo.file,photo);
  const resolved = await change(parent,ordered,'resolve',{...reread,questionText:'2+2',studentAnswer:'4'},0);
  assert.deepEqual(resolved.review[1],neighbor);
  assert.equal(resolved.review[0].feedbackDecision.source,'parent');
  const correctedStats = await tenant.execute('answers:learning-stats',[],parent);
  assert.equal(correctedStats.questionCount,2);
  assert.equal(correctedStats.correctCount,2);
  const withdrawn = await change(parent,resolved,'retract',{},0);
  const draft = await save(withdrawn.review,false,withdrawn._snapshot);
  assert.deepEqual((await tenant.execute('answers:get',[id],child)).review,[]);
  await assert.rejects(change(parent,draft,'resolve',{result:'正确'},0),{status:409});
});

test('unresolved adaptive correction can be acknowledged independently with optimistic locking',async t=>{
  const {tenant,parent,child,id,report,change} = await fixture(t);
  const post = await tenant.rawAnswers.readPost(id);
  post.review[1].childCorrection = {stage:'parent',version:3,text:'尝试',checked:false,parentReason:'请一起看原题'};
  await tenant.rawAnswers.writePost(post);
  await assert.rejects(change(parent,report,'acknowledge',{correctionVersion:2}),{status:409});
  await assert.rejects(change(child,report,'acknowledge',{correctionVersion:3}),{status:403});
  const saved = await change(parent,report,'acknowledge',{correctionVersion:3});
  assert.deepEqual(saved.review[0],report.review[0]);
  assert.equal(saved.review[1].result,'错误');
  assert.equal(saved.review[1].childCorrection.stage,'done');
  assert.equal(saved.review[1].childCorrection.checked,true);
});
