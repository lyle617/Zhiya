const assert = require('node:assert/strict');
const test = require('node:test');
const taxonomy = require('../core/taxonomy.cjs');
const { buildPracticeContext } = require('../core/practice-context.cjs');
const { checkQuestion, renderPracticeCandidate } = require('../core/practice-checks.cjs');
const { prepareCheckedPractice } = require('../core/ai-practice-service.cjs');
const { practiceAudit } = require('../scripts/pi-fixture.cjs');

test('concurrent approval checks review questions against the current student history', async t => {
  const fs = require('node:fs/promises');
  const { TrainingStore } = require('../core/training-store.cjs');
  const root = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'sun-approve-'));
  t.after(() => fs.rm(root, {recursive:true,force:true}));
  const store = new TrainingStore(root);
  const studentId = require('node:crypto').randomUUID();
  const context = await buildPracticeContext({topicId:'cnm_p010',review:true,mode:'ai',count:3,presentation:'symbolic'}, {taxonomy,studentId});
  const questions = [1,2,3].map(initial=>renderPracticeCandidate({criterionIndexes:[0],answer:String(initial+1),
    mathSpec:{kind:'add',initial,steps:[{op:'+',value:1}]}},context));
  const checked = await prepareCheckedPractice({context,questions},{complete:async({items})=>({text:JSON.stringify({
    ...practiceAudit(items),solutions:items.map(item=>({itemId:item.itemId,ambiguous:false,answer:questions.find(q=>q.itemId===item.itemId).answer,summary:'用加法计算。'}))})})});
  const drafts = await Promise.all([1,2].map(()=>store.createChecked({...checked,studentId})));
  const results = await Promise.allSettled(drafts.map(d=>store.setStatus(d.id,'approved')));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  const sibling = await store.createChecked({...checked,studentId:require('node:crypto').randomUUID()});
  assert.equal((await store.setStatus(sibling.id,'approved')).status,'approved');
});

test('review rejects a previously published task, including a regenerated copy with a new item id', async () => {
  const context = await buildPracticeContext({topicId:'cnm_p010',mode:'ai',count:3,review:true,presentation:'symbolic'},
    {taxonomy,studentId:'review-fixture'});
  assert.equal(context.request.review,true);
  const questions = [1,2,3].map(initial=>renderPracticeCandidate({criterionIndexes:[0],answer:String(initial+1),
    mathSpec:{kind:'add',initial,steps:[{op:'+',value:1}]}},context));
  const result=await prepareCheckedPractice({context,questions},{reviewQuestions:[{...questions[0],itemId:'previous-item'}],
    complete:async({items})=>({text:JSON.stringify({...practiceAudit(items),solutions:items.map(q=>({
      itemId:q.itemId,ambiguous:false,answer:questions.find(question=>question.itemId===q.itemId).answer,summary:'用加法计算。'
    }))})})});
  assert.equal(result.quality.state,'blocked');
  assert.ok(result.quality.items[0].checks.some(check=>check.name==='duplicate'&&check.status==='fail'));
});

test('checked practice attributes the surviving questions after using bank mode', async () => {
  const context = await buildPracticeContext({
    topicId: 'cnm_p010', mode: 'bank', presentation: 'symbolic', count: 3
  }, { taxonomy, studentId: 'practice-source-fixture' });
  const candidates = [1, 2, 3].map(initial => renderPracticeCandidate({
    criterionIndexes: [0], answer: String(initial + 1),
    mathSpec: { kind: 'add', initial, steps: [{ op: '+', value: 1 }] }
  }, context));
  const answers = new Map(candidates.map(question => [question.itemId, question.answer]));

  for (const [kinds, source] of [
    [['ai', 'ai', 'ai'], 'AI 生成草稿'],
    [['bank', 'adapted', 'ai'], 'cn-math-taxonomy 题库与 AI 补题'],
    [['bank', 'adapted', 'bank'], 'cn-math-taxonomy 数学题库']
  ]) {
    const questions = candidates.map((question, index) => ({
      ...question,
      origin: { kind: kinds[index] }
    }));
    const result = await prepareCheckedPractice({ context, questions }, {
      complete: async ({ phase, items }) => {
        const audit = practiceAudit(items);
        const solutions = items.map(({ itemId }) => ({ itemId, answer: answers.get(itemId), ambiguous: false }));
        return { text: JSON.stringify(phase === 'solve' ? { ...audit, solutions } : audit) };
      }
    });
    assert.equal(result.quality.state, 'passed');
    assert.equal(result.source, source);
  }
});

test('changing one question rechecks the full group and solves only modified questions with current retained evidence', async () => {
  const context = await buildPracticeContext({
    topicId: 'cnm_p014', mode: 'bank', count: 3, questionTypes: ['choice']
  }, { taxonomy, studentId: 'practice-review-fixture' });
  const newQuestion = {
    criterionIndexes: [0], questionType: 'choice', prompt: '哪一种物体有六个正方形的面？',
    choices: [{key:'A', text:'正方体'}, {key:'B', text:'球'}], answer: 'A', explanation: '正方体的六个面都是正方形。'
  };
  const bank = taxonomy.selectPractice([context.topic.id], {count:10});
  let generations = 0, rejectBank = false, wrongType = false, interrupted = false, interruptOnce = false;
  const solveSizes = [];
  const complete = async ({phase, items, content}) => {
    if (phase === 'generate') {
      generations++;
      assert.match(content, /本次只处理指定题目/);
      return {text:JSON.stringify({questions:[newQuestion]})};
    }
    if (phase === 'solve') {
      solveSizes.push(items.length);
      if (interruptOnce && !interrupted) {
        interrupted = true;
        throw Object.assign(new Error('response stream was interrupted'), {status:503});
      }
    }
    const report = practiceAudit(items);
    if (phase === 'audit') return {text:JSON.stringify(report)};
    const solutions = items.map(row => {
      const original = bank.find(q => q.prompt === row.prompt);
      if (wrongType && !original) report.items.find(i => i.itemId === row.itemId).questionType = 'fill';
      const source = original || newQuestion;
      const correct = source.choices.find(choice => choice.key === source.answer);
      const answer = row.choices.find(choice => correct.figure ? choice.figure === correct.figure : choice.text === correct.text)?.key;
      assert.ok(answer, 'the original correct content is visible in the solver view');
      return {itemId:row.itemId, ambiguous:false, answer:rejectBank && original ? 'Z' : answer, summary:'逐一比较各个面的形状。'};
    });
    return {text:JSON.stringify({...report, solutions})};
  };
  const deps = {complete, rasterizeFigure:async()=>({base64:'AA==',mime:'image/png'})};
  const original = await prepareCheckedPractice({context}, deps);
  assert.equal(original.quality.state, 'passed', JSON.stringify(original.quality.items));
  const target = original.questions[1];
  const change = action => prepareCheckedPractice({context, questions:original.questions,
    priorReport:original.quality, itemRequest:{action, itemId:target.itemId}}, deps);
  solveSizes.length = 0;
  interruptOnce = true;
  const replaced = await change('replace');
  assert.equal(interrupted, true);
  assert.equal(replaced.quality.state, 'passed');
  assert.equal(replaced.questions[1].origin.kind, 'bank');
  assert.notEqual(replaced.questions[1].questionId, target.questionId);
  assert.equal(replaced.questions[1].itemId, target.itemId);
  assert.equal(generations, 0);
  assert.deepEqual(solveSizes, [1,1]);
  assert.deepEqual([replaced.questions[0],replaced.questions[2]],[original.questions[0],original.questions[2]]);
  solveSizes.length = 0;
  const rechecked = await change('recheck');
  assert.equal(rechecked.quality.state, 'passed');
  assert.deepEqual(solveSizes, [1]);
  const revised = await change('revise');
  assert.equal(revised.questions[1].origin.kind, 'ai');
  assert.equal(revised.questions[1].questionType, 'choice');
  assert.equal(revised.quality.state, 'passed');
  assert.equal(generations, 1);
  rejectBank = true;
  const fallback = await change('replace');
  assert.equal(fallback.questions[1].origin.kind, 'ai');
  assert.equal(generations, 2);
  rejectBank = false;
  wrongType = true;
  const failed = await change('revise');
  assert.equal(failed.quality.state, 'blocked');
  assert.match(failed.quality.repairIssue, /题型/);
  assert.deepEqual(failed.questions, original.questions);
  assert.equal(failed.quality.repairFailures.length,1);
  assert.equal(failed.quality.repairFailures[0].expectedType,'choice');
  assert.equal(failed.quality.repairFailures[0].actualType,'fill');
  solveSizes.length=0;
  const repeated=await prepareCheckedPractice({context,questions:failed.questions,priorReport:failed.quality,
    itemRequest:{action:'revise',itemId:target.itemId}},deps);
  assert.equal(repeated.quality.repairFailures.length,1);
  assert.deepEqual(solveSizes,[1],'reopened request should solve the original, but skip the repeated candidate');
  const retry = await prepareCheckedPractice({context, questions:failed.questions, priorReport:failed.quality}, deps);
  assert.equal(retry.quality.items[1].checks.find(c => c.name === 'parent_issue').status, 'fail');
});

test('group recovery uses a validated replacement without substituting retained questions', async () => {
  const context=await buildPracticeContext({topicId:'cnm_p014',mode:'ai',count:3,questionTypes:['choice']},{taxonomy,studentId:'repair-group-fixture'});
  const makeQuestion=prompt=>({criterionIndexes:[0],questionType:'choice',prompt,choices:[{key:'A',text:'正方体'},{key:'B',text:'球'}],answer:'A'});
  const original=['哪种物体有八个顶点？','哪种物体有十二条棱？','哪种物体有六个正方形面？'].map(prompt=>renderPracticeCandidate(makeQuestion(prompt),context));
  const needed=[makeQuestion('哪种物体的每个面都是三角形？'),makeQuestion('哪个物体既不能自由滚动，又有六个完全相同的面？')];
  let generations=0, recoveryStarted=false;
  const deps={complete:async({phase,items,content})=>{
    if(phase==='generate'){
      assert.match(content,/恰好 1 道练习/);
      const questions=[needed[generations++]];
      return {text:JSON.stringify({questions})};
    }
    const audit=practiceAudit(items);
    if(recoveryStarted&&!generations)audit.group={status:'fail',reason:'题组需复核保留题的覆盖',reviseItemIds:[original[0].itemId]};
    audit.items.forEach((item,index)=>{
      if(items[index].prompt===needed[0].prompt)item.accuracy={status:'fail',reason:'正方体没有三角形面'};
    });
    return {text:JSON.stringify({...audit,solutions:items.map(q=>({itemId:q.itemId,
      answer:q.choices.find(choice=>choice.text==='正方体')?.key,ambiguous:false}))})};
  }};
  const initial=await prepareCheckedPractice({context,questions:original},deps);
  assert.equal(initial.quality.state,'passed');
  const retained=initial.questions.slice(0,2);
  recoveryStarted=true;
  const fixed=await prepareCheckedPractice({context,questions:retained,priorReport:initial.quality,repair:true,preserveItemIds:retained.map(q=>q.itemId)},deps);
  assert.equal(generations,2);
  assert.equal(fixed.quality.state,'passed');
  assert.deepEqual(fixed.questions.slice(0,2),retained);
  assert.equal(fixed.questions[2].prompt,needed[1].prompt);
  assert.equal(fixed.quality.repairFailures[0].question.prompt,needed[0].prompt);
  assert.ok(!fixed.quality.repairIssue);
  assert.ok(fixed.calls<=12);
});

test('single-question repair uses the actual rejected type and succeeds within the same request', async () => {
  const context=await buildPracticeContext({topicId:'cnm_p012',mode:'ai',count:3,questionTypes:['calculation'],presentation:'symbolic'},
    {taxonomy,studentId:'repair-target-fixture'});
  const makeQuestion=(prompt,answer)=>({criterionIndexes:[1],questionType:'calculation',prompt,answer,explanation:'从左到右计算。'});
  const originals=[makeQuestion('计算：9 - 2 - 3 = ____','4'),makeQuestion('计算：8 - 1 - 2 = ____','5'),makeQuestion('计算：7 - 1 - 1 = ____','5')];
  const rejected=makeQuestion('直接数图中剩下的点，填在空格里。','3');
  const accepted=makeQuestion('计算：6 - 2 - 1 = ____','3');
  const expectedAnswers=new Map([...originals,rejected,accepted].map(q=>[q.prompt,q.answer]));
  let generations=0;
  const progress=[];
  const deps={onProgress:step=>progress.push(step),complete:async({phase,items,content})=>{
    if(phase==='generate'){
      const next=[rejected,accepted][generations++];
      if(generations===2){
        assert.match(content,/直接数图中剩下的点/);
        assert.match(content,/"expectedType":"calculation"/);
        assert.match(content,/"actualType":"fill"/);
      }
      return {text:JSON.stringify({questions:[next]})};
    }
    const audit=practiceAudit(items);
    audit.items.forEach((item,index)=>{item.questionType=items[index].prompt===rejected.prompt?'fill':'calculation';});
    return {text:JSON.stringify({...audit,solutions:items.map(q=>({itemId:q.itemId,answer:expectedAnswers.get(q.prompt),ambiguous:false}))})};
  }};
  const initial=await prepareCheckedPractice({context,questions:originals.map(q=>renderPracticeCandidate(q,context))},deps);
  assert.equal(initial.quality.state,'passed');
  const target=initial.questions[0];
  const fixed=await prepareCheckedPractice({context,questions:initial.questions,priorReport:initial.quality,itemRequest:{action:'revise',itemId:target.itemId}},deps);
  assert.equal(generations,2);
  assert.equal(fixed.quality.state,'passed');
  assert.equal(fixed.questions[0].itemId,target.itemId);
  assert.equal(fixed.questions[0].prompt,accepted.prompt);
  assert.deepEqual(fixed.questions.slice(1),initial.questions.slice(1));
  assert.ok(progress.some(event=>event.phase==='regenerate'&&event.attempt===2));
  assert.ok(fixed.calls<=12);
});

test('same-sign chains validate the learned skill, each step and the actual rendered diagram', async () => {
  const context=await buildPracticeContext({topicId:'cnm_p012',count:3,questionTypes:['calculation'],presentation:'visual',includeZero:true},
    {taxonomy,studentId:'repair-structure-fixture'});
  const sub=(initial,values)=>renderPracticeCandidate({criterionIndexes:[1],questionType:'calculation',answer:String(initial-values[0]-values[1]),
    mathSpec:{kind:'subtract_chain',initial,steps:values.map(value=>({op:'-',value})),representation:'visual'}},context);
  const q=sub(6,[2,1]);
  assert.equal(q.answer,'3');
  assert.match(q.prompt,/6 - 2 - 1/);
  assert.match(q.figure,/第一次拿走/);
  assert.match(q.figure,/第二次拿走/);
  assert.doesNotMatch(q.figure,/剩余|剩下/);
  assert.ok(checkQuestion(q,context).every(check=>check.status==='pass'));
  assert.ok(checkQuestion(sub(2,[2,1]),context).some(check=>check.name==='numeric_domain'&&check.status==='fail'));
  assert.ok(checkQuestion({...q,figure:q.figure.replace('第二次拿走','剩余数量')},context)
    .some(check=>check.name==='display_consistency'&&check.status==='fail'));
  const add=renderPracticeCandidate({criterionIndexes:[0],questionType:'calculation',answer:'6',
    mathSpec:{kind:'add_chain',initial:3,steps:[{op:'+',value:1},{op:'+',value:2}]}},context);
  assert.equal(add.answer,'6');
  assert.ok(checkQuestion(add,context).every(check=>check.status==='pass'));
});
