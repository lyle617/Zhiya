const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const taxonomy = require('../core/taxonomy.cjs');
const catalog = require('../lib/textbook-library.cjs');
const { selectPracticeMaterials } = require('../lib/practice-materials.cjs');
const { mappingInstructions, automaticRefs } = require('../core/pi-topic-mapper.cjs');
const { reorderPracticeChoices } = require('../core/diagnosis-choice-view.cjs');
const { practiceTaskKey } = require('../core/practice-context.cjs');
const { checkAnswer } = require('../core/practice-coaching.cjs');

test('confirmed elementary references survive the known taxonomy upgrade when the node is identical', () => {
  const { confirmedTopicRefs, normalizeTopicRefs } = require('../core/topic-refs.cjs');
  const sourceVersion = '1086f12823d0c13ff9cac5d5689dbf94ec3a028a';
  const reference = topicId => ({topicId, sourceVersion, status: 'confirmed'});
  const old = reference('cnm_p001');
  const movedChapter = reference('cnm_p108');
  assert.deepEqual(confirmedTopicRefs([old, movedChapter, reference('cnm_p286')]), [old, movedChapter]);
  assert.equal(normalizeTopicRefs([old])[0].sourceVersion, sourceVersion);
  assert.throws(() => normalizeTopicRefs([reference('cnm_p286')]), /版本不兼容/);
  const answers = ['2026-12-01', '2026-12-02'].map((day, index) => ({
    id: String(index), reviewStatus: 'confirmed', collectedAt: day + 'T12:00:00Z',
    review: [{ questionNo: '1', result: '正确', topicRefs: [old] }]
  }));
  const { topics: [topic] } = require('../core/practice-coaching.cjs').deriveGrowth({ answers });
  assert.equal(topic.attempts, 2);
  assert.equal(topic.independentOccasions, 0);
});

test('short practice changes the displayed choice and keeps the correct content and task identity', () => {
  const original = { prompt: '选出最小的数', answer: 'A', proposedAnswer: 'A',
    choices: [{ key: 'A', text: '1' }, { key: 'B', text: '3' }, { key: 'C', text: '2' }] };
  const variants = Array.from({ length: 24 }, (_, index) => reorderPracticeChoices(original, String(index)));
  assert.deepEqual(new Set(variants.map(question => question.answer)), new Set(['A', 'B', 'C']));
  for (const question of variants) {
    assert.equal(question.choices.find(choice => choice.key === question.answer).text, '1');
    assert.equal(question.proposedAnswer, question.answer);
    assert.equal(checkAnswer(question, question.answer).result, 'correct');
    assert.equal(practiceTaskKey(question), practiceTaskKey(original));
  }
  const dependent = { ...original, choices: [...original.choices.slice(0, 2), { key: 'C', text: '以上都不对' }] };
  assert.equal(reorderPracticeChoices(dependent, '1'), dependent);
  const extraChoice = { ...original, answer: 'E', explanation: '故选 E。',
    choices: [...original.choices, { key: 'D', text: '4' }, { key: 'E', text: '0' }] };
  assert.equal(reorderPracticeChoices(extraChoice, '0'), extraChoice);
  const explained = { ...original, explanation: '正确答案是 A。' };
  assert.equal(reorderPracticeChoices(explained, '1'), explained);
  assert.notEqual(practiceTaskKey(dependent), practiceTaskKey({ ...dependent, choices: [...dependent.choices].reverse() }));
});

test('automatic mapping covers primary by default and scopes each configured grade and semester', () => {
  const catalogIds = prompt => new Set([...prompt.matchAll(/^(cnm_\w+)\|/gm)].map(match => match[1]));
  const allPrimary = taxonomy.topics.filter(topic => topic.grade >= 1 && topic.grade <= 6);
  assert.deepEqual(catalogIds(mappingInstructions()), new Set(allPrimary.map(topic => topic.id)));
  for (let grade = 1; grade <= 6; grade++) {
    const curriculum = { grade, term: '下', edition: '人教版' };
    const scope = catalogIds(mappingInstructions(curriculum));
    const current = allPrimary.find(topic => topic.grade === grade && topic.semester === '下');
    assert.ok(scope.has(current.id));
    const future = taxonomy.topics.find(topic => topic.grade === grade + 1);
    assert.ok(!scope.has(future.id));
    assert.deepEqual(automaticRefs([current.id, future.id], '', curriculum).map(ref => ref.topicId), [current.id]);
  }
});

test('each grade and term reads its prepared textbook candidates with the selected edition', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-primary-index-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const expectations = [];
  const db = catalog.openIndex(root, true);
  try {
    const addBook = db.prepare('INSERT INTO books VALUES (?,?,?,?,?,?,?,?)');
    const addPage = db.prepare('INSERT INTO pages VALUES (?,?,?,?,?,?)');
    const annotate = db.prepare('INSERT INTO annotations VALUES (?,?,?,?,?,?,?)');
    for (let grade = 1; grade <= 6; grade++) {
      for (const term of ['上', '下']) {
        const topic = taxonomy.topics.find(topic => topic.grade === grade && topic.semester === term);
        const bookId = (grade * 2 + (term === '下' ? 1 : 0)).toString(16).padStart(64, '0');
        addBook.run(bookId, '课本', '数学', grade, term, '人教版', 'textbook', 2);
        addPage.run(bookId, 1, '目录\n' + topic.chapter + '\n' + topic.name, catalog.normalize('目录' + topic.chapter + topic.name), 'pdf', 0);
        addPage.run(bookId, 2, '综合复习', '综合复习', 'pdf', 0);
        annotate.run(bookId, 2, topic.chapter, '1', topic.id, null, null);
        expectations.push({ grade, term, topic, bookId });
      }
    }
  } finally { db.close(); }
  const { preparePrimaryMaterials } = require('../scripts/prepare-library-pages.cjs');
  assert.equal(preparePrimaryMaterials(root).filter(row => row.topicsWithPages > 0).length, 12);
  for (const { grade, term, topic, bookId } of expectations) {
    const [page] = await selectPracticeMaterials(root, topic, root, [], { grade, term, edition: '人教版' });
    assert.equal(page?.bookId, bookId);
    assert.equal(page.pdfPage, 2);
    assert.deepEqual(await selectPracticeMaterials(root, topic, root, [], { grade, term, edition: '另一版' }), []);
  }
});
