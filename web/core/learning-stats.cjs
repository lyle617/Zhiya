const taxonomy = require("./taxonomy.cjs");
const { confirmedTopicRefs } = require("./topic-refs.cjs");
const WRONG_RESULTS = new Set(["部分正确", "错误", "未作答"]);

function deriveLearningStats(answers, now = new Date()) {
  const confirmed = (Array.isArray(answers) ? answers : []).filter((answer) => answer && answer.reviewStatus === "confirmed");
  const questions = confirmed.flatMap((answer) => (Array.isArray(answer.review) ? answer.review : [])
    .flatMap((question, index) => question.result === "待核对" ? [] : [{ answer, question, index }]));
  const correctCount = questions.filter(({ question }) => question.result === "正确").length;
  const mistakes = questions
    .filter(({ question }) => WRONG_RESULTS.has(question.result))
    .map(({ answer, question, index }) => ({
      id: answer.id + "-" + index,
      answerId: answer.id,
      questionIndex: index,
      questionNo: question.questionNo || String(index + 1),
      title: (answer.title || "作答记录") + " · 第 " + (question.questionNo || String(index + 1)) + " 题",
      source: answer.title || "作答记录",
      studentName: answer.studentName || "",
      studentId: answer.studentId || null,
      topic: (Array.isArray(question.knowledgePoints) ? question.knowledgePoints : []).join(" · ") || "未标记知识点",
      knowledgePoints: Array.isArray(question.knowledgePoints) ? question.knowledgePoints : [],
      topicRefs: Array.isArray(question.topicRefs) ? question.topicRefs : [],
      reviewRevision: answer.reviewRevision || 0,
      errorType: question.errorType || "未标记",
      result: question.result,
      status: question.mastered ? "mastered" : "active",
      subject: answer.subject || "",
      collectedAt: answer.collectedAt || ""
    }));

  const cutoff = new Date(now).getTime() - 30 * 24 * 60 * 60 * 1000;
  const recentCount = confirmed.filter((answer) => {
    const time = new Date(answer.collectedAt || "").getTime();
    return Number.isFinite(time) && time >= cutoff;
  }).length;
  const topicCounts = new Map();
  const errorCounts = new Map();
  for (const mistake of mistakes) {
    errorCounts.set(mistake.errorType, (errorCounts.get(mistake.errorType) || 0) + 1);
    const topics = mistake.knowledgePoints.length ? mistake.knowledgePoints : ["未标记知识点"];
    for (const topic of topics) topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1);
  }

  const standardCounts = new Map();
  const unmatchedCounts = new Map();
  for (const mistake of mistakes) {
    let matched = false;
    for (const ref of confirmedTopicRefs(!mistake.subject || mistake.subject === "数学" ? mistake.topicRefs : [])) {
      try {
        const topic = taxonomy.getTopic(ref.topicId);
        const previous = standardCounts.get(topic.id) || { topicId: topic.id, name: topic.name, count: 0, activeCount: 0 };
        previous.count++;
        previous.activeCount += Number(mistake.status === "active");
        standardCounts.set(topic.id, previous);
        matched = true;
      } catch {}
    }
    if (!matched) for (const name of mistake.knowledgePoints.length ? mistake.knowledgePoints : ["未标记知识点"]) {
      const previous = unmatchedCounts.get(name) || { name, count: 0, activeCount: 0 };
      previous.count++;
      previous.activeCount += Number(mistake.status === "active");
      unmatchedCounts.set(name, previous);
    }
  }
  return {
    standardTopics: [...standardCounts.values()].sort((a,b) => b.count-a.count),
    unmatchedTopics: [...unmatchedCounts.values()].sort((a,b)=>b.count-a.count),
    confirmedCount: confirmed.length,
    recentCount,
    questionCount: questions.length,
    correctCount,
    accuracy: questions.length ? Math.round(correctCount / questions.length * 100) : null,
    mistakes,
    topics: [...topicCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN")),
    errors: [...errorCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"))
  };
}

module.exports = { deriveLearningStats };
