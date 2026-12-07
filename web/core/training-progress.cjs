const { onlineFormat, questionKeyOf } = require('./practice-coaching.cjs');

function trainingProgress(training, answers, practice) {
  const linked = answers.filter(row => row.trainingId === training.id && row.studentId === training.studentId);
  const confirmed = linked.filter(row => row.reviewStatus === 'confirmed');
  const items = practice?.studentId === training.studentId && practice.trainingId === training.id ? practice.items : {};
  let onlineCount = 0, independent = 0, assisted = 0, skipped = 0, started = false;
  let firstOpen = null, firstSkipped = null, firstPaper = null;
  training.questions.forEach((question, index) => {
    if (!onlineFormat(question)) {
      firstPaper ??= index;
      return;
    }
    onlineCount++;
    const item = items?.[questionKeyOf(training, question, index)];
    if (item) started = true;
    const correct = item?.attempts.find(attempt => attempt.result === 'correct');
    if (correct) {
      if (correct.hintLevel) assisted++;
      else independent++;
    } else if (item?.skipped) {
      skipped++;
      firstSkipped ??= index;
    } else firstOpen ??= index;
  });
  const solved = independent + assisted;
  const paperCount = training.questions.length - onlineCount;
  // Older submissions could cover the entire printed sheet, including its online questions.
  const wholePaper = onlineCount > 0 && !started && linked.some(row => !paperCount || !row.trainingSubmission);
  const paperStatus = confirmed.length ? 'graded' : linked.length ? 'submitted' : paperCount ? 'needed' : null;
  const remainingOnline = wholePaper ? 0 : onlineCount - solved;
  let status = 'ready';
  if (training.status !== 'approved') status = 'draft';
  else if (remainingOnline) status = started || linked.length ? 'in_progress' : 'ready';
  else if (paperStatus === 'needed') status = 'awaiting_photo';
  else if ((paperCount || wholePaper) && paperStatus === 'submitted') status = 'awaiting_review';
  else status = 'complete';
  return {
    status, complete: status === 'complete', childTodo: ['ready','in_progress','awaiting_photo'].includes(status),
    onlineCount, solved, independent, assisted, skipped, paperCount, paperStatus, wholePaper,
    resumeIndex: remainingOnline ? firstOpen ?? firstSkipped : paperStatus === 'needed' ? firstPaper : null,
    linkedCount: linked.length, confirmedCount: confirmed.length,
    pendingAnswerId: linked.find(row => row.reviewStatus !== 'confirmed')?.id || null,
    reportId: confirmed[0]?.id || null
  };
}

function deriveTrainingProgress(trainings = [], answers = [], practices = []) {
  const saved = new Map(practices.map(record => [record.trainingId, record]));
  const rows = trainings.map(training => ({
    ...training, progress: trainingProgress(training, answers, saved.get(training.id))
  }));
  return { trainings: rows, completedCount: rows.filter(row => row.progress.complete).length };
}

module.exports = { deriveTrainingProgress, trainingProgress };
