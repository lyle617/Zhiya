const { createHash } = require("node:crypto");
const { normalizeTopicRefs } = require("./topic-refs.cjs");
const {mappingInstructions,automaticRefs}=require("./pi-topic-mapper.cjs");
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const { completeWithPi, completionUrl, MAX_RESPONSE_BYTES } = require("./pi-runtime.cjs");
const { verifyReviewIssues, invalidCalculation, calculationChanged, comparableReading, locate } = require("./ai-visual-review.cjs");
const {validQuestionType,labels:questionTypeLabels} = require("./practice-question-types.cjs");
const {feedbackInstructions,feedbackDecision} = require('./automatic-feedback.cjs');
const MAX_QUESTIONS = 150;
const RESULTS = new Set(["正确", "部分正确", "错误", "未作答", "待核对"]);
const ERROR_TYPES = new Set(["概念", "计算", "审题", "方法", "其他"]);
const MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function parseJsonObject(value) {
  const text = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(text); }
  catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("AI 返回内容无法识别为逐题批阅 JSON，请重试或手动批阅");
    try { return JSON.parse(text.slice(start, end + 1)); }
    catch { throw new Error("AI 返回内容不是有效 JSON，请重试或手动批阅"); }
  }
}

function cleanText(value, limit) {
  return String(value == null ? "" : value).trim().slice(0, limit);
}

function normalizeReview(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.questions)) throw new Error("AI 没有返回逐题批阅结果，请重试或手动批阅");
  if (!value.questions.length || value.questions.length > MAX_QUESTIONS) throw new Error("AI 返回的题目数量无效，请重试或手动批阅");
  const questions = value.questions.map((question, index) => {
    if (!question || typeof question !== "object") throw new Error("AI 返回了无效的题目记录，请重试或手动批阅");
    const questionNo = cleanText(question.questionNo, 32) || String(index + 1);
    const result = cleanText(question.result, 20);
    if (!RESULTS.has(result)) throw new Error("AI 返回了无法识别的判定结果，请重试或手动批阅");
    const knowledgePoints = Array.isArray(question.knowledgePoints)
      ? [...new Set(question.knowledgePoints.map((item) => cleanText(item, 80)).filter(Boolean))].slice(0, 12)
      : [];
    return {
      questionNo,
      ...(typeof question.questionText === "string" && question.questionText.trim()
        ? { questionText: cleanText(question.questionText, 3000) } : {}),
      ...(validQuestionType(question.questionType) ? {questionType:question.questionType} : {}),
      result,
      errorType: result !== "待核对" && ERROR_TYPES.has(question.errorType) ? question.errorType : "其他",
      knowledgePoints,
      ...(question.topicRefs ? { topicRefs: normalizeTopicRefs(question.topicRefs, { suggested: true }) } : {}),
      studentAnswer: cleanText(question.studentAnswer, 2000),
      correctAnswer: result === "待核对" ? "" : cleanText(question.correctAnswer, 2000),
      solutionSummary: cleanText(question.solutionSummary, 3000),
      mastered: false
    };
  });
  if (new Set(questions.map((question) => question.questionNo)).size !== questions.length) throw new Error("AI 返回了重复题号，请检查图片后手动批阅");
  return questions;
}

async function createAiReview({ baseUrl, model, apiKey, images, reasoningEffort, fetchImpl = globalThis.fetch, timeoutMs = 900000, allowInsecureHttp = false, subject = "数学", signal, onProgress, onTrace, reviewVerifier, textbooks, linkedPostId, curriculum, automaticFeedback = false }) {
  if (typeof fetchImpl !== "function") throw new Error("当前运行环境不支持 AI 网络请求");
  const normalizedModel = cleanText(model, 120);
  const normalizedKey = cleanText(apiKey, 4096);
  if (!normalizedModel || !normalizedKey) throw new Error("请检查 AI 模型和 API Key 配置");
  if (!Array.isArray(images) || !images.length || images.length > 24) throw new Error("作答图片数量无效");
  let totalBytes = 0;
  for (const image of images) {
    if (!image || !MIME_TYPES.has(image.mime) || !Buffer.isBuffer(image.bytes) || !image.bytes.length) throw new Error("作答图片格式无效");
    totalBytes += image.bytes.length;
  }
  if (totalBytes > MAX_INPUT_BYTES) throw new Error("作答图片合计超过 20 MB；请压缩图片后再尝试 AI 批阅");

  const content = [{
    type: "text",
    text: "请按图片页序阅读这份学生作答试卷，识别所有可辨认的题目并逐题批阅。照片可能倒置或横转，先辨认文字方向再阅读。区分印刷题目、学生铅笔作答和老师红笔批注，独立验算；不能把老师的订正当作学生原答案。题号必须跨页唯一，使用“页码-大题-小题/子题”标识，如“1-一-3(2)”。每道能独立判定的小题都要覆盖，不能只挑错题；印刷的示例（题干已给完整答案、无需学生填写）不要作为学生作答评分。每个小题都要重新核对它继承的大题条件：涉及“从左边数”或“从右边数”，必须先在解题说明明确引用该小题规定的方向，再按该方向建立序号与数量的对应表，不能沿用上一小题的方向。作出错误判定前，再用原题全部条件复算一次。题意、图示、学生原笔迹或判定依据无法可靠确认时，result 填“待核对”，errorType 填“其他”，参考答案留空，在解题说明中写明具体需要核对的地方。只有清楚读到学生答对一部分时才填“部分正确”；只有看清作答区确实空白时才填“未作答”。只输出 JSON 对象，结构为 {\"questions\":[{\"questionNo\":\"题号\",\"result\":\"正确/部分正确/错误/未作答/待核对\",\"errorType\":\"概念/计算/审题/方法/其他\",\"knowledgePoints\":[\"知识点\"],\"studentAnswer\":\"学生作答摘要\",\"correctAnswer\":\"参考答案\",\"solutionSummary\":\"解题过程或需要核对的具体位置\"}]}。按图片出现顺序排列题目；不要添加 Markdown 围栏或卷面以外的题目。错误、部分正确和未作答题的 solutionSummary 按解题四步说明；正确的简单计算题简短给出验算即可，避免重复模板：①指出依据的条件、公式或定理；②给出关键计算步骤，保留必要算式与中间结果；③说明学生的错误出在哪一步（正确题可省略）；④结尾用【重点：…】点出最核心的易错点或思想方法。所有数学公式用 LaTeX 写法：行内公式用 $...$（例如 $y=\\frac{1}{2}x+1$），独立公式用 $$...$$；不要用图片或特殊字符拼凑公式。"
  }];
  content[0].text += "\n每题另返回 questionText，转录印刷题干和本题需要的共同指令、图中印刷条件、选项和空格。手写作答、订正和解题过程分别记录，不填进题干。接受满足题意的等价写法和多种解法，只有题面规定形式时才要求该形式。看不清时保留题目位置并标待核对。待核对题若能定位，返回 box：[左,上,右,下]，坐标是整页宽高的千分比。";
  const mapKnowledge=!subject||subject==="数学";
  if(mapKnowledge)content[0].text+="\n"+mappingInstructions(curriculum)+"\n每条提供 topicIds，无法匹配返回 []。若能从原卷确认题型，返回 questionType，代码和含义为 "+JSON.stringify(questionTypeLabels)+"。如果判分依据恰好是一条简单整数四则等式，可另填 calculation（如 7+5=12），仅代表独立求解的正确计算。";
  const feedbackFindings = automaticFeedback && subject==='数学' ? new Map() : null;
  if (feedbackFindings) content[0].text += '\n'+feedbackInstructions;
  for (let index = 0; index < images.length; index++) {
    const image = images[index];
    content.push({ type: "text", text: "作答页 " + (index + 1) });
    content.push({ type: "image", mimeType: image.mime, data: image.bytes.toString("base64") });
  }

  const options = {baseUrl, model:normalizedModel, apiKey:normalizedKey, reasoningEffort, idleTimeoutMs:timeoutMs, fetchImpl, allowInsecureHttp, signal};
  let received=0;
  const firstRead = () => completeWithPi({...options, content, maxTokens:24000, temperature:0.2,
    onProgress:length=>onProgress?.({phase:"review",received:received+=length})});
  let result;
  try { result = await firstRead(); }
  catch (error) {
    // A dropped connection mid-response is retried once; other failures surface as before.
    if (!error?.interrupted || signal?.aborted) throw error;
    received = 0;
    onProgress?.({phase:"review", received:0, retry:1});
    result = await firstRead();
  }
  if (!result.text) throw new Error("AI 没有返回批阅内容，请检查模型是否支持图片输入");
  const parsed=parseJsonObject(result.text);
  let review=normalizeReview(mapKnowledge&&Array.isArray(parsed.questions)?{...parsed,questions:parsed.questions.map(q=>({...q,topicRefs:undefined}))}:parsed);
  const image = (bytes,mimeType='image/png') => ({type:'image',mimeType,data:bytes.toString('base64')});
  const contested = new Map();
  const calculations = new Map(review.map((q,i)=>[q.questionNo,parsed.questions[i].calculation]));
  async function batchChecks(instructions,questions,pictures,budget,maxTokens,itemLocations) {
    const targets = questions.map(({questionNo,questionText},index)=>({questionNo,questionText,...itemLocations?.[index]}));
    const result = new Map(), seen = new Set();
    try {
      const response = await completeWithPi({...options,signal:budget,maxTokens,temperature:0,content:[
        {type:'text',text:instructions+'\n目标题目：'+JSON.stringify(targets)},...pictures]});
      if (budget.aborted) return result;
      const parsed = parseJsonObject(response.text);
      const rows = Array.isArray(parsed.checks) ? parsed.checks : questions.length===1 ? [parsed] : [];
      for (const row of rows) {
        const id = row?.questionNo ?? row?.question?.questionNo;
        if (!targets.some(target=>target.questionNo===id)) continue;
        if (seen.has(id)) result.delete(id);
        else if (row.question?.questionNo === undefined || row.question.questionNo === id) result.set(id,row);
        seen.add(id);
      }
    } catch (error) { if (signal?.aborted) throw error; }
    return result;
  }
  async function align(questions,photo,source,match,budget) {
    const instructions = '核对原题出处。只看作答页与候选原页。逐个定位目标题号，再比较整页版式、相邻题、印刷条件、全部运算符、选项文字与顺序、题图形状与标记。' +
      '仅当有同一版本的可见证据、能唯一定位本题且所有条件完全一致时才返回真。遇到遮挡、版本不明或任何不同，返回假。' +
      '逐题回传原题号，返回 JSON {"checks":[{"questionNo":"目标题号","sameEdition":true或false,"sameQuestion":true或false,"evidence":"两页能对应的具体印刷线索"}]}。候选版本为 ' + match.page.edition;
    const checks = await batchChecks(instructions,questions,[image(photo.bytes,photo.mime),
      image(source,match.via==='image'?photo.mime:'image/png')],budget,400+300*questions.length);
    return new Set([...checks].filter(([,q])=>q.sameEdition===true && q.sameQuestion===true &&
      typeof q.evidence==='string' && q.evidence.trim()).map(([id])=>id));
  }
  async function selectItems(questions,photo,items,pictures,budget) {
    const pageKeys=[...pictures.keys()];
    const locations=items.map((item,index)=>({candidate:index+1,pageImage:pageKeys.indexOf(item.bookId+':'+item.pdfPage)+1,
      edition:item.edition,title:item.title,pdfPage:item.pdfPage,itemNo:item.itemNo,box:item.box}));
    const instructions='核对题级候选。第一张图是学生作答，后续是按序编号的候选教材原页。box 为相对原页左上角的 x,y,宽,高，取值 0 到 1。'+
      '对每道目标题，核对版式、题号、文字、条件、符号、选项和图形。仅在一个候选的版次和具体题目均能从图像确认时选择它。遮挡、有多个合理候选或只是相同知识点时选 null。'+
      '返回 {"checks":[{"questionNo":"目标题号","candidate":整数或null,"sameEdition":true或false,"sameQuestion":true或false,"evidence":"实际看到的印刷线索"}]}。候选位置：'+JSON.stringify(locations);
    const images=[image(photo.bytes,photo.mime),...[...pictures.values()].map(bytes=>image(bytes))];
    const checks=await batchChecks(instructions,questions,images,budget,400+300*questions.length);
    const selected=new Map();
    for(const [id,check] of checks){
      if(Number.isInteger(check.candidate)&&check.candidate>=1&&check.candidate<=items.length&&
        check.sameEdition===true&&check.sameQuestion===true&&typeof check.evidence==='string'&&check.evidence.trim()){
        selected.set(id,items[check.candidate-1]);
      }
    }
    return selected;
  }
  async function grade(questions,photo,source,key,budget,items) {
    const instructions = '教材逐题核对。依次提供学生作答原页、已定位的原页、同版答案页。逐题对照条件、数字、运算符、选项和题图，再用原题编号定位答案。' +
      '每题单独判断。只输出 JSON {"checks":[{"aligned":true,"question":{"questionNo":"目标题号","studentAnswer":"逐字原笔迹","correctAnswer":"参考答案",' +
      '"result":"正确/部分正确/错误/未作答/待核对","errorType":"概念/计算/审题/方法/其他","solutionSummary":"引用对应题号，说明判断"}}]}。' +
      '无法对应时该题填写 {"aligned":false,"questionNo":"目标题号"}。接受等价作答。如果依据是简单四则等式，在 question.calculation 填正确验算。';
    const locations=items?.map(item=>item&&{printedItem:item.itemNo,sourceBox:item.box,
      answerItem:item.answerRef?.itemNo,answerBox:item.answerRef?.box});
    const checks = await batchChecks(instructions,questions,[image(photo.bytes,photo.mime),image(source),image(key)],budget,500+650*questions.length,locations);
    const results = new Map();
    for (const question of questions) {
      const check = checks.get(question.questionNo);
      if (check?.aligned!==true) continue;
      const row = check.question;
      if (row?.questionNo!==question.questionNo || typeof row.solutionSummary!=='string' || !row.solutionSummary.trim() ||
          typeof row.correctAnswer!=='string' || !row.correctAnswer.trim() ||
          (row.result!=='未作答' && (typeof row.studentAnswer!=='string' || !row.studentAnswer.trim())) ||
          !RESULTS.has(row.result) || row.result==='待核对') continue;
      const [revised] = normalizeReview({questions:[{questionNo:row.questionNo,result:row.result,errorType:row.errorType,
        studentAnswer:typeof row.studentAnswer==='string'?row.studentAnswer:'',correctAnswer:row.correctAnswer,solutionSummary:row.solutionSummary}]});
      const handwritingChanged=comparableReading(question.studentAnswer)!==comparableReading(revised.studentAnswer);
      const answerChanged=comparableReading(question.correctAnswer)!==comparableReading(revised.correctAnswer);
      const invalid=invalidCalculation(row.calculation);
      if (invalid || handwritingChanged || answerChanged || question.result!==revised.result ||
          calculationChanged(calculations.get(question.questionNo),row.calculation)) {
        contested.set(question.questionNo,{handwritingChanged});
      }
      if (invalid) continue;
      results.set(question.questionNo,{...question,result:revised.result,
        studentAnswer:handwritingChanged?revised.studentAnswer:question.studentAnswer,
        correctAnswer:answerChanged?revised.correctAnswer:question.correctAnswer,
        solutionSummary:revised.solutionSummary,errorType:revised.errorType});
    }
    return results;
  }
  const topicIds=new Map(review.map((q,i)=>[q.questionNo,Array.isArray(parsed.questions[i].topicIds)?parsed.questions[i].topicIds:[]]));
  const textbookOptions={align,grade,selectItems,topicIds,signal,onProgress,onTrace,timeoutMs,allowance:{},curriculum};
  if (textbooks) review=await textbooks.review(review,subject,images,linkedPostId,textbookOptions);
  const withReferences = review;
  review = await verifyReviewIssues(review,parsed.questions,images,{
    ...options,reviewVerifier,onProgress,onTrace,mapKnowledge,contested,curriculum,feedbackFindings
  },parseJsonObject,normalizeReview);
  let unmatched=0;
  if(mapKnowledge)review.forEach((q,index)=>{
    const ids=q.checkedTopicIds??parsed.questions[index]?.topicIds??[];
    delete q.checkedTopicIds;
    try{q.topicRefs=automaticRefs(ids,q.knowledgePoints.join('、'),curriculum);}catch{q.topicRefs=[];}
    if(q.result==='待核对')q.topicRefs=q.topicRefs.map(ref=>({...ref,status:'suggested'}));
    if(!q.topicRefs.length){delete q.topicRefs;}
    if(!q.topicRefs?.some(ref=>ref.status==='confirmed'))unmatched++;
  });
  if (textbooks) {
    const hashes = images.map(image=>createHash('sha256').update(image.bytes).digest('hex'));
    review = await textbooks.forSave(review,subject,hashes,linkedPostId,withReferences.map(q=>q.textbookRefs),[],curriculum);
    const revised=review.filter((row,index)=>row.questionText!==withReferences[index].questionText &&
      withReferences[index].textbookRefs.some(ref=>ref.relation==='source') && !row.textbookRefs.some(ref=>ref.relation==='source'));
    if (revised.length) {
      for (const q of revised) onTrace?.({stage:'transcription-recheck',questionNo:q.questionNo,outcome:'requested'});
      const confirmed=await textbooks.review(revised,subject,images,linkedPostId,{...textbookOptions,
        grade:async (rows,...args)=>{
          const readings=await grade(rows,...args);
          // A fresh key may corroborate the blind reader. Its findings cannot overwrite the independent verdict.
          return new Map(rows.filter(row=>{
            const finding=readings.get(row.questionNo);
            return finding?.result===row.result && comparableReading(finding.studentAnswer)===comparableReading(row.studentAnswer) &&
              comparableReading(finding.correctAnswer)===comparableReading(row.correctAnswer);
          }).map(row=>[row.questionNo,row]));
        }});
      const verified=new Map(confirmed.map(q=>[q.questionNo,q]));
      review=review.map(q=>verified.get(q.questionNo)||q);
    }
    if (onTrace) review.forEach((row,index)=>{
      const source=ref=>ref.relation==='source', key=ref=>ref.relation==='answer';
      onTrace({stage:'draft-references',questionNo:row.questionNo,transcriptionChanged:row.questionText!==withReferences[index].questionText,
        sourceBefore:withReferences[index].textbookRefs.some(source),answerBefore:withReferences[index].textbookRefs.find(key)?.grading||'none',
        sourceAfter:row.textbookRefs.some(source),answerAfter:row.textbookRefs.find(key)?.grading||'none'});
    });
  }
  const feedbackEvidence = feedbackFindings && Object.fromEntries(review.map((row,index) => {
    const firstRead = parsed.questions[index];
    const blindRead = feedbackFindings.get(row.questionNo) || null;
    const conflict = contested.has(row.questionNo) || invalidCalculation(firstRead.calculation) || invalidCalculation(blindRead?.calculation);
    const decision = feedbackDecision(firstRead,blindRead,row,locate(row.questionNo,firstRead.box,images.length),conflict);
    return [row.questionNo,{firstRead,blindRead,decision}];
  }));
  return { model:normalizedModel, engine:result.engine, review, ...(feedbackEvidence?{feedbackEvidence,feedbackVerifier:reviewVerifier?.model||null}:{}), ...(mapKnowledge?{topicMapping:{matched:review.length-unmatched,unmatched}}:{}) };
}

// 1x1 透明 PNG：探测模型是否接受图片输入（纯文本模型如 DeepSeek 官方 API 会明确拒绝）
const VISION_PROBE_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// 探测结果三态：true 支持图片；false 服务端明确拒绝；null 无法确认（网络层失败，不下定论）
async function probeVisionSupport({ baseUrl, model, apiKey, reasoningEffort, fetchImpl, timeoutMs, allowInsecureHttp = false }) {
  try {
    await completeWithPi({baseUrl,model,apiKey,reasoningEffort,fetchImpl,timeoutMs,maxTokens:reasoningEffort?1024:64,temperature:0,allowTruncated:true,allowInsecureHttp,
      content:[{type:"text",text:"图片输入测试。请只回复 OK。"},{type:"image",mimeType:"image/png",data:VISION_PROBE_IMAGE.split(",")[1]}]});
    return {vision:true};
  } catch(error) {
    const detail=String(error.message||"探测失败").slice(0,300);
    const rejectsImages=[400,415,422].includes(error.status)&&/image|vision|图片|图像/i.test(detail);
    return {vision:rejectsImages?false:null,visionDetail:detail};
  }
}

async function testAiConnection({ baseUrl, model, apiKey, reasoningEffort, fetchImpl = globalThis.fetch, timeoutMs = 30000, allowInsecureHttp = false }) {
  const normalizedModel=cleanText(model,120),normalizedKey=cleanText(apiKey,4096);
  const result=await completeWithPi({baseUrl,model:normalizedModel,apiKey:normalizedKey,reasoningEffort,fetchImpl,timeoutMs,maxTokens:reasoningEffort?1024:512,temperature:0,allowTruncated:true,allowInsecureHttp,content:"连接测试。请只回复 OK。"});
  const probe=await probeVisionSupport({baseUrl,model:normalizedModel,apiKey:normalizedKey,reasoningEffort,fetchImpl,timeoutMs,allowInsecureHttp});
  return {model:normalizedModel,engine:result.engine,connected:true,vision:probe.vision,visionDetail:probe.visionDetail||""};
}

// 宽松兜底提取：AI 输出的 JSON 常有局部语法错误（如 knowledgePoints 写成裸字符串串），
// 严格 JSON.parse 失败时按 questionNo 分段、逐字段容错提取，仍交给 normalizeReview 校验。
const REVIEW_FIELDS = "questionNo|questionText|result|errorType|knowledgePoints|studentAnswer|correctAnswer|solutionSummary|mastered";
const QUOTED = '"((?:[^"\\\\]|\\\\.)*)"';

function extractQuestionsLoose(text) {
  const source = String(text || "");
  if (!source.trim()) return [];
  const segments = source.split(/"questionNo"\s*:/);
  const results = [...RESULTS];
  const questions = [];
  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i];
    const noMatch = segment.match(/^\s*"((?:[^"\\]|\\.)*)"/) || segment.match(/^\s*([0-9]+)/);
    const pick = (field) => {
      // 常规：闭合字符串；兜底：AI 输出被截断时的未闭合字符串（取到段尾并清掉尾部括号）
      const closed = segment.match(new RegExp('"' + field + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"'));
      if (closed) return closed[1];
      const open = segment.match(new RegExp('"' + field + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)$'));
      return open ? open[1].replace(/[}\]\s]+$/, "") : "";
    };
    const rawResult = pick("result").trim();
    const result = results.find((value) => rawResult.startsWith(value) || rawResult.replace(/[。．.！!？?\s]+$/, "") === value) || "";
    if (!result) continue;
    let knowledgePoints = [];
    const kpMatch = segment.match(new RegExp('"knowledgePoints"\\s*:\\s*(\\[(?:[^\\]\\\\]|\\\\.)*\\]|' + QUOTED + '(?:\\s*,\\s*(?!"(?:' + REVIEW_FIELDS + ')"\\s*:)' + QUOTED + ')*)'));
    if (kpMatch) {
      const raw = kpMatch[1];
      if (raw.startsWith("[")) {
        try {
          const arr = JSON.parse(raw.replace(/,\s*\]$/, "]"));
          if (Array.isArray(arr)) knowledgePoints = arr.map((item) => String(item ?? ""));
        } catch {
          knowledgePoints = [...raw.matchAll(new RegExp(QUOTED, "g"))].map((m) => m[1]);
        }
      } else {
        knowledgePoints = [...raw.matchAll(new RegExp(QUOTED, "g"))].map((m) => m[1]);
      }
    }
    questions.push({
      questionNo: (noMatch ? noMatch[1] : "").trim() || String(questions.length + 1),
      questionText: pick("questionText"),
      result,
      errorType: pick("errorType"),
      knowledgePoints: knowledgePoints.map((item) => item.trim()).filter(Boolean),
      studentAnswer: pick("studentAnswer"),
      correctAnswer: pick("correctAnswer"),
      solutionSummary: pick("solutionSummary")
    });
  }
  return questions;
}

// 外部网页 AI（豆包/千问/DeepSeek 等）返回内容的解析入口：
// 与 API 批阅共用 parseJsonObject + normalizeReview，保证两条路径的草稿格式完全一致。
// 额外归一（只作用于外部路径）：
// 1) 双重转义反斜杠归一（\\geqslant → \geqslant，cases 环境内跳过）；
// 2) 公式定界符统一：豆包风格的 \(...\) / \[...\] → $...$ / $$...$$，
//    并清掉 $...$ 内部残留的 \( \)（AI 常把括号误转义，KaTeX 无法解析）。
function collapseDoubleBackslashes(value) {
  return String(value ?? "")
    .split(/(\\begin\{cases\}[\s\S]*?\\end\{cases\})/)
    .map((part) => part.startsWith("\\begin{cases}") ? part : part.replace(/\\\\/g, "\\"))
    .join("");
}

function normalizeMathDelimiters(value) {
  let out = String(value ?? "");
  const protectedSpans = [];
  // ① 已有 $...$ 区段：内部 \( \) 是 AI 误转义的括号，还原为 ( ) 并整体保护
  out = out.replace(/\$([^$]*)\$/g, (match, inner) => {
    protectedSpans.push("$" + inner.replace(/\\\(/g, "(").replace(/\\\)/g, ")") + "$");
    return "\u0000" + (protectedSpans.length - 1) + "\u0000";
  });
  // ② 区段外的豆包风格 \(...\)：深度计数配对（内层 \( \) 是公式里的括号，还原后并入同一公式）
  out = convertParenDelimiters(out);
  // ③ \[...\] 无嵌套问题，惰性配对转 $$...$$
  out = out.replace(/\\\[([\s\S]*?)\\\]/g, (match, inner) => "$$" + inner.trim() + "$$");
  // ④ 还原受保护的 $...$ 区段
  out = out.replace(/\u0000(\d+)\u0000/g, (match, index) => protectedSpans[Number(index)]);
  return out;
}

// \( ... \) 配对采用深度计数：\( 使深度 +1，\) 在深度 >1 时是内层括号（还原为普通括号），
// 深度归 0 的 \) 才是公式结束定界符。这样豆包"外层定界符 + 内层转义括号"的嵌套输出也能正确切分。
function convertParenDelimiters(text) {
  let out = "";
  let i = 0;
  const len = text.length;
  while (i < len) {
    if (text[i] === "\\" && text[i + 1] === "(") {
      let depth = 1;
      let j = i + 2;
      let contentEnd = -1;
      while (j < len) {
        if (text[j] === "\\" && text[j + 1] === "(") { depth++; j += 2; continue; }
        if (text[j] === "\\" && text[j + 1] === ")") {
          if (depth > 1) { depth--; j += 2; continue; }
          contentEnd = j;
          j += 2;
          break;
        }
        j++;
      }
      if (contentEnd >= 0) {
        const inner = text.slice(i + 2, contentEnd).replace(/\\\(/g, "(").replace(/\\\)/g, ")").trim();
        out += "$" + inner + "$";
        i = j;
        continue;
      }
    }
    out += text[i];
    i++;
  }
  return out;
}

function normalizeExternalDraft(review) {
  return review.map((question) => ({
    ...question,
    ...(question.questionText ? {questionText: normalizeMathDelimiters(collapseDoubleBackslashes(question.questionText))} : {}),
    studentAnswer: normalizeMathDelimiters(collapseDoubleBackslashes(question.studentAnswer)),
    correctAnswer: normalizeMathDelimiters(collapseDoubleBackslashes(question.correctAnswer)),
    solutionSummary: normalizeMathDelimiters(collapseDoubleBackslashes(question.solutionSummary)),
    knowledgePoints: (question.knowledgePoints || []).map((item) => collapseDoubleBackslashes(item))
  }));
}

function parseExternalReview(text) {
  let parsed;
  try {
    parsed = parseJsonObject(text);
  } catch {
    const loose = extractQuestionsLoose(text);
    if (!loose.length) throw new Error("粘贴内容无法识别为逐题批阅 JSON；请确认复制了完整批阅内容后重试");
    return { model: "外部 AI 网页批阅", review: normalizeExternalDraft(normalizeReview({ questions: loose })) };
  }
  if (Array.isArray(parsed)) parsed = { questions: parsed };
  return { model: "外部 AI 网页批阅", review: normalizeExternalDraft(normalizeReview(parsed)) };
}

module.exports = { createAiReview, testAiConnection, parseExternalReview, extractQuestionsLoose, completionUrl, normalizeReview, parseJsonObject, MAX_INPUT_BYTES };
