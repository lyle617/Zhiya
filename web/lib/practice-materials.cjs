const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const textbooks = require('./textbook-library.cjs');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const directoryFor = root => path.join(root, 'config', 'practice-materials');
const curatedEdition = page => page.curriculumEdition ||
  (/^(?:53-)?rj-/u.test(page.id) ? '人教版' : page.edition);

async function readMaterialIndex(root) {
  const file = path.join(directoryFor(root), 'index.json');
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function selectPracticeMaterials(root, topic, publicRoot, sourceRefs = [], curriculum) {
  const [privatePages, publicPages] = await Promise.all([
    readMaterialIndex(root), publicRoot ? readMaterialIndex(publicRoot) : []
  ]);
  const selected = privatePages.filter(page => page.topicIds.includes(topic.id));
  const seen = new Set(selected.map(page => page.id));
  const curated = [
    ...selected,
    ...publicPages.filter(page => page.kind !== 'answers' && page.topicIds.includes(topic.id) && !seen.has(page.id) &&
        (!curriculum?.edition || curatedEdition(page) === curriculum.edition))
      .map(page => ({ ...page, library: 'public' }))
  ].map(({ topicIds, ...page }) => page);
  if (!publicRoot) return curated;
  // Reuse the reviewed source if this is a follow-up to an identified worksheet.
  const cited = sourceRefs.filter(ref => ref.bookId && ['source','related'].includes(ref.relation))
    .map(ref => textbooks.getPage(publicRoot, ref.bookId, ref.pdfPage))
    .filter(page => page && ['textbook','workbook','assessment'].includes(page.kind));
  const edition = curriculum?.edition;
  const prepared = textbooks.preparedMaterialPages(publicRoot, topic.id, edition);
  const fallback = prepared.some(page => page.kind === 'textbook') || curated.some(page => page.kind === 'textbook') ? [] :
    textbooks.searchPages(publicRoot, {topic:topic.id,subject:'数学',grade:topic.grade,term:topic.semester,edition,kind:'textbook',limit:2});
  const related = [...fallback, ...prepared.filter(page => page.kind === 'textbook').slice(0, 1),
    ...prepared.filter(page => page.kind !== 'textbook').slice(0, 1)];
  const seenPages = new Set();
  for (const page of [...cited,...related]) {
    const key = page.bookId + ':' + page.pdfPage;
    if (seenPages.has(key)) continue;
    seenPages.add(key);
    curated.push({library:'textbooks',id:key,bookId:page.bookId,pdfPage:page.pdfPage,title:page.title,
      kind:page.kind,edition:page.edition||'',unit:page.unit||topic.name,printedPage:page.printedPage,text:(page.text||'').slice(0,1000)});
    if (seenPages.size === 2) break;
  }
  return curated;
}

async function practiceMaterialImages(root, pages = [], publicRoot, pdfQueue) {
  const images = [];
  for (const page of pages.filter(item => item.kind !== 'answers')) {
    const owner = page.library === 'public' ? publicRoot : root;
    const bytes = page.library === 'textbooks' ? await textbooks.renderPage(publicRoot,page.bookId,page.pdfPage,pdfQueue) : await materialBytes(owner, page.contentHash);
    if (!bytes) throw new Error('教材页已变化，请重新准备练习');
    images.push({ type: 'text', text: [page.title,page.unit,page.printedPage && '印刷第 '+page.printedPage+' 页','PDF 第 '+page.pdfPage+' 页'].filter(Boolean).join(' · ') },
      { type: 'image', mimeType: 'image/png', data: bytes.toString('base64') });
  }
  return images;
}

async function materialBytes(root, hash) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('教材页版本无效');
  const bytes = await fs.readFile(path.join(directoryFor(root), hash + '.png'));
  if (digest(bytes) !== hash) throw new Error('教材页已变化，请重新导入');
  return bytes;
}

async function readPublicMaterialPage(root, hash) {
  const pages = await readMaterialIndex(root);
  if (!pages.some(page => page.contentHash === hash && ['textbook', 'workbook'].includes(page.kind))) return null;
  return materialBytes(root, hash);
}

async function verifyPracticeMaterials(root, pages, publicRoot) {
  const indexes = new Map();
  for (const page of pages) {
    if (page.library === 'textbooks') {
      const entry = textbooks.getPage(publicRoot, page.bookId, page.pdfPage);
      if (!entry || !['textbook','workbook','assessment'].includes(entry.kind)) throw new Error('教材原页已变化');
      const file = path.join(textbooks.directoryFor(publicRoot), 'books', page.bookId + '.pdf');
      await textbooks.verifiedPdf(file, page.bookId);
      continue;
    }
    const owner = page.library === 'public' ? publicRoot : root;
    if (!indexes.has(owner)) indexes.set(owner, await readMaterialIndex(owner));
    if (!indexes.get(owner).some(entry => entry.id === page.id && entry.contentHash === page.contentHash &&
        entry.kind === page.kind && entry.pdfPage === page.pdfPage)) throw new Error('教材选页已变化');
    await materialBytes(owner, page.contentHash);
  }
}

module.exports = { selectPracticeMaterials, practiceMaterialImages, verifyPracticeMaterials, readPublicMaterialPage, readMaterialIndex, directoryFor, digest };
