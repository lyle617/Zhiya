const blue = '#235ab4';
const fill = '#e9f2ff';
const green = '#dff3e9';
const figures = {
  cnm_p024_q1: '<polygon points="35,102 35,28 109,102" fill="'+fill+'"/><polygon points="123,28 197,28 197,102" fill="'+green+'"/>',
  cnm_p024_q2: '<rect x="85" y="59" width="58" height="58" fill="'+fill+'"/><polygon points="85,59 114,18 143,59" fill="'+green+'"/>',
  cnm_p024_q3: '<rect x="40" y="28" width="148" height="83" fill="'+fill+'"/><line x1="40" y1="28" x2="188" y2="111" stroke-dasharray="5 4"/>',
  cnm_p024_q4: '<rect x="69" y="21" width="90" height="90" fill="'+fill+'"/><line x1="114" y1="21" x2="114" y2="111"/><line x1="69" y1="66" x2="159" y2="66"/>'
};

function bankFigure(questionId) {
  if (!Object.hasOwn(figures, questionId)) return undefined;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="228" viewBox="0 0 228 136"><g stroke="'+blue+'" stroke-width="2" stroke-linejoin="round">'+figures[questionId]+'</g></svg>';
}

module.exports = {bankFigure};
