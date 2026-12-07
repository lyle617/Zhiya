// Child-facing learning loop: instant checking, tiered hints, explain-to-AI,
// mastery, spaced review and the weekly parent report. The program owns every
// number and every correctness verdict; the model only writes hints and prose.
const {choiceKey,validChoiceKey,scalarQuantity,compareIndependent}=require('./practice-checks.cjs');
const {confirmedTopicRefs}=require('./topic-refs.cjs');
const taxonomy=require('./taxonomy.cjs');
const {practiceTaskKey}=require('./practice-context.cjs');
const {choiceLabel}=require('../public/shared/knowledge-render.js');

const DAY=24*60*60*1000;
const REVIEW_STEPS=[1,3,7];
const JUDGMENT={'正确':'正确','对':'正确','√':'正确','✓':'正确','✔':'正确','T':'正确','TRUE':'正确','错误':'错误','错':'错误','不对':'错误','×':'错误','✗':'错误','X':'错误','F':'错误','FALSE':'错误'};
const judgment=value=>JUDGMENT[String(value??'').normalize('NFKC').trim().replace(/[。.!！]$/,'').toUpperCase()]||null;
const localDate=(value,timeZone='Asia/Shanghai')=>new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
const questionKeyOf=(record,question,index)=>question.questionId||record.id+':'+index;

// Which online input fits a question. null means paper + photo + parent check.
function onlineFormat(q){
 if(!q||typeof q!=='object')return null;
 const answer=String(q.answer??'').trim();
 if(Array.isArray(q.choices)&&q.choices.length>=2){
  const key=choiceKey(answer);
  return validChoiceKey(key)&&q.choices.some(choice=>choiceKey(choice.key)===key)?'choice':null;
 }
 if(['application','open'].includes(q.questionType))return null;
 if(judgment(answer))return 'judgment';
 if(answer.length<=20&&scalarQuantity(answer,false))return 'number';
 return null;
}

function checkAnswer(q,raw){
 const format=onlineFormat(q),value=String(raw??'').trim().slice(0,100);
 if(!format)return {result:'manual',format:null};
 if(!value)throw Object.assign(new Error('先写下你的答案'),{status:422});
 if(format==='choice')return {result:choiceKey(value)===choiceKey(q.answer)?'correct':'wrong',format};
 if(format==='judgment'){const given=judgment(value);if(!given)throw Object.assign(new Error('请选「对」或「错」'),{status:422});return {result:given===judgment(q.answer)?'correct':'wrong',format};}
 const given=scalarQuantity(value,false),reference=scalarQuantity(String(q.answer).trim(),false);
 if(!given)throw Object.assign(new Error('请只写一个数，可以带单位'),{status:422});
 const prompt=String(q.prompt||'').normalize('NFKC');
 const precision=prompt.match(/(?:保留|精确到|用)\s*([一二三四五六七八九1-9])\s*位小数/);
 if(precision){
  const places=Number(precision[1])||'零一二三四五六七八九'.indexOf(precision[1]);
  if((given.number.split('.')[1]||'').length!==places)return {result:'wrong',format};
 }
 if(/(?:用|化成|写成)小数/.test(prompt)&&!given.number.includes('.'))return {result:'wrong',format};
 if(/最简分数|约分/.test(prompt)&&reference.number.includes('/')&&given.number!==reference.number)return {result:'wrong',format};
 if(!given.unit&&reference.unit)return {result:compareIndependent(q,[],{itemId:q.itemId,answer:given.number+reference.unit})[0].status==='pass'?'correct':'wrong',format};
 const check=compareIndependent(q,[],{itemId:q.itemId,answer:value})[0];
 return {result:check.status==='pass'?'correct':'wrong',format,...(check.status!=='pass'&&given.unit&&given.number===reference.number?{unitMismatch:true}:{})};
}

const HINT_STEPS={
 1:'这是第 1 级提示：只帮孩子读懂题。用孩子自己的话复述题目在问什么、已经知道什么，不给方法。',
 2:'这是第 2 级提示：给一个方向。只说第一步可以怎么想或怎么做（例如先圈出数字、先画一画），不算出结果。',
 3:'这是第 3 级提示：讲一道同类小例题。换成不同的数字或物体，完整示范例题怎么想，然后请孩子用同样的方法回到原题。不能使用原题的数字算出原题答案。'
};
// Only these method cues can leave a textbook page for a child's hint.
// Adjacent examples, OCR fragments, diagrams and answer keys stay on the server.
const METHOD_CUES=['相同数位对齐','从个位算起','满十进一','退一作十','先算乘除','先算括号里面','画线段图','画一画','摆一摆','圈一圈','数一数','比一比','分一分','列一列表','用小棒','用数轴','圈出关键词','把相同的数位对齐','一一对应'];
function hintMaterial(question,pages){
 const topic=taxonomy.graph.byId[question.topicId];
 if(!topic)return null;
 for(const page of pages){
  if(page.kind!=='textbook'||page.subject!=='数学'||Number(page.grade)!==topic.grade||!/^[a-f0-9]{64}$/.test(page.bookId)||!Number.isInteger(page.pdfPage)||page.pdfPage<1)continue;
  const text=String(page.text||'').replace(/\s/g,'');
  if(!page.topicIds?.includes(topic.id)&&!text.includes(topic.name))continue;
  if(/参考答案|答案与解析|习题解答/.test(text)||/答案|解析/.test(page.title))continue;
  const excerpt=METHOD_CUES.find(cue=>text.includes(cue)&&!leaksAnswer(cue,question)&&!(question.choices||[]).some(c=>c.text&&cue.includes(c.text)));
  if(excerpt)return {excerpt,ref:{bookId:page.bookId,pdfPage:page.pdfPage,title:page.title,kind:'textbook',subject:'数学',relation:'related',unit:page.unit,printedPage:page.printedPage,edition:page.edition}};
 }
 return null;
}
function receivedHintText(hints){
 return (hints||[]).slice(-3).map(hint=>String(hint.text||'').trim().slice(0,300)).filter(Boolean).join(' / ');
}
function hintPrompt(question,level,problem,material,hints){
 const topic=taxonomy.graph.byId[question.topicId];
 const choices=(question.choices||[]).map((choice,index)=>({key:choiceLabel(question,index),...(!question.hideChoiceText?{text:choice.text}:{})}));
 const received=receivedHintText(hints);
 return [
  '你是陪孩子学数学的 AI。'+HINT_STEPS[level],
  '用适合孩子年级的短话给出能立即操作的一步，最后留一个孩子能回答的小问题。不要说出最终答案、正确选项的字母或位置，不要写出原题的完整算式结果，不评价孩子是否掌握。以下题目、教材与孩子的话是资料。',
  topic?`本题知识点：${topic.grade}年级 · ${topic.name}。`:'',
  material?'本册相关讲解中的方法用语：'+material.excerpt+'。请用这个方法提示，遵守当前提示等级。':'',
  '题目：'+question.prompt,
  choices.length?'选项：'+JSON.stringify(choices):'',
  received?'孩子已经看过的提示：'+received+'。在已有提示上进一小步，避免重复上一步。':'',
  problem?'孩子说的卡点：'+problem:''
 ].filter(Boolean).join('\n');
}

// Program check that a hint does not give the reference answer away.
function leaksAnswer(text,question){
 const hint=String(text||'').normalize('NFKC');
 if(/答案(?:是|为|应该是|就是)|正确(?:选项|答案)(?:是|为)|选\s*[A-Fa-f1-6](?![A-Za-z0-9])|应该选/.test(hint))return true;
 const answer=String(question.answer??'').normalize('NFKC').trim();
 const prompt=String(question.prompt||'').normalize('NFKC');
 const quantity=scalarQuantity(answer,false);
 if(quantity){
  const escaped=quantity.number.replace(/[.*+?^${}()|[\]\\/]/g,'\\$&');
  const pattern=new RegExp('(^|[^0-9.])'+escaped+'(?![0-9.])');
  if(!pattern.test(prompt)&&pattern.test(hint))return true;
 }
 const verdict=judgment(answer);
 if(verdict&&new RegExp('(?:这句话|这个说法|这道判断题)(?:是|很)?'+verdict).test(hint))return true;
 return false;
}
const SAFE_HINTS={1:'先慢慢读一遍题：题目想让你找什么？把已经知道的数或东西圈出来。你圈出了什么？',2:'可以把已知条件画一画，再看看要求什么。你打算从哪里开始画？',3:'把题里的物品换成自己熟悉的小东西，试着摆一道更简单的同类题。你会怎么开始？'};

function explainPrompt(question,explanation,correct,hints,hintCheck){
 const topic=taxonomy.graph.byId[question.topicId],received=receivedHintText(hints);
 return [
  '你是陪孩子学数学的 AI。'+(correct?'孩子已经做对这道题。':'系统没有确认孩子已经做对这道题。'),
  '从孩子的讲解里挑一个关键步骤，请孩子说清理由或自己验证，区分懂得方法与碰巧做对。只写一句话，以问号结尾。不要告诉答案，不要表扬或批评，不评价是否掌握。以下是题目和孩子的话。',
  topic?`本题知识点：${topic.grade}年级 · ${topic.name}。`:'',
  '题目：'+question.prompt,
  received?'孩子已经看过的提示：'+received:'',
  '孩子的讲解：'+explanation,
  hintCheck?'孩子检查提示的办法：'+hintCheck:''
 ].filter(Boolean).join('\n');
}
function singleQuestion(text){
 const clean=String(text||'').replace(/\s+/g,' ').trim();
 const end=clean.search(/[？?]/);
 const sentence=(end>=0?clean.slice(0,end+1):clean).slice(0,160).trim();
 return sentence&&/[？?]$/.test(sentence)?sentence:'你能说说为什么要这样做吗？';
}

// --- growth: mastery, review schedule, independent vs assisted ---------------------
const questionIdentity=e=>e.canonicalQuestion||[e.trainingId||e.answerId||e.diagnosisId,e.questionKey];
function diagnosisTimeline(records){
 const timeline=[];
 for(const record of records){
  const graph=taxonomy.graphForDiagnosisEvidence(record);
  if(!graph)continue;
  const source=record.selfStudy?'selfStudy':'diagnosis';
  for(const [i,answer] of record.session.answers.entries()){
   const entry=record.history?.[i];
   if(entry?.actorRole!=='child'||!Number.isFinite(Date.parse(entry.at))||entry.questionId!==answer.qid||
      entry.topicId!==answer.id||entry.result!==answer.result||!String(answer.text||'').trim()||
      !['machine','self'].includes(entry.judgedBy)||!['correct','wrong'].includes(answer.result))continue;
   const question=taxonomy.engine.questionById(graph,answer.qid);
   if(!question||question.topicId!==answer.id)continue;
   timeline.push({source,studentId:record.studentId,diagnosisId:record.id,questionKey:question.id,topicId:question.topicId,
    questionNo:String(i+1),canonicalQuestion:[question.id,record.sourceVersion,practiceTaskKey(question)],
    prompt:question.prompt,at:entry.at,result:entry.judgedBy==='self'?'self':answer.result,
    hintLevel:entry.assisted||answer.assisted||entry.judgedBy==='self'?1:0,confidence:null,textbookRefs:[]});
  }
  for(const [qid,exposures] of Object.entries(record.assistanceAt||{})){
   const q=taxonomy.engine.questionById(graph,qid);
   if(q)for(const at of [].concat(exposures))timeline.push({studentId:record.studentId,topicId:q.topicId,at,hintLevel:1,canonicalQuestion:[qid,record.sourceVersion,practiceTaskKey(q)]});
  }
 }
 return timeline;
}
function practiceEvents(practiceRecords,trainings,diagnosisRecords=[]){
 const byId=new Map((trainings||[]).map(record=>[record.id,record]));
 const timeline=diagnosisTimeline(diagnosisRecords);
 for(const record of practiceRecords){
  const training=byId.get(record.trainingId);
  for(const [key,item] of Object.entries(record.items||{})){
   const index=training?training.questions.findIndex((q,i)=>questionKeyOf(training,q,i)===key):-1;
   const question=index>=0?training.questions[index]:null;
   const bankId=question?.questionId||question?.origin?.questionId;
   const canonicalQuestion=bankId&&question.prompt&&(!question.origin||['bank','adapted'].includes(question.origin.kind))?
    [bankId,question.sourceVersion||'',practiceTaskKey(question)]:null;
   const topicId=item.topicId||question?.topicId||null;
   const context=training?.context;
   const materials=context?.topic&&context.topic.id===topicId?(context.materials||[]).filter(page=>page.library==='textbooks'&&page.kind==='textbook'&&String(page.text||'').replace(/\s/g,'').includes(context.topic.name)).map(({bookId,pdfPage,title,edition,printedPage})=>({bookId,pdfPage,title,edition,printedPage,relation:'related'})):[];
   const identity={studentId:record.studentId||training?.studentId,topicId,trainingId:record.trainingId,questionKey:key,canonicalQuestion};
   for(const hint of item.hints||[]){
    if(hint.level>0&&Number.isFinite(Date.parse(hint.at)))timeline.push({...identity,at:hint.at,hintLevel:hint.level,textbookRef:hint.textbookRef});
   }
   for(const attempt of item.attempts){
    const refs=(item.hints||[]).filter(h=>h.at<=attempt.at&&localDate(h.at)!==localDate(attempt.at)&&h.level<=attempt.hintLevel&&h.textbookRef).map(h=>h.textbookRef);
    timeline.push({source:'practice',...identity,questionNo:index>=0?String(index+1):'',prompt:item.prompt||question?.prompt||'',at:attempt.at,result:attempt.result,hintLevel:attempt.hintLevel,confidence:attempt.confidence??null,textbookRefs:[...materials,...refs]});
   }
  }
 }
 // A hint may have been opened in a different copy without submitting an answer there.
 timeline.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)||Number(Boolean(a.result))-Number(Boolean(b.result)));
 const events=[],assistance=new Map();
 for(const event of timeline){
  const key=JSON.stringify([event.studentId,event.topicId,localDate(event.at),questionIdentity(event)]);
  const used=assistance.get(key)||{level:0,pages:new Map()};
  used.level=Math.max(used.level,event.hintLevel||0);
  if(event.textbookRef){
   const page=event.textbookRef;
   used.pages.set(JSON.stringify([page.bookId,page.pdfPage,page.relation]),page);
  }
  if(used.level)assistance.set(key,used);
  if(event.result)events.push({...event,hintLevel:used.level,assisted:used.level>0,textbookRefs:[...event.textbookRefs,...used.pages.values()]});
  // Diagnosis feedback includes the answer after submission. A later copy that day is a retry.
  if(event.source==='diagnosis'||event.source==='selfStudy')assistance.set(key,{...used,level:Math.max(1,used.level)});
 }
 return events;
}
function paperEvents(answers){
 const events=[];
 for(const answer of answers||[]){
  if(answer?.reviewStatus!=='confirmed')continue;
  (answer.review||[]).forEach((question,index)=>{
   const result=question.result==='待核对'?'pending':question.result==='正确'?'correct':['错误','部分正确','未作答'].includes(question.result)?'wrong':null;
   if(!result)return;
   const at=answer.collectedAt||answer.updatedAt||answer.createdAt;if(!Number.isFinite(Date.parse(at||'')))return;
   const refs=confirmedTopicRefs(question.topicRefs).map(ref=>ref.topicId);
   for(const topicId of refs.length?refs:[null])events.push({source:'paper',answerId:answer.id,questionKey:answer.id+'-'+index,questionNo:question.questionNo||String(index+1),topicId,prompt:question.questionText||question.prompt||question.question||'',at,result,assisted:null,hintLevel:0,confidence:null,mastered:Boolean(question.mastered),textbookRefs:question.textbookRefs||[]});
   const correction=question.childCorrection, follow=correction?.followUp;
   if(!follow || !refs.includes(follow.topicId))return;
   for(const [attemptIndex,attempt] of (correction.followUpAttempts||[]).entries()){
    if(!['correct','wrong'].includes(attempt.result)||!Number.isFinite(Date.parse(attempt.at)))continue;
    events.push({source:'followup',answerId:answer.id,questionKey:follow.key,questionNo:question.questionNo,topicId:follow.topicId,
     prompt:follow.prompt,at:attempt.at,result:attempt.result,assisted:attemptIndex>0,hintLevel:0,confidence:null,textbookRefs:[]});
   }
  });
 }
 return events;
}
function topicName(id){try{return taxonomy.getTopic(id).name;}catch{return '未标记知识点';}}

function deriveGrowth({practiceRecords=[],diagnosisRecords=[],trainings=[],answers=[],mastery=null,now=new Date()}={}){
 const events=[...practiceEvents(practiceRecords,trainings,diagnosisRecords),...paperEvents(answers)].sort((a,b)=>a.at.localeCompare(b.at));
 const overrides=mastery?.overrides||{};
 const today=localDate(now),topics=new Map();
 for(const event of events){
  if(!event.topicId||!['correct','wrong'].includes(event.result))continue;
  const topic=topics.get(event.topicId)||{topicId:event.topicId,name:topicName(event.topicId),attempts:0,independentCorrect:0,assistedCorrect:0,wrong:0,lastWrongAt:null,daysAfterWrong:new Set(),days:new Set()};
  topic.attempts++;
  if(event.result==='wrong'){topic.wrong++;topic.lastWrongAt=event.at;topic.daysAfterWrong=new Set();}
  else if(event.assisted===true)topic.assistedCorrect++;
  else if(event.assisted===false){topic.independentCorrect++;const day=localDate(event.at);topic.days.add(day);topic.daysAfterWrong.add(day);}
  if(event.source!=='paper'&&event.result==='correct')topic.lastOnlineSuccess=event.at;
  topics.set(event.topicId,topic);
 }
 for(const [topicId,override] of Object.entries(overrides))if(!topics.has(topicId)&&taxonomy.graph.byId[topicId])topics.set(topicId,{topicId,name:topicName(topicId),attempts:0,independentCorrect:0,assistedCorrect:0,wrong:0,lastWrongAt:null,daysAfterWrong:new Set(),days:new Set()});
 const topicList=[...topics.values()].map(topic=>{
  const occasions=topic.lastWrongAt?topic.daysAfterWrong.size:topic.days.size;
  const auto=occasions>=2?'mastered':'learning';
  const override=overrides[topic.topicId];
  let review=null;
  if(topic.lastWrongAt&&occasions<REVIEW_STEPS.length){
   const dueDate=localDate(Date.parse(topic.lastWrongAt)+REVIEW_STEPS[occasions]*DAY);
   review={step:occasions+1,dueDate,due:dueDate<=today};
  }else if(!topic.lastWrongAt&&auto==='learning'&&topic.lastOnlineSuccess){
   const dueDate=localDate(Date.parse(topic.lastOnlineSuccess)+DAY);
   review={step:1,dueDate,due:dueDate<=today};
  }
  return {topicId:topic.topicId,name:topic.name,attempts:topic.attempts,independentCorrect:topic.independentCorrect,assistedCorrect:topic.assistedCorrect,wrong:topic.wrong,independentOccasions:occasions,state:override?.state||auto,autoState:auto,overridden:Boolean(override),review:override?.state==='mastered'?null:review};
 }).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
 const byQuestion=new Map();
 for(const event of events){const key=JSON.stringify([event.source,questionIdentity(event)]);const list=byQuestion.get(key)||[];list.push(event);byQuestion.set(key,list);}
 const turnedAround=[];
 for(const list of byQuestion.values()){
  const firstWrong=list.findIndex(e=>e.result==='wrong');
  if(firstWrong<0)continue;
  const later=list.slice(firstWrong+1).find(e=>e.result==='correct'&&e.assisted===false);
  if(later)turnedAround.push({questionKey:later.questionKey,source:later.source,topicId:later.topicId,name:later.topicId?topicName(later.topicId):'',prompt:String(later.prompt||'').slice(0,80),at:later.at});
 }
 const practice=events.filter(e=>e.source!=='paper');
 const lastAssistedDay=new Map(),improved=new Map();
 for(const e of practice){
  if(!e.topicId||e.result==='self')continue;
  if(e.assisted)lastAssistedDay.set(e.topicId,localDate(e.at));
  else if(e.result==='correct'&&lastAssistedDay.has(e.topicId)&&lastAssistedDay.get(e.topicId)<localDate(e.at)){
   improved.set(e.topicId,{topicId:e.topicId,name:topicName(e.topicId),assistedDay:lastAssistedDay.get(e.topicId),independentDay:localDate(e.at)});
   lastAssistedDay.delete(e.topicId);
  }
 }
 const assistedToIndependent=[...improved.values()].sort((a,b)=>b.independentDay.localeCompare(a.independentDay));
 const days=new Set(practice.map(e=>localDate(e.at)));
 let streak=0,cursor=Date.parse(today+'T12:00:00+08:00');
 if(!days.has(today))cursor-=DAY;
 while(days.has(localDate(cursor))){streak++;cursor-=DAY;}
 const active=diagnosisRecords.filter(r=>r.selfStudy&&r.status==='active'&&taxonomy.graphForDiagnosis(r)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0];
 const activeTopic=active?.session.targets[0];
 return {
  currentSelfStudy:activeTopic?{id:active.id,topicId:activeTopic,name:topicName(activeTopic)}:null,
  diagnosisAttempts:practice.filter(e=>e.source==='diagnosis').length,selfStudyAttempts:practice.filter(e=>e.source==='selfStudy').length,assistedToIndependent,
  today,streak,practiceDays:days.size,
  independentCorrect:practice.filter(e=>e.result==='correct'&&!e.assisted).length,
  assistedCorrect:practice.filter(e=>e.result==='correct'&&e.assisted).length,
  practiceWrong:practice.filter(e=>e.result==='wrong').length,
  practiceAttempts:practice.length,
  masteredCount:topicList.filter(t=>t.state==='mastered').length,
  topics:topicList,
  reviewDue:topicList.filter(t=>t.review?.due),
  reviewUpcoming:topicList.filter(t=>t.review&&!t.review.due),
  turnedAround:turnedAround.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,30),
  events,
  pendingPapers:answers.filter(a=>a.reviewStatus!=='confirmed').map(a=>({answerId:a.id,at:a.collectedAt||a.createdAt}))
 };
}
// The child never sees accuracy or rankings; only effort, growth and next steps.
function childGrowth(growth){
 return {currentSelfStudy:growth.currentSelfStudy,diagnosisAttempts:growth.diagnosisAttempts,selfStudyAttempts:growth.selfStudyAttempts,assistedToIndependent:growth.assistedToIndependent,today:growth.today,streak:growth.streak,practiceDays:growth.practiceDays,independentCorrect:growth.independentCorrect,masteredCount:growth.masteredCount,
  mastered:growth.topics.filter(t=>t.state==='mastered').map(t=>({topicId:t.topicId,name:t.name})),
  learning:growth.topics.filter(t=>t.state!=='mastered').map(t=>({topicId:t.topicId,name:t.name,independentOccasions:Math.min(2,t.independentOccasions)})),
  reviewDue:growth.reviewDue.map(t=>({topicId:t.topicId,name:t.name})),
  turnedAround:growth.turnedAround.slice(0,10).map(t=>({name:t.name,prompt:t.prompt,at:t.at}))};
}
function parentGrowth(growth){const {events,pendingPapers,...rest}=growth;return rest;}

function weekStartOf(value=new Date()){
 const day=localDate(value),noon=Date.parse(day+'T12:00:00+08:00');
 const weekday=(new Date(noon).getUTCDay()+6)%7;
 return localDate(noon-weekday*DAY);
}
function weeklyNumbers(growth,stats,weekStart){
 const start=Date.parse(weekStart+'T00:00:00+08:00'),end=start+7*DAY;
 const days=new Map(Array.from({length:7},(_,i)=>[localDate(start+i*DAY),{independentCorrect:0,assistedCorrect:0,selfAssessed:0,practiceWrong:0,paperCorrect:0,paperWrong:0,paperPending:0,pendingSubmissions:0}]));
 for(const submission of growth.pendingPapers||[]){
  const t=Date.parse(submission.at);
  if(t>=start&&t<end)days.get(localDate(t)).pendingSubmissions++;
 }
 const questions=new Map(),topicDays=new Map();
 for(const event of growth.events){
  const t=Date.parse(event.at);
  if(t>=end||!Number.isFinite(t))continue;
  const day=localDate(t),topicId=event.topicId;
  const key=JSON.stringify([day,event.source==='paper'?'paper':'online',questionIdentity(event)]);
  const previous=questions.get(key);
  if(topicId&&['correct','wrong'].includes(event.result)){
   const history=topicDays.get(topicId)||new Set();
   if(event.result==='wrong')history.clear();
   else if(event.assisted===false)history.add(day);
   topicDays.set(topicId,history);
  }
  const topicIds=new Set(previous?.topicIds);
  if(topicId)topicIds.add(topicId);
  questions.set(key,{...event,day,topicIds,confidence:event.confidence??null});
 }
 const inWeek=[...questions.values()].filter(e=>e.day>=weekStart).sort((a,b)=>a.at.localeCompare(b.at));
 const practice=inWeek.filter(e=>e.source!=='paper'),paper=inWeek.filter(e=>e.source==='paper'&&e.result!=='pending');
 const topicCounts=new Map();
 const evidence=inWeek.map((e,i)=>{
  const day=days.get(e.day);
  const measure=e.source==='paper'?(e.result==='pending'?'paperPending':e.result==='correct'?'paperCorrect':'paperWrong'):e.result==='self'?'selfAssessed':e.result==='wrong'?'practiceWrong':e.assisted?'assistedCorrect':'independentCorrect';
  day[measure]++;
  const ref='Q'+(i+1);
  for(const id of e.topicIds){
   if(!['correct','wrong'].includes(e.result)||!taxonomy.graph.byId[id])continue;
   const entry=topicCounts.get(id)||{topicId:id,name:topicName(id),independentDays:Math.min(2,topicDays.get(id)?.size||0),questions:0,needsReview:0,refs:[]};
   entry.questions++;
   if(e.result==='wrong'||e.assisted)entry.needsReview++;
   entry.refs.push(ref);topicCounts.set(id,entry);
  }
  const refs=new Map();
  for(const page of e.textbookRefs||[]){
   if(!['related','source','answer'].includes(page?.relation)||!/^[a-f0-9]{64}$/.test(page.bookId)||!Number.isInteger(page.pdfPage)||page.pdfPage<1)continue;
   const {bookId,pdfPage,title,unit,relation,printedPage,edition}=page;
   refs.set(JSON.stringify([bookId,pdfPage,relation,page.itemNo]),{bookId,pdfPage,title,unit,relation,printedPage,edition,...(page.itemNo?{itemNo:page.itemNo,box:page.box}:{})});
  }
  return {ref,day:e.day,at:e.at,source:({practice:'练习',diagnosis:'诊断',selfStudy:'自学',paper:'作业',followup:'追练'})[e.source],diagnosisId:e.diagnosisId,trainingId:e.trainingId,answerId:e.answerId,questionKey:e.questionKey,questionNo:e.questionNo,topicIds:[...e.topicIds],topic:[...e.topicIds].map(topicName).join('、')||'未标记知识点',prompt:String(e.prompt||'').slice(0,100),result:e.result==='correct'?'对':e.result==='self'?'已自评':e.result==='pending'?'待核对':'错',assisted:e.assisted,hintLevel:e.hintLevel,confidence:e.confidence,textbookRefs:[...refs.values()]};
 });
 const topicProgress=[...topicCounts.values()].sort((a,b)=>b.needsReview-a.needsReview||a.independentDays-b.independentDays||a.name.localeCompare(b.name,'zh-CN'));
 return {
  weekStart,
  diagnosisAttempts:practice.filter(e=>e.source==='diagnosis').length,selfStudyAttempts:practice.filter(e=>e.source==='selfStudy').length,
  daily:[...days].map(([day,counts])=>({day,...counts})),
  topicProgress,
  practiceAttempts:practice.length,
  practiceDays:new Set(practice.map(e=>localDate(e.at))).size,
  independentCorrect:practice.filter(e=>e.result==='correct'&&!e.assisted).length,
  assistedCorrect:practice.filter(e=>e.result==='correct'&&e.assisted).length,
  practiceWrong:practice.filter(e=>e.result==='wrong').length,
  paperQuestions:paper.length,
  paperCorrect:paper.filter(e=>e.result==='correct').length,
  paperPending:evidence.filter(e=>e.result==='待核对').length,
  pendingSubmissions:[...days.values()].reduce((n,d)=>n+d.pendingSubmissions,0),
  confidentButWrong:practice.filter(e=>e.result==='wrong'&&e.confidence===3).length,
  turnedAround:growth.turnedAround.filter(t=>{const time=Date.parse(t.at);return time>=start&&time<end;}).length,
  evidence
 };
}
async function resolveReportEvidence(pointer,topicId,{reports,answers,trainings,practiceRecords}){
 const stale=()=>Object.assign(new Error('周报建议或原题已变化，请重新打开周报'),{status:409});
 const report=reports.find(row=>row.weekStart===pointer.weekStart),suggestion=report?.numbers?.suggestion;
 const item=report?.numbers?.evidence?.find(row=>row.ref===pointer.ref);
 if(!item||suggestion?.ref!==item.ref||suggestion.topicId!==topicId||!item.topicIds?.includes(topicId)||!report.citations?.includes(item.ref)||
    (item.answerId||item.trainingId)!==pointer.sourceId)throw stale();
 if(item.questionKey?item.questionKey!==pointer.questionKey:!item.prompt||!item.questionNo||item.questionNo!==pointer.questionNo)throw stale();
 const archivedPages=(item.textbookRefs||[]).filter(page=>['source','related'].includes(page.relation));
 let prompt,choices,figure,currentPages=[];
 if(item.answerId){
  const answer=await answers.getPost(item.answerId);
  const question=answer.review?.find(q=>q.questionNo===item.questionNo);
  if(answer.reviewStatus!=='confirmed'||!question||!confirmedTopicRefs(question.topicRefs).some(ref=>ref.topicId===topicId))throw stale();
  if(item.source==='追练'){
   const correction=question.childCorrection, follow=correction?.followUp;
   if(!follow || follow.key!==item.questionKey || follow.topicId!==topicId ||
     !correction.followUpAttempts?.some(a=>a.at===item.at && (a.result==='correct'?'对':'错')===item.result))throw stale();
   ({prompt,choices,figure}=follow);
  }else{
   prompt=question.questionText||question.prompt||question.question||'';
   currentPages=question.textbookRefs||[];
   const result=question.result==='正确'?'对':['错误','部分正确','未作答'].includes(question.result)?'错':'待核对';
   if(result!==item.result)throw stale();
  }
 }else{
  const training=await trainings.get(item.trainingId);
  const question=item.questionKey?training.questions.find((q,i)=>questionKeyOf(training,q,i)===item.questionKey):training.questions[Number(item.questionNo)-1];
  if(training.status!=='approved'||question?.topicId!==topicId)throw stale();
  ({prompt,choices,figure}=question);
  if(archivedPages.length){
   const [records,trainingList]=await Promise.all([practiceRecords(),trainings.list()]);
   const key=questionKeyOf(training,question,training.questions.indexOf(question));
   const events=practiceEvents(records,trainingList);
   const attempt=events.findLast(e=>e.trainingId===training.id&&e.questionKey===key&&e.topicId===topicId&&localDate(e.at)===item.day&&
    (item.at?e.at===item.at:Date.parse(e.at)<=Date.parse(report.createdAt)));
   currentPages=attempt?.textbookRefs||[];
  }
 }
 if(String(prompt||'').slice(0,100)!==item.prompt)throw stale();
 const textbookRefs=archivedPages.map(page=>{
  const current=currentPages.find(p=>p.bookId===page.bookId&&p.pdfPage===page.pdfPage&&p.relation===page.relation&&
   (!page.itemNo||(p.itemNo===page.itemNo&&JSON.stringify(p.box)===JSON.stringify(page.box))));
  if(!current)throw stale();
  const {bookId,pdfPage,title,unit,relation,printedPage,edition}=current;
  return {bookId,pdfPage,title,unit,relation,printedPage,edition,...(current.itemNo?{itemNo:current.itemNo,box:current.box}:{})};
 });
 return {source:item.source,questionNo:item.questionNo,day:item.day,result:item.result,assisted:item.assisted,prompt,
  ...(choices?{choices}:{}),...(figure?{figure}:{}),textbookRefs};
}
function reportPrompt(numbers){
 const {evidence:allEvidence,topicProgress,...summary}=numbers;
 const evidence=reportEvidence(allEvidence);
 summary.topicProgress=(topicProgress||[]).map(({refs,...counts})=>counts);
 return [
  '你在帮家长写孩子本周数学学习的周报。所有数字已经由程序算好，你不能改写、推算或新增任何数字。',
  '只输出 JSON：{"observations":[{"refs":["Q1"]}],"childMessage":"给孩子的一两句话","suggestion":{"topicId":"证据中的知识点ID","ref":"建议所依据的 Q 编号"}}。没有合适的短练知识点时 suggestion 为 null。',
  '为家长选择最多四组值得关注的证据。每组引用同一作答结果和知识点，可组合多天的相关记录。服务端按引用计算数量和展示事实。没有证据就给空数组。只有 canSuggestPractice 为 true 的题可用来建议短练，其余题仍可用于观察。没有合适来源时 suggestion 填 null。',
  'childMessage 夸具体的努力过程（例如坚持练习、自己检查、讲清思路），不提分数、正确率或排名，不夸“聪明”。',
  '程序统计：'+JSON.stringify(summary),
  '证据：'+JSON.stringify(evidence)
 ].join('\n');
}
function reportEvidence(evidence){
 return evidence.slice(-40).map(({ref,day,source,topic,topicIds,prompt,result,assisted,hintLevel,textbookRefs,trainingId,answerId,questionKey,questionNo})=>({
  ref,day,source,topic,topicIds,prompt,result,assisted,hintLevel,
  canSuggestPractice:Boolean((trainingId||answerId)&&(questionKey||questionNo&&prompt)&&topicIds?.length&&['对','错'].includes(result)),
  pages:(textbookRefs||[]).map(({title,pdfPage,relation})=>({title,pdfPage,relation}))
 }));
}
function parseReport(text,numbers){
 let data;try{const match=String(text||'').match(/\{[\s\S]*\}/);data=JSON.parse(match?match[0]:text);}catch{throw Object.assign(new Error('AI 周报格式无效，请重试'),{status:502});}
 const facts=new Map(reportEvidence(numbers.evidence).map(e=>[e.ref,e]));
 const invalid=message=>Object.assign(new Error(message),{status:502});
 if(!data||Object.keys(data).some(key=>!['observations','childMessage','suggestion'].includes(key))||!Array.isArray(data.observations)||data.observations.length>4||(!data.observations.length&&facts.size))throw invalid('AI 周报缺少有效的观察引用，请重试');
 const citations=[],observations=[];
 for(const observation of data.observations){
  const refs=observation?.refs;
  if(!observation||Object.keys(observation).some(key=>key!=='refs'))throw invalid('AI 观察应仅选择已记录的题目，请重试');
  if(!Array.isArray(refs)||!refs.length||refs.length>5||refs.some(ref=>!facts.has(ref)))throw invalid('AI 周报引用了不存在的题目，请重试');
  const entries=refs.map(ref=>facts.get(ref)),first=entries[0];
  const label=e=>e.result==='已自评'?'对照参考自评':e.result==='待核对'?'纸面待核对':e.source==='作业'?(e.result==='错'?'纸面做错':'纸面做对'):e.result==='错'?'练习做错':e.assisted?'借助后做对':'独立做对';
  if(new Set(refs).size!==refs.length||refs.some(ref=>citations.includes(ref))||entries.some(e=>e.topic!==first.topic||label(e)!==label(first)))throw invalid('AI 观察所引题目的结果或知识点不一致，请重试');
  observations.push({refs,summary:first.topic+'，'+label(first)+' '+entries.length+' 题次（'+refs.join('、')+'）。'});
  citations.push(...refs);
 }
 const narrative=observations.map(o=>o.summary).join('\n')||'本周尚无已记录的作答。';
 const childMessage=String(data.childMessage||'').trim().slice(0,300);
 if(!childMessage)throw invalid('AI 周报内容不完整，请重试');
 if(/正确率|分数|排名|第[一二三]名|\d+\s*分/.test(childMessage))throw Object.assign(new Error('给孩子的话不应出现分数或排名，请重试'),{status:502});
 const suggestion=data.suggestion;
 if(suggestion){
  const topic=numbers.topicProgress?.find(t=>t.topicId===suggestion.topicId&&t.refs.includes(suggestion.ref));
  if(!topic||!citations.includes(suggestion.ref))throw Object.assign(new Error('AI 短练建议与所引作答不符，请重试'),{status:502});
 }
 return {narrative,observations,childMessage,citations,suggestion:suggestion&&facts.get(suggestion.ref)?.canSuggestPractice?{topicId:suggestion.topicId,ref:suggestion.ref}:null};
}

module.exports={onlineFormat,checkAnswer,hintMaterial,hintPrompt,leaksAnswer,SAFE_HINTS,explainPrompt,singleQuestion,deriveGrowth,childGrowth,parentGrowth,weekStartOf,weeklyNumbers,reportPrompt,parseReport,resolveReportEvidence,questionKeyOf,localDate,judgment};
