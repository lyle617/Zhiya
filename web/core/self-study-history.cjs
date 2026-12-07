// Use the same question identity for selecting a review at home and opening it.
function lastSeenSelfStudyQuestions(records, questions, version) {
  const seen=new Map(questions.map(q=>[q.id,0]));
  const byTopicAndPrompt=new Map(questions.map(q=>[q.topicId+'\n'+q.prompt.slice(0,200),q.id]));
  function note(id, at) {
    if (seen.has(id)) seen.set(id,Math.max(seen.get(id),Date.parse(at)||0));
  }
  for (const record of records) {
    if (record.kind==='diagnosis' && record.sourceVersion===version) {
      record.session.answers.forEach((answer,i)=>note(answer.qid,record.history?.[i]?.at||record.updatedAt));
      for (const id of record.assistedQuestions||[]) {
        for (const at of [].concat(record.assistanceAt?.[id]||record.updatedAt)) note(id,at);
      }
    }
    if (record.kind==='practice') {
      for (const item of Object.values(record.items)) {
        const id=byTopicAndPrompt.get(item.topicId+'\n'+item.prompt);
        for (const attempt of item.attempts) note(id,attempt.at);
        for (const hint of item.hints||[]) note(id,hint.at);
      }
    }
  }
  return seen;
}

function nextSelfStudyReview(reviewDue, records, taxonomy) {
  if (!reviewDue.length) return null;
  const wanted=new Set(reviewDue.map(topic=>topic.topicId));
  const candidates=taxonomy.selfStudyQuestions.filter(q=>wanted.has(q.topicId));
  const seen=lastSeenSelfStudyQuestions(records,candidates,taxonomy.version);
  const available=new Set(candidates.filter(q=>!seen.get(q.id)).map(q=>q.topicId));
  const next=reviewDue.find(topic=>available.has(topic.topicId));
  return next?{topicId:next.topicId,name:next.name}:null;
}

module.exports={lastSeenSelfStudyQuestions,nextSelfStudyReview};
