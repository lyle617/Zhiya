const REQUIRED_PI_CHECKS = ['independent', 'pi_accuracy', 'pi_pedagogy'];
const {validQuestionType}=require('./practice-question-types.cjs');

function finding(value, fallback, statuses = ['pass', 'fail', 'unknown']) {
  const reason = typeof value?.reason === 'string' ? value.reason.trim().slice(0, 320) : '';
  if (!reason || !statuses.includes(value.status)) return {status:'unknown', reason:fallback};
  return {status:value.status, reason};
}

function pedagogyFinding(value) {
  const judgment = finding(value, '缺少有效的教学质量结论');
  const studentAction = typeof value?.studentAction === 'string' ? value.studentAction.trim().slice(0, 90) : '';
  const shortcut = finding(value?.shortcut, '缺少有效的捷径核对', ['found', 'none', 'unknown']);
  shortcut.reason = shortcut.reason.slice(0, 100);
  const status = shortcut.status === 'found' || judgment.status === 'fail' ? 'fail'
    : judgment.status === 'pass' && studentAction && shortcut.status === 'none' ? 'pass' : 'unknown';
  const shortcutLabel = {found:'发现捷径', none:'捷径核对', unknown:'捷径待核对'}[shortcut.status];
  const reason = [shortcutLabel+'：'+shortcut.reason, studentAction ? '学生操作：'+studentAction : '缺少具体的学生操作',
    judgment.reason.slice(0, 110)].join('。').slice(0, 320);
  return {status, reason, studentAction, shortcut};
}

function auditPractice(rows, packet, { causes = [], groupRows = rows, questionTypes = [] } = {}) {
  const results = Array.isArray(packet?.items) ? packet.items : [];
  const items = new Map(rows.map(row => {
    const matches = results.filter(item => item?.itemId === row.itemId);
    const result = matches.length === 1 ? matches[0] : null;
    const findings=[
      {name:'pi_accuracy', scope:'AI 数学与解析验收', ...finding(result?.accuracy, '缺少有效的数学与解析验收结论')},
      {name:'pi_pedagogy', scope:'AI 教学质量验收', ...pedagogyFinding(result?.pedagogy)}
    ];
    if(questionTypes.length){
      const actual=result?.questionType, status=!validQuestionType(actual)?'unknown':actual===row.questionType&&questionTypes.includes(actual)?'pass':'fail';
      findings.push({name:'pi_question_type',scope:'AI 实际题型核验',status,reason:{pass:'实际题面符合所选题型',fail:'实际题面与题型标记或所选题型不一致',unknown:'缺少实际题型核验'}[status],
        ...(validQuestionType(row.questionType)?{expectedType:row.questionType}:{}),...(validQuestionType(actual)?{actualType:actual}:{})});
    }
    return [row.itemId, findings];
  }));
  const group = finding(packet?.group, '缺少有效的题组验收结论');
  const ids = new Set(groupRows.map(row => row.itemId));
  const reviseItemIds = Array.isArray(packet?.group?.reviseItemIds)
    ? [...new Set(packet.group.reviseItemIds.filter(id => ids.has(id)))] : [];
  if (!causes.length) return {items, group:{...group, reviseItemIds}};

  const reported = Array.isArray(packet?.group?.causeCoverage) ? packet.group.causeCoverage : [];
  const byId=new Map(groupRows.map(row=>[row.itemId,row]));
  const causeCoverage = causes.map(({ causeIndex, questionType }) => {
    const matches = reported.filter(row => row?.causeIndex === causeIndex);
    const match = matches.length === 1 ? matches[0] : null;
    const itemIds = Array.isArray(match?.itemIds) ? [...new Set(match.itemIds.filter(id => ids.has(id)))] : [];
    const evidence = finding(match, '缺少该错因与实际题目的覆盖依据');
    if(evidence.status==='pass'&&questionType&&itemIds.length&&!itemIds.some(id=>byId.get(id)?.questionType===questionType)){
      Object.assign(evidence,{status:'fail',reason:'覆盖该错因的题与原错题题型不同'});
    }
    if (evidence.status === 'pass' && !itemIds.length) {
      Object.assign(evidence, { status: 'unknown', reason: '覆盖结论未引用可核对的题目' });
    }
    return { causeIndex, ...evidence, itemIds };
  });
  const missing = causeCoverage.filter(item => item.status === 'fail');
  const incomplete = causeCoverage.filter(item => item.status === 'unknown');
  const status = group.status === 'fail' || missing.length ? 'fail' : incomplete.length ? 'unknown' : group.status;
  const notes = [...missing, ...incomplete].map(item => `错因 ${item.causeIndex+1}：${item.reason}`);
  const reason = [group.reason, ...notes].join(' ').slice(0, 720);
  return {items, group:{ status, reason, reviseItemIds:[...new Set([...reviseItemIds, ...missing.flatMap(item => item.itemIds)])], causeCoverage }};
}

module.exports = {auditPractice, REQUIRED_PI_CHECKS};
