const fs = require('node:fs');
const path = require('node:path');
const base = path.join(__dirname, '..', 'vendor', 'cn-math-taxonomy');
const read = name => JSON.parse(fs.readFileSync(path.join(base, 'data', name + '.json'), 'utf8'));
const engine = require('../vendor/cn-math-taxonomy/diagnose/engine.js');
const version = require('../vendor/cn-math-taxonomy/SOURCE.json').commit;
const topics = read('topics').filter(topic => engine.subjectOf(topic) === 'math');
const byId = new Map(topics.map(topic => [topic.id, topic]));
const dependencies = read('dependencies').filter(edge => byId.has(edge.topicId) && byId.has(edge.prerequisiteId));
const questions = read('questions').filter(question => byId.has(question.topicId));
const graph = engine.buildGraph(topics, dependencies, questions);
const questionPoolPolicy = require('./question-pool-policy.json');
const questionPoolVersion = questionPoolPolicy.current;
const questionPools = new Map(Object.entries(questionPoolPolicy.versions).map(([poolVersion, exclusions]) => {
  const eligible = questions.filter(question => !Object.hasOwn(exclusions, question.id));
  return [poolVersion, { questions: eligible, graph: engine.buildGraph(topics, dependencies, eligible) }];
}));
const eligibleQuestions = questionPools.get(questionPoolVersion).questions;

// Regenerated and independently compared by scripts/audit-primary-bank.py.
const audit = require('./self-study-bank.json');
const { createHash } = require('node:crypto');
const questionsHash = createHash('sha256').update(fs.readFileSync(path.join(base,'data/questions.json'))).digest('hex');
const auditedIds = new Set(audit.sourceVersion===version && audit.questionsHash===questionsHash &&
  audit.questionPoolVersion===questionPoolVersion ? [...audit.stemSolved,...audit.calculated] : []);
const selfStudyQuestions = eligibleQuestions.filter(q=>auditedIds.has(q.id)).map(question=>{
  // The source may store a whole-number key for a prompt that explicitly requests decimal notation.
  if (question.type==='numeric' && /^-?\d+$/.test(question.answer) && /用小数作答/.test(question.prompt)) {
    return {...question,answer:question.answer+'.0'};
  }
  return question;
});
const selfStudyVersion = createHash('sha256').update(JSON.stringify(audit)).digest('hex');
// Disable the legacy diagnostic-question fallback for topics with no audited item.
const selfStudyGraph = engine.buildGraph(topics.map(({diagnostic_question,...topic})=>topic), dependencies, selfStudyQuestions);

function graphForDiagnosis(record) {
  if (record.sourceVersion !== version) return null;
  if (record.selfStudy === true) return record.selfStudyVersion===selfStudyVersion && record.questionPoolVersion===questionPoolVersion ? selfStudyGraph : null;
  if (record.questionPoolVersion === undefined) return graph;
  return questionPools.get(record.questionPoolVersion)?.graph ?? null;
}

// A retired manifest may change which question a seed would select. Replay a
// finished one-question record only against the exact audited item it displayed.
function graphForDiagnosisEvidence(record) {
  const current=graphForDiagnosis(record);
  if (current || !record.selfStudy || record.sourceVersion!==version || record.status!=='finished' ||
      !/^[a-f0-9]{64}$/.test(record.selfStudyVersion||'') || !questionPools.has(record.questionPoolVersion) ||
      record.session?.targets?.length!==1 || record.session.answers?.length!==1) return current;
  const [answer]=record.session.answers;
  const question=engine.questionById(selfStudyGraph,answer?.qid);
  if (!question || question.topicId!==answer.id || record.session.targets[0]!==question.topicId ||
      answer.prompt!==question.prompt || record.history?.[0]?.prompt!==question.prompt) return null;
  const bank=Object.create(selfStudyGraph.bank);
  bank[question.topicId]=[question];
  return {...selfStudyGraph,bank};
}

function getTopic(id) {
  const topic = byId.get(String(id));
  if (!topic) throw new Error('请选择有效的数学知识点');
  return topic;
}

function searchTopics({ query = '', grade, semester, limit = 60, offset = 0 } = {}) {
  const words = String(query).trim().toLocaleLowerCase('zh-CN');
  const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  const size = Math.max(1, Math.min(1000, Math.trunc(Number(limit)) || 60));
  const matches = topics.filter(topic => (!grade || topic.grade === Number(grade)) &&
    (!semester || topic.semester === semester) &&
    (!words || [topic.id, topic.name, topic.chapter, topic.description].some(value => String(value).toLocaleLowerCase('zh-CN').includes(words))));
  return { topics: matches.slice(start, start + size), nextOffset: start + size < matches.length ? start + size : null };
}

function selectPractice(topicIds, { count = 5, avoid = [], seed = 'practice', questionTypes } = {}) {
  if (!Array.isArray(topicIds) || !topicIds.length || topicIds.length > 1000) throw new Error('请先选择数学知识点');
  topicIds.forEach(getTopic);
  const selected = new Set(topicIds);
  const seen = new Set(avoid);
  let hash = 0;
  for (const character of String(seed)) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  const random = engine.mulberry32(hash);
  const { identifyQuestionType } = require('./practice-question-types.cjs');
  const pool = eligibleQuestions.filter(question => selected.has(question.topicId) &&
      (!questionTypes?.length || questionTypes.includes(identifyQuestionType(question))))
    .map(question => ({ question, order: random(), used: seen.has(question.id) ? 1 : 0 }))
    .sort((a, b) => a.used - b.used || a.order - b.order);
  return pool.slice(0, Math.max(1, Math.min(10, Number(count) || 5))).map(({ question }) => ({
    ...question, questionId: question.id, sourceVersion: version,
    topicName: getTopic(question.topicId).name,topicGrade:getTopic(question.topicId).grade,topicSemester:getTopic(question.topicId).semester,
    original: JSON.parse(JSON.stringify(question)), modified: false
  }));
}

module.exports = { version, topics, dependencies, questions, eligibleQuestions, selfStudyQuestions, selfStudyVersion, questionPoolVersion, graphForDiagnosis, graphForDiagnosisEvidence, engine, graph, getTopic, searchTopics, selectPractice };
