const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {heldQuestion} = require('./automatic-feedback.cjs');

const RETAKE_FILE = /^retake-[0-9a-f-]{36}\.(jpg|png|webp)$/;
const fileTypes = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
const results = ['正确','部分正确','错误','未作答'];
const fail = (message,status=422) => Object.assign(new Error(message),{status});
const clean = (value,limit) => typeof value === 'string' ? value.trim().slice(0,limit) : '';

function target(post, actor, input) {
  if (post.studentId !== actor.studentId || post.recordType !== 'answer') throw fail('找不到当前学生的作答',404);
  const row = post.review?.[input?.questionIndex];
  if (post.reviewStatus !== 'confirmed' || !Number.isInteger(input?.questionIndex) || !row ||
      row.questionNo !== input.questionNo || (post.reviewRevision || 0) !== input.reviewRevision) {
    throw fail('这道题的报告已更新，请重新打开',409);
  }
  return row;
}

function forChild(post) {
  const review = post.reviewStatus === 'confirmed' ? (post.review || []).map(({textbookRefs,...row}) => {
    if (row.feedbackDecision) {
      const {reason,status,source,page,pageFile} = row.feedbackDecision;
      row.feedbackDecision = {reason,status,source,page,pageFile};
    }
    return row;
  }) : [];
  return {...post,review};
}

async function writePhoto(directory, image) {
  const extension = Object.hasOwn(fileTypes,image?.mime) && fileTypes[image.mime];
  if (!extension || typeof image.base64 !== 'string' || !image.base64.length || image.base64.length > 16 * 1024 * 1024) {
    throw fail('请选择 12 MB 以内的 JPG、PNG 或 WebP 照片');
  }
  const bytes = Buffer.from(image.base64,'base64');
  const valid = extension === 'jpg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : extension === 'png' ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    : bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
  if (!valid) throw fail('照片格式无法识别，请重新选择图片');
  const file = 'retake-' + randomUUID() + '.' + extension;
  await fs.writeFile(path.join(directory,file),bytes,{flag:'wx',mode:0o600});
  return {file,mime:image.mime};
}

// The whole-report editor submits grade fields only. Carry server-owned annotations
// across a reorder by question number and keep unpublished answers off the public row.
function preserveReportFeedback(post, questions) {
  if (!post.autoFeedback && !post.review?.some(row => row.feedbackDecision || row.feedbackIssue)) return;
  const previous = {};
  const existing = new Map(post.review.map((row,index) => [row.questionNo,{row,index}]));
  for (const [index,question] of questions.entries()) {
    const source = existing.get(question.questionNo);
    if (!source?.row.feedbackDecision && !source?.row.feedbackIssue) continue;
    const prior = source.row;
    const held = question.result === '待核对';
    const privateRow = post.feedbackPrevious?.[source.index];
    const sameGrade = ['questionText','studentAnswer','correctAnswer','result','solutionSummary','errorType']
      .every(key => (question[key] || '') === (prior[key] || ''));
    if (held && prior.result === '待核对' && sameGrade) {
      questions[index] = prior;
      if (privateRow) previous[index] = privateRow;
      continue;
    }
    const decision = sameGrade ? prior.feedbackDecision : {...prior.feedbackDecision,source:'parent',
      status:held?'held':'released',reason:held?'家长已暂挂这题':'家长已核对'};
    if (held) {
      questions[index] = heldQuestion(question.questionNo,decision);
      previous[index] = question;
    } else {
      if (decision) question.feedbackDecision = decision;
    }
    if (prior.feedbackIssue) {
      const status = held && prior.feedbackIssue.status !== 'resolved' ? prior.feedbackIssue.status : (held ? 'retracted' : 'resolved');
      questions[index].feedbackIssue = {...prior.feedbackIssue,status};
    }
  }
  post.feedbackPrevious = previous;
  if (post.autoFeedback) {
    const pending = questions.filter(row=>row.result === '待核对').length;
    Object.assign(post.autoFeedback,{pending,released:questions.length-pending});
  }
}

async function updateFeedback(store,id,actor,input) {
  const post = await store.readPost(id), row = target(post,actor,input);
  const {action,questionIndex:index} = input;
  const parent = actor.role === 'parent';
  const allowed = parent ? ['resolve','retract','request-retake','acknowledge'] : ['dispute','retake'];
  if (!allowed.includes(action)) throw fail('当前账号没有执行此操作的权限',403);
  const pending = row.result === '待核对';
  if ((action === 'retract' || action === 'dispute') && pending) throw fail('这道题已经在等家长核对',409);
  const previous = post.feedbackPrevious?.[index];
  const original = previous?.questionNo === row.questionNo ? previous : row;
  const issue = {...row.feedbackIssue};
  const decision = {...row.feedbackDecision};
  const page = Number(decision.page || String(row.questionNo).match(/^(\d+)[-–—]/)?.[1]) || (post.pageOrder.length === 1 ? 1 : 0);
  if (!decision.pageFile && post.pageOrder[page-1]) Object.assign(decision,{page,pageFile:post.pageOrder[page-1]});
  const now = new Date().toISOString();
  let photo;
  if (action === 'acknowledge') {
    const correction = row.childCorrection;
    if (correction?.stage !== 'parent' || correction.version !== input.correctionVersion) throw fail('这题的订正已变化，请重新打开',409);
    row.childCorrection = {...correction,stage:'done',checked:true,version:correction.version+1,updatedAt:now};
  } else if (action === 'resolve') {
    if (!results.includes(input.result)) throw fail('请为这道题选择判定');
    const result = input.result;
    const reference = clean(input.correctAnswer,1000);
    if (result !== '正确' && !reference) throw fail('请填写孩子订正时可以核对的参考答案');
    const question = {...original, questionNo:row.questionNo,questionText:clean(input.questionText,3000),
      studentAnswer:clean(input.studentAnswer,1000),correctAnswer:reference,result,
      errorType:result==='正确'?'':['概念','计算','审题','方法','其他'].includes(input.errorType)?input.errorType:'其他',
      solutionSummary:clean(input.solutionSummary,2000),mastered:false,
      feedbackDecision:{...decision,status:'released',source:'parent',reason:'家长已核对'}};
    if (['questionText','studentAnswer','correctAnswer','result','errorType','solutionSummary'].some(key=>(question[key] || '') !== (original[key] || ''))) {
      delete question.causeConfirmation;
      delete question.childCorrection;
    } else question.mastered = Boolean(original.mastered);
    if (question.questionText !== original.questionText) {
      delete question.textbookRefs;
      question.topicRefs = [];
      question.knowledgePoints = [];
    }
    if (issue.photo || row.feedbackIssue) question.feedbackIssue = {...issue,status:'resolved',updatedAt:now};
    post.review[index] = question;
    if (post.feedbackPrevious) delete post.feedbackPrevious[index];
  } else {
    if (action === 'retake' && !pending) throw fail('请先告诉家长这题需要核对，再补拍',409);
    const states = {dispute:['disputed','孩子对判定有疑问'],retract:['retracted','家长已撤回这题的判定'],
      'request-retake':['retake_requested','请补拍这道题，拍清题目和你写的答案'],retake:['retaken','孩子已补拍，等家长核对']};
    const [status,reason] = states[action];
    if (!previous && (!pending || row.questionText || row.solutionSummary || row.studentAnswer)) {
      post.feedbackPrevious ||= {};
      post.feedbackPrevious[index] = row;
    }
    if (action === 'retake') photo = await writePhoto(store.postDirectory(id), input.image);
    post.review[index] = {...heldQuestion(row.questionNo,{...decision,status:'held',reason}),
      feedbackIssue:{...issue,status,updatedAt:now,...(photo?{photo}:{}),...(action==='dispute'?{note:clean(input.note,400)}:{})}};
  }
  if (post.autoFeedback) {
    const held = post.review.filter(q=>q.result==='待核对').length;
    post.autoFeedback = {...post.autoFeedback,pending:held,released:post.review.length-held};
  }
  post.reviewRevision = (post.reviewRevision || 0) + 1;
  post.reviewUpdatedAt = now;
  try { await store.writePost(post); }
  catch (error) { if (photo) await fs.rm(path.join(store.postDirectory(id),photo.file),{force:true}); throw error; }
  if (photo && RETAKE_FILE.test(issue.photo?.file)) await fs.rm(path.join(store.postDirectory(id),issue.photo.file),{force:true}).catch(()=>{});
  return store.getPost(id);
}

module.exports = {RETAKE_FILE,target,forChild,updateFeedback,preserveReportFeedback};
