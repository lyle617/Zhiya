const { test } = require('node:test');
const assert = require('node:assert/strict');
const taxonomy = require('../core/taxonomy.cjs');
const source = require('../vendor/cn-math-taxonomy/SOURCE.json');

test('uses the original upstream data and accepts both parts of a compound answer', () => {
  assert.equal(source.url, 'https://github.com/xiaoyang111222/cn-math-taxonomy.git');
  const candidates = taxonomy.selectPractice(['cnm_p268'], { count: 10 });
  const question = candidates.find(item => item.questionId === 'cnm_p268_q3');
  assert.equal(question.answer, '6，48');
  assert.equal(taxonomy.engine.judgeQuestion(question, '6,48').verdict, 'correct');
  assert.equal(taxonomy.engine.judgeQuestion(question, '48').verdict, 'wrong');
});
