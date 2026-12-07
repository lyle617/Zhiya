const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { digest, directoryFor, practiceMaterialImages, selectPracticeMaterials } = require('../lib/practice-materials.cjs');

test('publishing uses the checked textbook page after OCR changes and detects a changed original', async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'sun-material-snapshot-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const library=require('../lib/textbook-library.cjs'), taxonomy=require('../core/taxonomy.cjs');
  const {buildPracticeContext,assertPracticeSourcesCurrent}=require('../core/practice-context.cjs');
  const {verifyPracticeMaterials}=require('../lib/practice-materials.cjs');
  const bytes=Buffer.from('synthetic original'),bookId=digest(bytes),topic=taxonomy.getTopic('cnm_p010');
  const owner=path.join(root,'tenant'),folder=path.join(library.directoryFor(root),'books');
  await fs.mkdir(folder,{recursive:true});
  const file=path.join(folder,bookId+'.pdf');
  await fs.writeFile(file,bytes);
  const db=library.openIndex(root,true);
  t.after(()=>db.close());
  db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?,?,?)').run(bookId,'合成教材','数学',topic.grade,'上','合成版','textbook',1);
  db.prepare('INSERT INTO pages VALUES(?,?,?,?,?,?)').run(bookId,1,topic.name,library.normalize(topic.name),'pdf',0);
  const deps={taxonomy,studentId:'fixture',resolveMaterials:topic=>selectPracticeMaterials(owner,topic,root),
    verifyMaterials:pages=>verifyPracticeMaterials(owner,pages,root)};
  const context=await buildPracticeContext({topicId:topic.id},deps);
  assert.equal(context.materials[0].bookId,bookId);
  db.prepare("UPDATE pages SET text='更新的索引', compact='更新的索引',textSource='ocr'").run();
  await assertPracticeSourcesCurrent(context,deps);
  await fs.writeFile(file,'changed original');
  await assert.rejects(assertPracticeSourcesCurrent(context,deps),{status:409});
});

test('loads matched course images for one household and holds back the answer page', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-course-pages-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const household = path.join(root, 'one');
  const dir = directoryFor(household);
  await fs.mkdir(dir, { recursive: true });
  const png = Buffer.from('synthetic exercise image');
  const page = { id: 'workbook', topicIds: ['cnm_p001'], title: '合成练习册', unit: '认识数', kind: 'workbook', printedPage: '6', pdfPage: 11, contentHash: digest(png) };
  const answers = { ...page, id: 'answers', kind: 'answers', contentHash: digest('answer image'), referenceFor: page.id };
  const file = path.join(dir, page.contentHash + '.png');
  await fs.writeFile(file, png);
  await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify([page, answers]));
  const selected = await selectPracticeMaterials(household, { id: 'cnm_p001' });
  assert.deepEqual(selected.map(x => x.id), ['workbook', 'answers']);
  assert.deepEqual(await selectPracticeMaterials(household, { id: 'cnm_p002' }), []);
  assert.deepEqual(await selectPracticeMaterials(path.join(root, 'other'), { id: 'cnm_p001' }), []);
  const parts = await practiceMaterialImages(household, selected);
  assert.equal(parts.length, 2);
  assert.equal(parts[1].data, png.toString('base64'));
  await fs.writeFile(file, 'modified');
  await assert.rejects(practiceMaterialImages(household, selected), /已变化/);
});

test('families share the default textbook while keeping private material and answers out of other families', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sun-shared-course-pages-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const first = path.join(root, 'tenants', 'first');
  const second = path.join(root, 'tenants', 'second');
  const topic = { id: 'cnm_p037' };
  const makePage = (id, kind) => ({
    id, kind, topicIds: [topic.id], title: id, unit: '分类与整理', printedPage: '1', pdfPage: 5, contentHash: digest(id)
  });
  const textbook = makePage('shared textbook', 'textbook');
  const answers = makePage('shared answers', 'answers');
  const privatePage = makePage('private workbook', 'workbook');
  for (const [owner, pages] of [[root, [textbook, answers]], [first, [privatePage]]]) {
    const dir = directoryFor(owner);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify(pages));
    for (const page of pages) await fs.writeFile(path.join(dir, page.contentHash + '.png'), page.id);
  }
  const select = family => selectPracticeMaterials(family, topic, root);
  const familyOne = await select(first);
  const familyTwo = await select(second);
  assert.deepEqual(familyOne.map(page => page.id), [privatePage.id, textbook.id]);
  assert.deepEqual(familyTwo.map(page => page.id), [textbook.id]);
  const images = await practiceMaterialImages(second, familyTwo, root);
  assert.deepEqual(images.filter(part => part.type === 'image').map(part => Buffer.from(part.data, 'base64').toString()), [textbook.id]);
});
