(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KnowledgeRender = factory();
})(typeof window === 'object' ? window : globalThis, function() {
  'use strict';
  const normalizedStem = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/gu,' ')
    .replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu,'');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  const tags = new Set('svg polygon line path circle ellipse rect text defs marker g'.split(' '));
  const attrs = new Set('xmlns viewBox points fill fill-opacity stroke x1 y1 x2 y2 stroke-width stroke-dasharray stroke-linejoin stroke-linecap d cx cy r rx ry x y width height font-family font-weight font-size text-anchor id markerWidth markerHeight refX refY orient marker-end transform'.split(' '));
  function safeSvg(value) {
    const svg = String(value || '');
    if (!svg || svg.length > 100000 || !/^<svg\b/.test(svg) || !/<\/svg>\s*$/.test(svg) || /<!|<\?|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/.test(svg)) return '';
    let invalid = false;
    const stripped = svg.replace(/<\/?([\w:-]+)([^<>]*?)\/?\s*>/g, (tag, name, rest) => {
      if (!tags.has(name)) invalid = true;
      const remaining = rest.replace(/\s+([\w:-]+)\s*=\s*("[^"]*"|'[^']*')/g, (_, attribute, quoted) => {
        const val = quoted.slice(1, -1);
        if (!attrs.has(attribute) || (attribute === 'xmlns' ? val !== 'http://www.w3.org/2000/svg' : /[<>]|(?:javascript|data|https?):|expression\s*\(/i.test(val)) ||
          (/url\s*\(/i.test(val) && !/^url\(#[A-Za-z][\w-]*\)$/.test(val))) invalid = true;
        return '';
      });
      if (remaining.trim()) invalid = true;
      return '';
    });
    return invalid || /[<>]/.test(stripped) ? '' : svg;
  }
  function figureHtml(figure) {
    const svg = safeSvg(figure);
    return svg ? '<div class="knowledge-figure">' + svg + '</div>' : '';
  }
  function choiceLabel(question, index) {
    const choices = question.choices;
    const key = choices[index]?.key;
    return question.hideChoiceKeys || choices.some(choice => /^\d+$/.test(choice.key))
      ? String.fromCharCode(97 + index) : String(key ?? '').toLowerCase();
  }
  function choiceHtml(choice, question, index) {
    return '<strong>' + escape(choiceLabel(question, index)) + '.</strong> ' +
      (question.hideChoiceText ? '' : escape(choice.text)) + figureHtml(choice.figure);
  }
  function questionHtml(question) {
    const diagram = question.figure ? safeSvg(question.figure) : '';
    return (question.topicName?'<p class="knowledge-note">'+escape(question.topicName)+' · '+escape(question.topicGrade<=9?question.topicGrade+'年级'+(question.topicSemester||''):'高中册次')+(question.selectionReason?' · '+escape(question.selectionReason):'')+'</p>':'')+'<div class="knowledge-stem">' + escape(question.prompt) + '</div>' +
      (question.figure ? (diagram ? '<div class="knowledge-figure">' + diagram + '</div>' : '<p>配图格式不支持，请核对题目。</p>') : '') +
      (Array.isArray(question.choices) ? '<div class="knowledge-options">' + question.choices.map((choice,index) => '<div>' + choiceHtml(choice, question, index) + '</div>').join('') + '</div>' : '');
  }
  function answerHtml(question) {
    const index=question.choices?.findIndex(choice=>String(choice.key).toLowerCase()===String(question.answer).trim().toLowerCase())??-1;
    const answer=index>=0?choiceLabel(question,index):question.answer;
    const prefix=question.answerChoiceLabel?question.answerChoiceLabel+'. ':'';
    return '<p><strong>参考答案：</strong>' + escape(prefix+String(answer??'')) + '</p>' + figureHtml(question.answerFigure) +
      (question.explanation ? '<p>' + escape(question.explanation) + '</p>' : '');
  }
  function summaryHtml(view, name = id => id) {
    const summary=view.summary||{},evidence=view.evidence||{},array=value=>Array.isArray(value)?value:[];
    const mastered=array(summary.mastered),unconfirmed=new Set(array(summary.unconfirmed));
    const assisted=array(summary.untested).filter(id=>evidence[id]?.source==='assisted');
    const groups=[['掌握 · 直接作答',mastered.filter(id=>evidence[id]?.source==='direct')],['掌握 · 先修推断',mastered.filter(id=>evidence[id]?.source==='inferred')],['薄弱 · 已复测',array(summary.weak).filter(id=>!unconfirmed.has(id))],['不稳',array(summary.shaky)]];
    const excluded=[...new Set(array(summary.roots).flatMap(root=>array(root.outOfScopePrereqs)))];
    return '<div class="knowledge-result-grid">'+groups.map(([label,ids])=>'<div><span>'+label+'</span><strong>'+ids.length+'</strong><p class="knowledge-note">'+(ids.map(id=>escape(name(id))).join('、')||'暂无')+'</p></div>').join('')+'</div>'+
      (mastered.some(id=>!['direct','inferred'].includes(evidence[id]?.source))?'<p class="knowledge-note">原记录标为掌握、未区分证据来源：'+mastered.filter(id=>!['direct','inferred'].includes(evidence[id]?.source)).map(id=>escape(name(id))).join('、')+'。</p>':'')+
      (unconfirmed.size?'<p class="knowledge-note"><strong>待复测：</strong>'+[...unconfirmed].map(id=>escape(name(id))).join('、')+'。尚未完成确认题，暂不当作已确认薄弱。</p>':'')+
      (assisted.length?'<p class="knowledge-note"><strong>有帮助的练习：</strong>'+assisted.map(id=>escape(name(id))).join('、')+'。独立作答的证据仍不足。</p>':'')+
      '<p class="knowledge-note">范围内未测 '+array(summary.untested).length+' 个知识点。直接作答与先修推断来自不同证据，请分别查看。</p>'+
      (excluded.length?'<p class="knowledge-note"><strong>本次范围外、尚未检查的先修：</strong>'+excluded.map(id=>escape(name(id))).join('、')+'。</p>':'');
  }
  function historyHtml(history) {
    return (Array.isArray(history)?history:[]).map(item=>'<details class="knowledge-evidence"><summary>'+escape(item.prompt)+' · '+escape({correct:'正确',wrong:'错误',skip:'暂时不会'}[item.result]||item.result)+(item.assisted?' · 有帮助的练习':'')+'</summary><p>你的作答：'+escape((item.textChoiceLabel?item.textChoiceLabel+'. ':'')+(item.text||'未填写'))+'</p>'+figureHtml(item.textFigure)+answerHtml(item)+'</details>').join('');
  }
  return { escape, safeSvg, questionHtml, choiceLabel, choiceHtml, answerHtml,summaryHtml,historyHtml,normalizedStem };
});
