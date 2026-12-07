const taxonomy = require('../core/taxonomy.cjs');

const topics = taxonomy.topics.filter(topic => topic.grade >= 1 && topic.grade <= 6);
const editionMatches = (page, edition) => !edition || page.edition === edition ||
  (page.kind !== 'textbook' && page.edition.split(/\s+/u).includes(edition));

function preparePrimaryMaterials(db, normalize) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS primary_material_pages (' +
      'taxonomyVersion TEXT NOT NULL, topicId TEXT NOT NULL, bookId TEXT NOT NULL, pdfPage INTEGER NOT NULL,' +
      'rank INTEGER NOT NULL, PRIMARY KEY(taxonomyVersion,topicId,bookId,pdfPage),' +
      'FOREIGN KEY(bookId,pdfPage) REFERENCES pages(bookId,pdfPage) ON DELETE CASCADE);' +
      'DELETE FROM primary_material_pages;'
    );
    const pages = db.prepare(
      "SELECT b.bookId,b.kind,b.edition,p.pdfPage,p.compact FROM pages p JOIN books b USING(bookId) " +
      "WHERE b.subject='数学' AND b.grade=? AND b.term=? AND b.kind IN ('textbook','workbook','assessment') " +
      'ORDER BY b.kind,b.bookId,p.pdfPage'
    );
    const insert = db.prepare('INSERT INTO primary_material_pages VALUES (?,?,?,?,?)');
    const annotations = new Set(db.prepare('SELECT bookId,pdfPage,topicId FROM annotations').all()
      .map(({bookId,pdfPage,topicId}) => [bookId,pdfPage,topicId].join(':')));
    const terms = [];
    for (let grade = 1; grade <= 6; grade++) {
      for (const term of ['上', '下']) {
        const semesterTopics = topics.filter(topic => topic.grade === grade && topic.semester === term);
        const sourcePages = pages.all(grade, term);
        let topicsWithPages = 0, links = 0;
        for (const topic of semesterTopics) {
          const name = normalize(topic.name);
          const chapter = normalize(topic.chapter.replace(/^.*?第[\d一二三四五六七八九十]+单元\s*/u, ''));
          const matched = sourcePages.flatMap(page => {
            const exact = annotations.has([page.bookId,page.pdfPage,topic.id].join(':'));
            if (!exact && /^(?:数学|本书)?目录/u.test(page.compact)) return [];
            const rank = exact ? 3 : page.compact.includes(name) ? 2 :
              chapter.length >= 3 && page.compact.slice(0, 180).includes(chapter) ? 1 : 0;
            return rank ? [{ ...page, rank }] : [];
          });
          if (matched.length) topicsWithPages++;
          for (const page of matched) {
            insert.run(taxonomy.version, topic.id, page.bookId, page.pdfPage, page.rank);
            links++;
          }
        }
        terms.push({grade, term, topics: semesterTopics.length, topicsWithPages, links});
      }
    }
    db.exec('COMMIT');
    return terms;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function preparedMaterialPages(db, topicId, edition) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='primary_material_pages'").get()) return [];
  const topic = taxonomy.graph.byId[topicId];
  if (!topic) return [];
  const pages = db.prepare(
    'SELECT b.*,p.pdfPage,p.text,p.textSource FROM primary_material_pages m ' +
    'JOIN books b USING(bookId) JOIN pages p USING(bookId,pdfPage) WHERE m.taxonomyVersion=? AND m.topicId=? ' +
    "AND b.subject='数学' AND b.grade=? AND b.term=? AND b.kind IN ('textbook','workbook','assessment') " +
    "ORDER BY CASE b.kind WHEN 'textbook' THEN 0 WHEN 'workbook' THEN 1 ELSE 2 END,m.rank DESC,b.bookId,p.pdfPage"
  ).all(taxonomy.version, topicId, topic.grade, topic.semester);
  return pages.filter(page => editionMatches(page, edition));
}

module.exports = { editionMatches, preparePrimaryMaterials, preparedMaterialPages };
