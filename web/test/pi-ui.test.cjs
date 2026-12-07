const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
test('changing Pi task context discards old results without blocking or replacing a new request',async()=>{
 const context={window:{},document:{getElementById:()=>null,createElement:()=>({})},setInterval,clearInterval};vm.runInNewContext(fs.readFileSync(require.resolve('../public/shared/pi-workspace.js'),'utf8'),context);
 const pi=context.window.PiWorkspace;let done;const first=pi.run('coach',()=>new Promise(r=>done=r));const discarded=first.catch(e=>e);
 pi.clear('coach');let second;try{second=await pi.run('coach',async()=> 'new question');}finally{done('old question');}assert.equal(second,'new question');assert.equal((await discarded).code,'PI_STALE');
 let finish;const pending=pi.run('review',()=>new Promise(r=>finish=r));const stale=assert.rejects(pending,{code:'PI_STALE'});pi.reset();finish('old student');await stale;assert.equal(await pi.run('review',async()=> 'new student'),'new student');
});

function practiceUi(nodes={},fields=[]){const file=require('node:path').join(__dirname,'../public/shared/practice-workbench.js');if(!fs.existsSync(file))return {};const context={window:{KnowledgeRender:{escape:v=>String(v??'').replaceAll('<','&lt;').replaceAll('>','&gt;')}},document:{documentElement:{dataset:{lanRole:'parent'}},getElementById:id=>nodes[id]||null,querySelectorAll:()=>fields}};vm.runInNewContext(fs.readFileSync(file,'utf8'),context);return context.window.PracticeWorkbench;}
test('practice approval cannot be enabled by viewing answers when checks block or are unreviewed',()=>{
 const ui=practiceUi(),blocked={status:'draft',quality:{state:'blocked',items:[]}},unknown={status:'draft',quality:{state:'needs_review',items:[{itemId:'q',checks:[{name:'math',status:'unknown'}]}]}};
 assert.equal(typeof ui.approvalReady,'function');assert.equal(ui.approvalReady(blocked,{answersViewed:true,manualComplete:true}),false);
 assert.equal(ui.approvalReady(unknown,{answersViewed:true}),false);assert.equal(ui.approvalReady(unknown,{answersViewed:true,manualComplete:true}),true);
 assert.equal(ui.approvalReady({...unknown,qualityIntegrity:false},{answersViewed:true,manualComplete:true}),false);
 assert.equal(ui.approvalReady({status:'draft',quality:{state:'passed',items:[]}},{answersViewed:false}),false);
});
test('manual review targets unresolved items and keeps automatic unknown status explicit',()=>{
 const ui=practiceUi(),r={id:'r',questions:[{itemId:'a'},{itemId:'b'}],quality:{state:'needs_review',items:[{itemId:'a',checks:[{name:'text',status:'unknown'}]},{itemId:'b',checks:[{name:'text',status:'unknown'}],manualReview:{notes:[{checkName:'text',conclusion:'confirmed',basis:'已验算'}]}}]}};
 assert.equal(ui.pendingManual(r).length,1);assert.equal(ui.pendingManual(r)[0].itemId,'a');assert.match(ui.qualityLabel(r),/待核对/);
 assert.equal(ui.pendingManual({id:'legacy',questions:[{prompt:'旧题'}]}).length,1);
});

test('each unresolved check needs its own evidence while supplementary prose is optional',async()=>{
 const fields=['learning_goal','reading_load'].map((name,index)=>{
  const box={checked:index===0,value:index===0?'用加法完成学习目标':'孩子能独立读懂全部题干'};
  return {box,dataset:{manualItem:'q',manualCheck:name},querySelector:key=>key==='input'?box:{value:''}};
 });
 const record={id:'draft',_snapshot:'latest',status:'draft',questions:[{itemId:'q'}],quality:{items:[{itemId:'q',
  checks:fields.map(field=>({name:field.dataset.manualCheck,status:'unknown'}))}]}};
 const ui=practiceUi({},fields);
 let payload;
 ui.mount({desktop:{confirmManualTraining:async(...args)=>{payload=args;return record;}}});
 await assert.rejects(ui.confirmManual(record),/逐项/);
 assert.equal(payload,undefined);
 fields[1].box.checked=true;
 await ui.confirmManual(record);
 assert.equal(payload[2],'latest');
 assert.deepEqual(Array.from(payload[1][0].notes,n=>n.basis),fields.map(field=>field.box.value));
});

test('a checked four-question draft identifies the missing calculation and offers repair',()=>{
 const questions=['choice','fill','choice','choice'].map((questionType,i)=>({questionType,itemId:String(i)}));
 const checks=['independent','pi_accuracy','pi_pedagogy','pi_question_type'].map(name=>({name,status:'pass'}));
 const record={status:'draft',requestedCount:5,questions,quality:{state:'passed',group:{status:'pass'},items:questions.map(q=>({itemId:q.itemId,checks}))},
  context:{count:5,topic:{name:'几和第几'},criteria:[],request:{questionTypes:['choice','fill','calculation']},questionTypes:['choice','fill','calculation']}};
 const nodes={practiceQualityReport:{},approveTrainingButton:{dataset:{}}};
 const ui=practiceUi(nodes);
 ui.mount({desktop:{},getRecord:()=>record,getViewed:()=>true});
 assert.equal(ui.qualityLabel(record),'4 道题已通过检查，还缺 1 道计算题');
 assert.equal(ui.approvalReady(record,{answersViewed:true}),false);
 ui.renderQuality(record);
 assert.match(nodes.practiceQualityReport.innerHTML,/id="practiceRepair">自动补题</);
 assert.equal(nodes.approveTrainingButton.disabled,true);
});

test('the parent sees prerequisite evidence limitations and can deliberately choose that topic',async()=>{
 const nodes={practiceQualityReport:{},trainingTopic:{value:'cnm_p013'},practiceTopicSearch:{value:''},practiceGoalSummary:{},practiceCauseSummary:{}};
 const ui=practiceUi(nodes),topics=['cnm_p013','cnm_p012','cnm_p010'].map(id=>({id,name:id,grade:1,semester:'上',mastery_criteria:['明确目标']}));let selected=0;
 const record={status:'draft',questions:[],quality:{state:'passed',items:[]},context:{topic:{name:'加减混合'},criteria:[],prerequisites:[{topicId:'cnm_p012',strength:'hard',state:'weak',evidenceSource:'direct'},{topicId:'cnm_p010',strength:'soft',state:'mastered',evidenceSource:'inferred'},{topicId:'cnm_p006',strength:'hard',state:'unknown',evidenceSource:'unknown'}]}};
 ui.mount({desktop:{knowledgeCatalog:async()=>({topics})},getRecord:()=>record,getViewed:()=>false,onSelectPractice:()=>selected++,toast:()=>{}});await ui.refreshTopics();ui.renderQuality(record);
 const html=nodes.practiceQualityReport.innerHTML;assert.match(html,/先修/);assert.match(html,/直接作答/);assert.match(html,/薄弱/);assert.match(html,/推断/);assert.match(html,/未直接作答/);assert.match(html,/未知/);
 await nodes.practiceQualityReport.onclick({target:{closest:()=>({dataset:{practicePrerequisite:'cnm_p012'}})}});
 assert.equal(ui.request('bank').topicId,'cnm_p012');assert.equal(selected,1);
});

test('practice requests carry the selected presentation independently from the requested question count',async()=>{
 const nodes={trainingTopic:{value:'cnm_p010'},practiceTopicSearch:{value:''},practiceCount:{value:'3'},practicePresentation:{value:'visual'}};
 const ui=practiceUi(nodes);ui.mount({desktop:{knowledgeCatalog:async()=>({topics:[{id:'cnm_p010',name:'10以内加法',grade:1,semester:'上',mastery_criteria:['能正确计算']} ]})},toast:()=>{}});await ui.refreshTopics();
 assert.equal(ui.request('ai').count,3);assert.equal(ui.request('ai').presentation,'visual');
 nodes.practicePresentation.value='symbolic';assert.equal(ui.request('ai').presentation,'symbolic');
});
