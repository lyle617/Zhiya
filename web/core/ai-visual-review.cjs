const { completeWithPi } = require("./pi-runtime.cjs");
const { mappingInstructions } = require("./pi-topic-mapper.cjs");
const {isPositionLabel,firstCheck,feedbackInstructions} = require('./automatic-feedback.cjs');
const VERIFY_DEADLINE_MS = 300000;

function comparableReading(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/[！-～]/gu,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0))
    .trim().replace(/\s+/gu,' ');
}
function calculationEvidence(value) {
  return comparableReading(value).replace(/[\s$]/gu,'').replace(/−/gu,'-').replace(/×|\\times/gu,'*').replace(/÷|\\div/gu,'/');
}
const equationPattern = /^(-?\d{1,9})([+\-*/])(-?\d{1,9})=(-?\d{1,9})$/;
function calculationChanged(first,second) {
  function signature(value) {
    const text = calculationEvidence(value);
    const match = equationPattern.exec(text);
    if (!match) return text;
    const [,a,op,b,result] = match;
    const operands = [Number(a),Number(b)];
    if (op==='+' || op==='*') operands.sort((x,y)=>x-y);
    return JSON.stringify([operands,op,Number(result)]);
  }
  const a = signature(first), b = signature(second);
  return Boolean(a && b && a!==b);
}
function invalidCalculation(value) {
  const match = equationPattern.exec(calculationEvidence(value));
  if (!match) return false;
  const [, a, op, b, answer] = match;
  const left = BigInt(a), right = BigInt(b), expected = BigInt(answer);
  switch (op) {
    case "+": return left + right !== expected;
    case "-": return left - right !== expected;
    case "*": return left * right !== expected;
    default: return right === 0n || left !== expected * right;
  }
}

function locate(questionNo, box, imageCount) {
  const explicit = questionNo.match(/^(\d+)[-–—]/);
  const number = Number(explicit?.[1]);
  const page = number >= 1 && number <= imageCount ? number : !explicit && imageCount === 1 ? 1 : undefined;
  const validBox = Array.isArray(box) && box.length === 4 &&
    box.every(n => Number.isFinite(n) && n >= 0 && n <= 1000) && box[0] < box[2] && box[1] < box[3];
  return { questionNo, page, ...(page && validBox ? {box} : {}) };
}

async function verifyReviewIssues(review, source, images, options, parseJsonObject, normalizeReview) {
  const unresolved = new Map();
  const targets = [];
  for (const [index, row] of review.entries()) {
    const question = source[index];
    const conflict = invalidCalculation(question.calculation);
    const contested = options.contested?.get(row.questionNo);
    const target = locate(row.questionNo, question.box, images.length);
    const needsVerification = row.result === '待核对' || conflict || Boolean(contested);
    if ((!options.feedbackFindings || isPositionLabel(target.questionNo)) &&
        (needsVerification || (options.feedbackFindings && target.page && !firstCheck(question)))) targets.push(target);
    if (!needsVerification) continue;
    const pending = {...row, result: "待核对", errorType: "其他", correctAnswer: "", mastered: false};
    if (conflict) pending.solutionSummary = "批阅依据中的验算不成立，需核对原题和作答。";
    if (contested) {
      pending.solutionSummary = "两次批阅的依据有出入，需核对学生原笔迹和参考解法。";
      if (contested.handwritingChanged) pending.studentAnswer = "";
    }
    unresolved.set(row.questionNo, {pending, target});
  }
  if (options.onTrace) for (const row of review) options.onTrace({stage:'blind',questionNo:row.questionNo,
    outcome:targets.some(t=>t.questionNo===row.questionNo)?(options.reviewVerifier?'requested':'unavailable'):'not-required'});
  if (!targets.length && !unresolved.size) return review;
  const findingByNumber = options.feedbackFindings || new Map();
  const {reviewVerifier, onProgress} = options;
  if (reviewVerifier && targets.length) {
    let received = 0;
    const progress = length => onProgress?.({phase: "verify", received: received += length, requested: targets.length});
    progress(0);
    const deadline = AbortSignal.timeout(Math.min(VERIFY_DEADLINE_MS,options.idleTimeoutMs || VERIFY_DEADLINE_MS));
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    const instructions =
      "独立核验作答。只看原始作答页和位置线索，题号是回传标识，可能未印在纸上。逐题先读取印刷题干、必要的图示条件和学生原笔迹，再独立解题。区分手写作答与红笔订正，接受符合题意的等价答案和多种解法。定位、笔迹或判分仍不确定时填待核对，说明看不清什么，正确答案留空，不能猜。"+
      "\n只输出 JSON：{\"checks\":[{\"questionNo\":\"原样回传标识\",\"questionText\":\"印刷题干、共用指令和能确认的图示条件\",\"studentAnswer\":\"原笔迹\",\"correctAnswer\":\"参考答案\",\"result\":\"正确/部分正确/错误/未作答/待核对\",\"errorType\":\"概念/计算/审题/方法/其他\",\"evidence\":\"看到了什么以及为什么这样判\",\"knowledgePoints\":[],\"topicIds\":[]}] }。"+
      "如果题目的判分依据恰好是一条简单整数四则等式，可另填 calculation（如 7+5=12）。仅在题意明确时写，不能把学生写错的等式当作验算。"+
      (options.mapKnowledge ? mappingInstructions(options.curriculum) : "") + (options.feedbackFindings ? feedbackInstructions : "");
    async function verifyBatch(batch) {
      const page = batch[0].page;
      const content = [{
        type: "text",
        text: instructions+"\n目标（box 为整页坐标的千分比）："+JSON.stringify(batch)
      }, ...images.flatMap((image, index) => page === undefined || page === index+1 ? [
        {type: "text", text: "作答页 "+(index+1)},
        {type: "image", mimeType: image.mime, data: image.bytes.toString("base64")}
      ] : [])];
      try {
        const response = await completeWithPi({...options, ...reviewVerifier, content, maxTokens: 16000, temperature: 0,
          idleTimeoutMs: 120000, signal, onProgress: progress});
        const checks = parseJsonObject(response.text)?.checks;
        if (!Array.isArray(checks)) return;
        for (const target of batch) {
          const matching = checks.filter(check => check?.questionNo === target.questionNo);
          if (matching.length === 1) findingByNumber.set(target.questionNo,matching[0]);
        }
      } catch (error) {
        if (options.signal?.aborted) throw error;
        // A gateway failure leaves this question pending.
      }
    }
    const pages = new Map(), batches = [];
    for (const target of targets) {
      if (!pages.has(target.page)) pages.set(target.page,[]);
      pages.get(target.page).push(target);
    }
    for (const page of pages.values()) {
      for (let i=0; i<page.length; i+=3) batches.push(page.slice(i,i+3));
    }
    let next = 0;
    const run = async () => {
      while (next < Math.min(batches.length,24) && !signal.aborted) await verifyBatch(batches[next++]);
    };
    await Promise.all([run(), run()]);
    if (options.signal?.aborted) {
      throw new Error("AI 请求已取消");
    }
  }
  const verified = review.map(row => {
    const unresolvedRow = unresolved.get(row.questionNo);
    if (!unresolvedRow) return row;
    const {pending} = unresolvedRow;
    const finding = findingByNumber.get(row.questionNo);
    if (!finding || typeof finding.evidence !== "string" || !finding.evidence.trim()) return pending;
    if (finding.result === "待核对") return {...pending, solutionSummary: finding.evidence.trim().slice(0, 2000)};
    if (invalidCalculation(finding.calculation) || typeof finding.correctAnswer !== "string" || !finding.correctAnswer.trim() ||
        (finding.result !== "未作答" && (typeof finding.studentAnswer !== "string" || !finding.studentAnswer.trim()))) return pending;
    try {
      const [resolved] = normalizeReview({questions: [{
        ...finding, topicRefs: undefined, questionText: finding.questionText || row.questionText,
        questionType: finding.questionType || row.questionType, solutionSummary: finding.evidence
      }]});
      if (options.mapKnowledge) resolved.checkedTopicIds = Array.isArray(finding.topicIds) ? finding.topicIds : [];
      return resolved;
    } catch {
      return pending;
    }
  });
  if (options.onTrace) for (const row of verified) {
    if (unresolved.has(row.questionNo)) options.onTrace({stage:'blind',questionNo:row.questionNo,
      outcome:row.result==='待核对'?'unresolved':'confirmed',received:findingByNumber.has(row.questionNo)});
  }
  return verified;
}

module.exports = { verifyReviewIssues, invalidCalculation, calculationChanged, comparableReading, locate };
