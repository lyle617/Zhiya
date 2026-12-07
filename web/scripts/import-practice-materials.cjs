const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { directoryFor, digest, readMaterialIndex } = require('../lib/practice-materials.cjs');
const { UUID_PATTERN } = require('../core/training-store.cjs');

const textbooks = '人教版•小学数学【电子课本】';
const workbook = path.join('53天天练(1-6年级)', '26秋《53天天练》数学(1-6年级)', '2026秋《53天天练》数学 RJ 1年级上');
const workbookFile = path.join(workbook, '26秋季 53天天练数学人教一年级 主书.pdf');
const answersFile = path.join(workbook, '答案 数学人教一年级   .pdf');
const workbookTitle = '53天天练数学一年级上册（RJ）';
const workbookEdition = '2024年6月第1版，2026年6月重印';
const gradeOne = ['cnm_p001'];
const gradeTwo = ['cnm_p037'];
const workbookTwo = path.join('53天天练(1-6年级)', '26秋《53天天练》数学(1-6年级)', '2026秋《53天天练》数学 RJ 2年级上');
const firstPages = [
  { id: 'rj-1a-count', title: '人教版数学一年级上册', edition: '归档人教版一年级上册', unit: '5以内数的认识和加、减法', kind: 'textbook', topicIds: gradeOne, pdfPage: 18, printedPage: '13', file: path.join(textbooks, '最新【人教版】1年级数学课本•上册.pdf') },
  { id: '53-rj-1a-count', title: workbookTitle, edition: workbookEdition, unit: '1～5的认识', kind: 'workbook', topicIds: gradeOne, pdfPage: 11, printedPage: '6', file: workbookFile },
  { id: '53-rj-1a-count-answers', title: workbookTitle+'答案', edition: '2026秋配套', unit: '1～5的认识', kind: 'answers', referenceFor: '53-rj-1a-count', topicIds: gradeOne, pdfPage: 3, printedPage: '102', file: answersFile },
  { id: '53-rj-1a-ordinal', title: workbookTitle, edition: workbookEdition, unit: '第几', kind: 'workbook', topicIds: ['cnm_p003'], pdfPage: 13, printedPage: '8', file: workbookFile },
  { id: '53-rj-1a-ordinal-answers', title: workbookTitle+'答案', edition: '2026秋配套', unit: '第几', kind: 'answers', referenceFor: '53-rj-1a-ordinal', topicIds: ['cnm_p003'], pdfPage: 3, printedPage: '102', file: answersFile },
  { id: '53-rj-1a-mixed', title: workbookTitle, edition: workbookEdition, unit: '加减混合', kind: 'workbook', topicIds: ['cnm_p013'], pdfPage: 46, printedPage: '41', file: workbookFile },
  { id: '53-rj-1a-mixed-answers', title: workbookTitle+'答案', edition: '2026秋配套', unit: '加减混合', kind: 'answers', referenceFor: '53-rj-1a-mixed', topicIds: ['cnm_p013'], pdfPage: 18, printedPage: '117', file: answersFile },
  { id: 'rj-1b-shapes', title: '人教版数学一年级下册', edition: '归档人教版一年级下册', unit: '认识平面图形', kind: 'textbook', topicIds: ['cnm_p024'], pdfPage: 7, printedPage: '3', file: path.join(textbooks, '最新【人教版】1年级数学课本•下册.pdf') },
  { id: 'rj-2a-sort', title: '人教版数学二年级上册', edition: '归档人教版二年级上册', unit: '分类与整理', kind: 'textbook', topicIds: gradeTwo, pdfPage: 5, printedPage: '1', file: path.join(textbooks, '最新【人教版】2年级数学课本•上册.pdf') },
  { id: '53-rj-2a-sort', title: '53天天练数学二年级上册（RJ）', edition: '2026秋', unit: '分类与整理（1）', kind: 'workbook', topicIds: gradeTwo, pdfPage: 6, printedPage: '1', file: path.join(workbookTwo, '26秋季天天练 二年级数学人教 主书.pdf') },
  { id: '53-rj-2a-sort-answers', title: '53天天练数学二年级上册（RJ）答案', edition: '2026秋配套', unit: '分类与整理（1）', kind: 'answers', referenceFor: '53-rj-2a-sort', topicIds: gradeTwo, pdfPage: 2, printedPage: '117', file: path.join(workbookTwo, '答案二年级数学人教    .pdf') }
];

async function importPracticeMaterials({ archiveRoot, tenantRoot, pages = firstPages }) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const resource = name => path.join(pdfjsRoot, name) + path.sep;
  const root = await fs.realpath(archiveRoot), destination = directoryFor(tenantRoot);
  const index = [];
  await fs.mkdir(destination, { recursive: true, mode: 0o700 });
  for (const { file, ...source } of pages) {
    const pdf = await fs.realpath(path.resolve(root, file));
    if (!pdf.startsWith(root + path.sep)) throw new Error('教材文件超出归档目录');
    const task = getDocument({ url: pathToFileURL(pdf).href, isEvalSupported: false, enableXfa: false, useWorkerFetch: false,
      cMapUrl: resource('cmaps'), cMapPacked: true, standardFontDataUrl: resource('standard_fonts'),
      wasmUrl: resource('wasm'), iccUrl: resource('iccs') });
    try {
      const document = await task.promise;
      const page = await document.getPage(source.pdfPage);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1450 / Math.max(original.width, original.height) });
      const canvas = document.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      try {
        await page.render({ canvasContext: canvas.context, viewport, background: 'white' }).promise;
        const bytes = canvas.canvas.toBuffer('image/png'), contentHash = digest(bytes);
        const text = (await page.getTextContent()).items.map(item => item.str || '').join(' ').trim().slice(0, 1400);
        await fs.writeFile(path.join(destination, contentHash + '.png'), bytes, { mode: 0o600, flag: 'wx' }).catch(error => {
          if (error.code !== 'EEXIST') throw error;
        });
        index.push({ ...source, contentHash, ...(source.kind !== 'answers' && text ? { text } : {}) });
      } finally { document.canvasFactory.destroy(canvas); }
    } finally { await task.destroy(); }
  }
  const temporary = path.join(destination, '.' + randomUUID() + '.json');
  try {
    const merged = new Map((await readMaterialIndex(tenantRoot)).map(page => [page.id, page]));
    for (const page of index) merged.set(page.id, page);
    await fs.writeFile(temporary, JSON.stringify([...merged.values()], null, 2), { mode: 0o600 });
    await fs.rename(temporary, path.join(destination, 'index.json'));
  } finally { await fs.rm(temporary, { force: true }); }
  return index;
}

if (require.main === module) (async () => {
  const { values } = parseArgs({ options: { 'archive-root': { type: 'string' }, 'data-dir': { type: 'string' }, 'tenant-id': { type: 'string' } } });
  if (!values['archive-root'] || !values['data-dir'] || values['tenant-id'] !== undefined && !UUID_PATTERN.test(values['tenant-id'])) {
    throw new Error('请提供 --archive-root 和 --data-dir。导入单个家庭时另加 --tenant-id');
  }
  const dataRoot = path.resolve(values['data-dir']);
  const tenantRoot = values['tenant-id'] ? path.join(dataRoot, 'tenants', values['tenant-id']) : dataRoot;
  if (values['tenant-id']) await fs.access(tenantRoot);
  const pages = await importPracticeMaterials({ archiveRoot: values['archive-root'], tenantRoot });
  console.log(JSON.stringify(pages.map(({ id, title, pdfPage, printedPage }) => ({ id, title, pdfPage, printedPage }))));
})().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { importPracticeMaterials };
