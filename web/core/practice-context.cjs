const {createHash}=require('node:crypto');
const {validQuestionType,identifyQuestionType}=require('./practice-question-types.cjs');
const {confirmedTopicRefs}=require('./topic-refs.cjs');
const {canReorderPracticeChoices}=require('./diagnosis-choice-view.cjs');
const POLICY_VERSION='1';
const policies={
 cnm_p001:{skills:['count','neighbor'],min:1,max:5},
 cnm_p003:{skills:['count','ordinal'],min:1,max:5,directions:['left']},
 cnm_p006:{skills:['add'],min:0,max:5},
 cnm_p010:{skills:['add'],min:0,max:10},
 cnm_p012:{skills:['add_chain','subtract_chain'],min:0,max:10},
 cnm_p013:{skills:['add_sub'],min:0,max:10}
};
function fail(message,status=422){return Object.assign(new Error(message),{status});}
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,canonical(value[k])]));return value;}
function hash(value){return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');}
function practiceTaskKey(question,{legacy=false}={}){
 const choices=!legacy&&canReorderPracticeChoices(question) ?
  question.choices.map(({text,figure})=>hash({text,figure})).sort() : question.choices||null;
 return hash({prompt:question.prompt.trim().toLocaleLowerCase('zh-CN'),figure:question.figure||null,choices});
}
function causeSourceHash(record,question,pageHashes){
 return hash({answerId:record.id,studentId:record.studentId,subject:record.subject,pageOrder:record.pageOrder,pages:pageHashes,rotations:(record.pageOrder||[]).map(file=>record.images?.find(i=>i.file===file)?.rotation||0),questionNo:question.questionNo,result:question.result,errorType:question.errorType,knowledgePoints:question.knowledgePoints||[],topicRefs:(question.topicRefs||[]).map(r=>({topicId:r.topicId,sourceVersion:r.sourceVersion,status:r.status})),studentAnswer:question.studentAnswer,correctAnswer:question.correctAnswer,solutionSummary:question.solutionSummary});
}
function eligibleCause(e,ref,{studentId,topicId,taxonomy,includeQuestion}){
 const {record,question,pageHashes}=e||{};
 if(!record||!question)throw fail('找不到指定错因记录');
 if(record.studentId!==studentId)throw fail('错因不属于当前学生',403);
 if(record.id!==ref.answerId||question.questionNo!==ref.questionNo)throw fail('错因引用不匹配');
 if(record.reviewRevision!==ref.reviewRevision)throw fail('批阅已变化，请重新选择错因',409);
 const cc=question.causeConfirmation;
 const states=[question.recognition,question.solutionCheck].map(s=>s?.status||s?.state);
 if(record.reviewStatus!=='confirmed'||question.result==='正确'||!['错误','部分正确','未作答'].includes(question.result)||states.some(s=>['needs_review','conflict','pending'].includes(s))||question.assessment?.status==='pending')throw fail('请先核对可判定的原题与批阅');
 if(cc?.status!=='confirmed'||!String(cc.note||'').trim()||cc.sourceHash!==causeSourceHash(record,question,pageHashes))throw fail('错因尚未确认或原题已变化，请重新核对');
 if(!confirmedTopicRefs(question.topicRefs).some(r=>r.topicId===topicId))throw fail('错因未关联到所选标准知识点');
 const questionType=validQuestionType(cc.questionType)?cc.questionType:identifyQuestionType(question);
 return {sourceRef:{answerId:record.id,questionNo:question.questionNo,reviewRevision:record.reviewRevision},errorType:cc.errorType||question.errorType,note:String(cc.note).slice(0,200),studentAnswer:question.studentAnswer||'',referenceAnswer:question.correctAnswer||'',sourceHash:cc.sourceHash,
  ...(question.textbookRefs?.length?{textbookRefs:question.textbookRefs.filter(ref=>ref.relation==='source'||ref.relation==='related').map(({relation,bookId,pdfPage})=>({relation,bookId,pdfPage}))}:{}),
  ...(includeQuestion?{questionText:question.questionText||'',questionType}:{})};
}
function prerequisiteEvidence(topicId,rows,{studentId,diagnosisId,taxonomy}){
 const valid=(rows||[]).filter(r=>r.studentId===studentId&&r.sourceVersion===taxonomy.version&&r.status!=='abandoned');
 let selected=valid;
 if(diagnosisId){selected=valid.filter(r=>r.id===diagnosisId);if(!selected.length)throw fail('指定诊断不存在或版本已变化',409);}
 const direct=selected.filter(r=>r.evidence?.[topicId]?.source==='direct');
 const refs=xs=>xs.map(r=>({diagnosisId:r.id,state:r.evidence[topicId].state,source:r.evidence[topicId].source,unconfirmed:(r.summary?.unconfirmed||[]).includes(topicId)}));
 if(direct.length){
  const sourceRef=refs(direct),states=new Set(sourceRef.map(r=>r.state)),pending=sourceRef.some(r=>r.unconfirmed);
  return {state:pending||states.size!==1?'unknown':sourceRef[0].state,evidenceSource:'direct',sourceRef,reason:pending?'待确认':states.size!==1?'诊断证据冲突，请复测':''};
 }
 const inferred=selected.filter(r=>r.evidence?.[topicId]?.source==='inferred');
 return inferred.length?{state:'mastered',evidenceSource:'inferred',sourceRef:refs(inferred),reason:'先修关系推断，未直接作答'}:{state:'unknown',evidenceSource:'unknown',sourceRef:null,reason:'尚无直接证据'};
}
async function buildPracticeContext(input,{taxonomy,studentId,resolveCause,resolveReportEvidence,resolvePrerequisite=async()=>[],resolveMaterials,allowSingle=false}){
 if(!studentId)throw fail('请先选择学生');
 const topic=taxonomy.getTopic(input?.topicId),mode=input.mode||'ai',count=input.count??5;
 if(!['bank','ai'].includes(mode))throw fail('出题模式无效');
 if(!Number.isInteger(count)||(count<3&&!(allowSingle&&count===1))||count>6)throw fail('练习数量须为3至6题');
 if(input.includeZero!==undefined&&typeof input.includeZero!=='boolean')throw fail('是否包含0的选择无效');
 const presentation=input.presentation??'auto';if(!['auto','visual','symbolic'].includes(presentation))throw fail('题目形式无效');
 const selectedTypes=input.questionTypes;
 const matchMistakeType=input.matchMistakeType===true;
 if(selectedTypes!==undefined&&(!Array.isArray(selectedTypes)||selectedTypes.some(type=>!validQuestionType(type))))throw fail('题型选择无效');
 if(input.matchMistakeType!==undefined&&typeof input.matchMistakeType!=='boolean')throw fail('同题型选项无效');
 const causeRefs=input.causeRefs||[];
 if(!Array.isArray(causeRefs)||causeRefs.length>3||causeRefs.some(r=>!r||typeof r.answerId!=='string'||typeof r.questionNo!=='string'||!Number.isInteger(r.reviewRevision)))throw fail('错因引用无效，最多3项');
 const request={topicId:topic.id,mode,count,presentation,includeZero:input.includeZero===true,...(input.review===true?{review:true}:{}),diagnosisId:input.diagnosisId||null,causeRefs:causeRefs.map(r=>({answerId:r.answerId,questionNo:r.questionNo,reviewRevision:r.reviewRevision})),
  ...(selectedTypes!==undefined||matchMistakeType?{questionTypes:[...new Set(selectedTypes||[])],matchMistakeType}:{})};
 const p=policies[topic.id],includeZero=Boolean(p&&p.min===0&&request.includeZero);
 const scope={policyId:p?topic.id:null,policyVersion:POLICY_VERSION,numericDomain:p?{min:includeZero?0:Math.max(1,p.min),max:p.max}:null,includeZero,allowedSkills:p?[...p.skills]:[],verifiedCriteria:p?Object.fromEntries(p.skills.map(kind=>[kind,['neighbor','ordinal','subtract_chain'].includes(kind)?[1]:[0]])):null,forbiddenSkills:p?['multiply','divide','negative','puzzle']:[],...(p?.directions?{directions:[...p.directions]}:{} )};
 const edges=taxonomy.graph.prereqs[topic.id]||[];
 const prerequisites=[];
 for(const edge of edges.slice(0,8))prerequisites.push({topicId:edge.id,strength:edge.strength,...prerequisiteEvidence(edge.id,await resolvePrerequisite(edge.id,request.diagnosisId),{studentId,diagnosisId:request.diagnosisId,taxonomy})});
 const causes=[];
 for(const ref of request.causeRefs){if(!resolveCause)throw fail('无法读取原题错因');causes.push(eligibleCause(await resolveCause(ref),ref,{studentId,topicId:topic.id,taxonomy,includeQuestion:request.questionTypes!==undefined}));}
 if(matchMistakeType&&(!causes.length||causes.some(cause=>!cause.questionType)))throw fail('请先在错因中确认原错题题型');
 const allowedTypes=matchMistakeType?[...new Set(causes.map(cause=>cause.questionType))]:request.questionTypes||[];
 if(allowedTypes.length>count)throw fail('每种题型至少一道，请增加题数或少选几种题型');
 const context={schemaVersion:1,request,mode,count,presentation,includeZero:scope.includeZero,topic:{id:topic.id,name:topic.name,sourceVersion:taxonomy.version,grade:topic.grade,semester:topic.semester,description:topic.description},criteria:topic.mastery_criteria.map((text,index)=>({index,text})),scope,prerequisites,prerequisitesTruncated:edges.length>8,causes,examples:taxonomy.eligibleQuestions.filter(q=>q.topicId===topic.id).slice(0,3).map(q=>({questionId:q.id,sourceVersion:taxonomy.version,prompt:q.prompt,answer:q.answer,explanation:q.explanation})),evidenceKind:causes.length?'confirmed_cause':'general'};
 if(allowedTypes.length)context.questionTypes=allowedTypes;
 const materialRefs=causes.flatMap(cause=>cause.textbookRefs||[]);
 if(input.reportEvidence!==undefined){
  const {weekStart,ref,sourceId,questionKey,questionNo}=input.reportEvidence||{};
  if(!resolveReportEvidence||!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)||!/^Q\d+$/.test(ref)||typeof sourceId!=='string'||!(typeof questionKey==='string'&&questionKey||typeof questionNo==='string'&&questionNo))throw fail('周报题目引用无效');
  request.reportEvidence={weekStart,ref,sourceId,...(questionKey?{questionKey}:{questionNo})};
  context.weeklyEvidence=await resolveReportEvidence(request.reportEvidence,topic.id);
  materialRefs.push(...context.weeklyEvidence.textbookRefs);
 }
 const materials=await resolveMaterials?.(topic,materialRefs);
 if(materials?.length)context.materials=materials;
 context.contextHash=hash(context);return context;
}
function assertPracticeContextIntegrity(context){const {contextHash,...body}=context;if(hash(body)!==contextHash)throw fail('出题上下文已变化，请重新准备',409);}
async function assertPracticeSourcesCurrent(context,deps){
 try{
  assertPracticeContextIntegrity(context);
  if(context.materials?.length)await deps.verifyMaterials(context.materials);
  const current=await buildPracticeContext(context.request,{...deps,resolveMaterials:()=>context.materials});
  if(current.contextHash!==context.contextHash)throw fail('出题依据已变化，请重新检查',409);
 }catch(error){if(error.status===403)throw error;throw fail('出题依据已变化，请重新核对',409);}
}
module.exports={buildPracticeContext,assertPracticeContextIntegrity,assertPracticeSourcesCurrent,causeSourceHash,canonical,hash,practiceTaskKey,POLICY_VERSION};
