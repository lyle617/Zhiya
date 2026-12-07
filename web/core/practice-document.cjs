const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { escape, questionHtml, answerHtml } = require('../public/shared/knowledge-render.js');

function createPracticeHtml(record, { answers = false } = {}) {
  if (record.status !== 'approved') throw new Error('请先审核练习再打印');
  const resource = file => pathToFileURL(path.join(__dirname, '..', 'node_modules', 'katex', 'dist', file)).href;
  const first = record.questions[0];
  const sharedTopic = first?.topicName && record.questions.every(question =>
    question.topicName === first.topicName && question.topicGrade === first.topicGrade && question.topicSemester === first.topicSemester);
  const topicLabel = sharedTopic && first.topicName !== record.topic ? first.topicName : '';
  const gradeLabel = sharedTopic && Number.isInteger(first.topicGrade)
    ? first.topicGrade <= 9 ? first.topicGrade + '年级' + (['上', '下'].includes(first.topicSemester) ? first.topicSemester + '册' : '') : '高中册次'
    : '';
  const metadata = [topicLabel, gradeLabel].filter(Boolean).join(' · ');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' + escape(record.topic) + '</title>' +
    '<link rel="stylesheet" href="' + resource('katex.min.css') + '"><style>@page{size:A4;margin:16mm}body{font:16px/1.7 system-ui;color:#172033}h1{font-size:24px}li{padding:8px 0 24px;break-inside:avoid}.knowledge-stem{white-space:pre-wrap}.knowledge-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 16px}.knowledge-options>div{break-inside:avoid;margin:0}.knowledge-figure svg{max-width:100%;width:220px;height:auto;max-height:160px}.knowledge-figure svg[width="360"]{width:360px;max-height:260px}.knowledge-options .knowledge-figure svg{width:170px;max-height:120px}footer{position:fixed;left:0;right:0;bottom:0;font-size:11px;line-height:1.3;color:#556070}li.student-question{min-height:110px}</style><body><h1>' + escape(record.topic) + (answers ? ' · 答案与解析' : ' · 练习题') + '</h1>' +
    (metadata ? '<p class="knowledge-note">' + escape(metadata) + '</p>' : '') +
    '<p>' + (answers ? '供家长核对，和题目页分开保存。' : '姓名：____________　日期：____________') + '</p><ol>' + record.questions.map(question => '<li class="' + (answers ? 'answer-question' : 'student-question') + '">' + questionHtml(sharedTopic ? { ...question, topicName: undefined } : question) + (answers ? answerHtml(question) : '') + '</li>').join('') +
    '</ol><footer>题目来源：' + escape(String(record.source || '家庭练习').replace(/(^|[^A-Za-z])Pi(?![A-Za-z])/g, '$1AI')) + '；共 ' + record.questions.length + ' 题。经家长审核使用。</footer>' +
    (answers ? '<style>body{font-size:14px;line-height:1.55}h1{font-size:22px}.knowledge-stem{font-size:14px}li{padding:6px 0 12px}li p{margin:6px 0}</style>' : '') +
    '<script src="' + resource('katex.min.js') + '"></script><script src="' + resource('contrib/auto-render.min.js') + '"></script><script>renderMathInElement(document.body,{delimiters:[{left:"$$",right:"$$",display:true},{left:"$",right:"$",display:false}],throwOnError:false});</script></body></html>';
}
module.exports = { createPracticeHtml };
