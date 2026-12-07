const {suggestTopics}=require('./pi-topic-mapper.cjs');
const {confirmedTopicRefs}=require('./topic-refs.cjs');
const {bankFigure}=require('./practice-bank-figures.cjs');
const {checkQuestion}=require('./practice-checks.cjs');
function registerLearningHandlers({ handle, taxonomy, learning, answers, trainings, studentId, credentials, actor, commitChecked, guard, rasterizeFigure, resolveMaterials, verifyMaterials, loadGenerationImages, curriculum, automaticPractice = () => false }) {
  const illustratedTopics=new Set(taxonomy.eligibleQuestions.filter(question=>question.figure||question.choices?.some(choice=>choice.figure)||bankFigure(question.id)).map(question=>question.topicId));
  const selfStudyTopics=new Set(taxonomy.selfStudyQuestions.map(q=>q.topicId));
  handle('learning:catalog', input => {
    const page=taxonomy.searchTopics(input);
    return {version:taxonomy.version,total:taxonomy.topics.length,questionCount:taxonomy.eligibleQuestions.length,nextOffset:page.nextOffset,topics:page.topics.map(({id,name,domain,grade,semester,chapter,type,description,mastery_criteria,standards,external})=>({id,name,domain,grade,semester,chapter,type,description,mastery_criteria,standards,external,...(input?.selfStudy?{canSelfStudy:selfStudyTopics.has(id)}:{}),illustratedBank:illustratedTopics.has(id)}))};
  });
  handle('learning:graph', ids => {
    if(!Array.isArray(ids)||ids.length>1000)throw new Error('知识点选择无效');
    ids.forEach(taxonomy.getTopic);
    const selected=new Set(ids.slice(0,30));
    for(let depth=0;depth<2;depth++)for(const id of [...selected])for(const edge of taxonomy.graph.prereqs[id])if(selected.size<75)selected.add(edge.id);
    return {nodes:[...selected].map(id=>({id,name:taxonomy.getTopic(id).name,grade:taxonomy.getTopic(id).grade})),edges:taxonomy.dependencies.filter(edge=>selected.has(edge.topicId)&&selected.has(edge.prerequisiteId))};
  });
  handle('learning:suggest-topics',async input=>{
    const record=await answers.getPost(input.answerId);
    if(record.subject&&record.subject!=='数学')throw new Error('目前仅自动关联数学知识点');
    if(input.expectedRevision!==record.reviewRevision)throw Object.assign(new Error('批阅已变化，请重新打开'),{status:409});
    const question=record.review.find(q=>q.questionNo===input.questionNo);if(!question)throw new Error('题号不存在');
    const result=await suggestTopics({question,curriculum:await curriculum?.(),...await credentials()});
    const current=await answers.getPost(record.id);if(current.reviewRevision!==record.reviewRevision)throw Object.assign(new Error('匹配期间批阅已变化，请重新打开'),{status:409});
    return {...result,answerId:record.id,questionNo:question.questionNo,reviewRevision:record.reviewRevision};
  });
  handle('learning:bind',async input=>{
    const record=await answers.getPost(input.answerId);
    if(record.subject&&record.subject!=='数学')throw new Error('首版只关联数学试题');
    if(input.expectedRevision!==record.reviewRevision)throw new Error('批阅已变化，请重新打开后关联');
    if(!Array.isArray(input.topicIds)||input.topicIds.length>12)throw new Error('最多关联12个知识点');
    const question=record.review.find(q=>q.questionNo===input.questionNo);
    if(!question)throw new Error('题号不存在');
    question.topicRefs=[...new Set(input.topicIds)].map(id=>{
      taxonomy.getTopic(id);
      return {topicId:id,sourceVersion:taxonomy.version,status:'confirmed',originalLabel:question.knowledgePoints.join('、'),...(input.method==='pi'?{method:'pi'}:{})};
    });
    return answers.saveReview(record.id,record.review,record.reviewStatus==='confirmed',record.trainingId);
  });
  const {buildPracticeContext,assertPracticeContextIntegrity,assertPracticeSourcesCurrent}=require('./practice-context.cjs');
  const {prepareCheckedPractice,withPracticePermit}=require('./ai-practice-service.cjs');
  const {completeWithPi}=require('./pi-runtime.cjs');
  const resolveReportEvidence=async(pointer,topicId)=>require('./practice-coaching.cjs').resolveReportEvidence(pointer,topicId,{reports:await learning.reports(studentId()),answers,trainings,practiceRecords:()=>learning.ofKind(studentId(),'practice')});
  const deps=()=>({taxonomy,studentId:studentId(),resolveCause:ref=>answers.causeEvidence(ref.answerId,ref.questionNo),resolveReportEvidence,resolvePrerequisite:()=>learning.list(studentId()),resolveMaterials,verifyMaterials});
  trainings.assertSources=context=>assertPracticeSourcesCurrent(context,{...deps(),allowSingle:context.count===1});
  const requireParent=()=>{if(actor().role!=='parent')throw Object.assign(new Error('只有家长可以准备或核对练习'),{status:403});};
  async function runPreparation(context,questions,priorReport,itemRequest,repair=false,preserveItemIds,previousCount){
    requireParent();const current=actor();let config;
    const history=await trainings.list();
    const prior=history.flatMap(r=>r.questions.filter(q=>q.topicId===context.topic.id));
    const avoidQuestions=[...new Set(prior.map(q=>q.questionId).filter(Boolean))];
    const reviewQuestions=context.request.review?history.filter(r=>r.status==='approved').flatMap(r=>r.questions.filter(q=>q.topicId===context.topic.id)):[];
    return withPracticePermit(current.tenantId,()=>prepareCheckedPractice({context,questions,repair,priorReport,itemRequest,preserveItemIds,previousCount},{signal:current.signal,onProgress:current.onPracticeProgress,rasterizeFigure,loadGenerationImages,avoidQuestions,reviewQuestions,complete:async input=>completeWithPi({...await(config ||= credentials()),...input})}));
  }
  async function releaseChecked(record) {
    if (record.status !== 'draft' || !automaticPractice() || !await trainings.canAutoPublish(record)) return record;
    try { return await trainings.setStatus(record.id,'approved'); }
    catch (error) { if ([409,422].includes(error.status)) return record; throw error; }
  }
  async function prepareTraining(request){
    requireParent();const context=await buildPracticeContext(request,deps());
    const prepared=await runPreparation(context);
    return commitChecked(async()=>{await guard();await assertPracticeSourcesCurrent(context,deps());return releaseChecked(await trainings.createChecked(prepared));});
  }
  handle('training:prepare-checked',prepareTraining);
  for(const mode of ['bank','ai'])handle(mode==='ai'?'training:generate-ai':'training:generate',topic=>{
    const selected=taxonomy.topics.find(candidate=>candidate.id===topic||candidate.name===topic);
    if(!selected)throw new Error('请选择标准数学知识点后准备短练');
    return prepareTraining({topicId:selected.id,mode,presentation:mode==='bank'&&illustratedTopics.has(selected.id)?'visual':'auto'});
  });
  handle('training:recheck',async(id,expectedSnapshot,repair=false)=>{
    requireParent();const record=await trainings.get(id);
    const {snapshotOf}=require('./record-snapshot.cjs');
    if(snapshotOf(record)!==expectedSnapshot)throw Object.assign(new Error('练习已变化，请重新打开'),{status:409});
    if(record.status==='approved')throw new Error('已发布练习请先另存草稿');
    if(!record.context)throw new Error('旧草稿请逐题人工核对，或选择标准知识点重新准备');
    assertPracticeContextIntegrity(record.context);
    const context=await buildPracticeContext(record.context.request,deps());
    const itemRequest=typeof repair==='object'&&repair!==null?repair:null;
    if(itemRequest&&(!['revise','replace','recheck'].includes(itemRequest.action)||!record.questions.some(q=>q.itemId===itemRequest.itemId)))throw new Error('请选择草稿中需要处理的一道题');
    const priorReport=trainings.validSignature(record)&&trainings.matchingChecks(record)?record.quality:null;
    const prepared=await runPreparation(context,record.questions,priorReport,itemRequest,repair===true);
    const itemJobId=actor().practiceItemJobId;
    return commitChecked(async()=>{await guard();await assertPracticeSourcesCurrent(context,deps());return trainings.attachChecks(id,expectedSnapshot,prepared,itemJobId);});
  });
  const recoveringDrafts=new Map();
  handle('training:recover-draft',async({trainingId,snapshot,fill,request}={})=>{
    requireParent();
    if(typeof fill!=='boolean')throw new Error('请选择保留或补齐练习');
    const {snapshotOf}=require('./record-snapshot.cjs');
    const {retainedPracticeItems}=require('./training-store.cjs');
    const record=await trainings.get(trainingId);
    const assertLatest=latest=>{
      if(snapshotOf(latest)!==snapshot||latest.status!=='draft')throw Object.assign(new Error('练习已变化，请重新打开'),{status:409});
    };
    assertLatest(record);
    if(!record.context||!trainings.validSignature(record)||!trainings.matchingChecks(record))throw new Error('请先检查当前练习的题目和来源');
    assertPracticeContextIntegrity(record.context);
    if(request&&(!fill||request.topicId!==record.context.topic.id))throw new Error('请选择原知识点以保留合格题');
    const recoveryKey=require('./practice-context.cjs').hash({trainingId,snapshot,fill,request});
    const existing=(await trainings.list()).find(draft=>draft.recoveryKey===recoveryKey);
    if(existing)return existing;
    if(recoveringDrafts.has(recoveryKey))return recoveringDrafts.get(recoveryKey);
    const work=(async()=>{
    let retained=retainedPracticeItems(record);
    if(!retained.length&&!request)throw new Error('还没有可保留的题，请编辑原题或调整出题要求');
    if(!fill){
      if(retained.length<3)throw new Error('合格题不足三道，请只补缺题');
      if(record.context.questionTypes?.some(type=>!retained.some(q=>q.questionType===type)))throw new Error('合格题缺少已选题型，请只补缺题');
      const ids=new Set(retained.map(q=>q.itemId));
      if(record.context.causes.some((_,index)=>!record.quality.group?.causeCoverage?.some(coverage=>coverage.causeIndex===index&&coverage.status==='pass'&&coverage.itemIds.some(id=>ids.has(id)))))throw new Error('合格题缺少已确认错因的覆盖，请只补缺题');
    }
    const context=await buildPracticeContext(request||{...record.context.request,count:fill?record.context.count:retained.length},deps());
    if(request){
      const compatible=retained.filter(q=>{
        if(checkQuestion(q,context).some(check=>check.status==='fail'))return false;
        if(context.presentation===record.context.presentation||context.presentation==='auto')return true;
        const illustrated=Boolean(q.figure||q.choices?.some(choice=>choice.figure));
        return context.presentation==='visual'?illustrated:!illustrated;
      });
      const requiredTypes=context.questionTypes||[];
      const selected=new Set(requiredTypes.map(type=>compatible.find(q=>q.questionType===type)).filter(Boolean));
      const limit=context.count-(requiredTypes.length-selected.size);
      for(const q of compatible){
        if(selected.size>=limit)break;
        selected.add(q);
      }
      retained=compatible.filter(q=>selected.has(q));
    }
    const prepared=retained.length
      ?await runPreparation(context,retained,record.quality,null,fill,retained.map(q=>q.itemId),record.context.count)
      :await runPreparation(context);
    if(prepared.quality.state==='blocked'||prepared.shortage||prepared.quality.group?.status!=='pass'){
      throw new Error(prepared.quality.repairIssue||prepared.quality.group?.reason||'暂时无法补齐，已保留原草稿');
    }
    return commitChecked(async()=>{
      await guard();assertLatest(await trainings.get(trainingId));await assertPracticeSourcesCurrent(context,deps());
      return releaseChecked(await trainings.createChecked({...prepared,revisionOf:trainingId,recoveryKey}));
    });
    })();
    recoveringDrafts.set(recoveryKey,work);
    try{return await work;}finally{recoveringDrafts.delete(recoveryKey);}
  });
  handle('training:confirm-manual',(id,items,expectedSnapshot)=>{requireParent();return trainings.confirmManual(id,items,expectedSnapshot,actor());});
  handle('learning:confirm-cause', input => answers.confirmCause(input.answerId,input,actor()));
  handle('learning:list',()=>learning.list(studentId()));
  handle('learning:get',id=>learning.get(studentId(),id));
  handle('learning:start',async input=>{
    let origin=null;
    if(input.origin?.answerId){
      const record=await answers.getPost(input.origin.answerId);
      if(record.subject&&record.subject!=='数学')throw new Error('首版只诊断数学试题，请重新核对学科');
      if(record.reviewStatus!=='confirmed')throw new Error('请先确认批阅');
      const question=record.review.find(q=>q.questionNo===input.origin.questionNo);
      if(!question)throw new Error('原错题已变化');
      const confirmed=confirmedTopicRefs(question.topicRefs).map(ref=>ref.topicId);
      if(!input.topicIds?.length||input.topicIds.some(id=>!confirmed.includes(id)))throw new Error('请先关联错题的标准知识点');
      origin={answerId:record.id,questionNo:question.questionNo,reviewRevision:record.reviewRevision,sourceSnapshot:{title:record.title,questionText:question.questionText,pageCount:record.pageOrder?.length}};
    }
    return learning.start(studentId(),{...input,origin});
  });
  handle('learning:answer',(id,input)=>learning.answer(studentId(),id,input,actor()));
  handle('learning:undo',id=>learning.undo(studentId(),id));
  handle('learning:abandon',id=>learning.abandon(studentId(),id));
  handle('learning:remove',id=>learning.remove(studentId(),id));
  handle('learning:practice',async input=>{
    if(input?.topicIds?.length!==1)throw new Error('每组短练请选择一个标准知识点');
    const [topicId]=input.topicIds;
    return prepareTraining({topicId,mode:'bank',count:input.count,diagnosisId:input.diagnosisId,presentation:illustratedTopics.has(topicId)?'visual':'auto'});
  });
  handle('learning:help-list',key=>learning.listHelp(studentId(),key));
  handle('learning:help-save',async input=>{if(input.trainingId)await trainings.get(input.trainingId);return learning.saveHelp(studentId(),input);});
  handle('training:update',(id,questions)=>trainings.update(id,questions));
  return async function generateFollowUp(topicId) {
    const current = actor();
    const context = await buildPracticeContext({topicId,count:1,mode:'ai'}, {...deps(),allowSingle:true});
    const deadline = AbortSignal.timeout(90000);
    const signal = current.signal ? AbortSignal.any([deadline,current.signal]) : deadline;
    return withPracticePermit(current.tenantId,async()=>{
      const config = await credentials();
      return prepareCheckedPractice({context},{callBudget:3,signal,rasterizeFigure,loadGenerationImages,
        complete:async input=>{
          await guard();
          if (!automaticPractice()) throw Object.assign(new Error('本家庭已关闭自动追练'),{status:409});
          return completeWithPi({...config,...input});
        }});
    });
  };
}
module.exports={registerLearningHandlers};
