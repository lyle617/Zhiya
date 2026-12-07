const assert = require('node:assert/strict');
const { questions, getTopic } = require('../core/taxonomy.cjs');
const { questionHtml } = require('../public/shared/knowledge-render.js');
const { PdfService } = require('../lib/pdf.cjs');

async function auditFigures() {
  const primary = questions.filter(question => getTopic(question.topicId).grade <= 6);
  const illustrated = primary.filter(question => question.figure || question.choices?.some(choice => choice.figure));
  const pdf = new PdfService();
  let rendered = 0;
  try {
    for (const question of illustrated) {
      const figures = [question.figure, ...(question.choices || []).map(choice => choice.figure)].filter(Boolean);
      const pictures = [];
      for (const figure of figures) {
        const picture = await pdf.rasterizeFigure(figure);
        assert.equal(picture.mime, 'image/png', question.id);
        pictures.push(picture.base64);
      }
      const result = await pdf.page(questionHtml(question), (page) => page.evaluate(async images => {
        const nonblank = await Promise.all(images.map(async source => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + source;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
          return pixels.some((value, index) => index % 4 === 0 && value < 230 && pixels[index + 3] > 0);
        }));
        return {
          nonblank: nonblank.every(Boolean),
          svgCount: document.querySelectorAll('.knowledge-figure svg').length,
          optionText: Array.from(document.querySelectorAll('.knowledge-options > div'), node => node.textContent.trim())
        };
      }, pictures));
      assert.ok(result.nonblank, `${question.id} rendered a blank image`);
      assert.equal(result.svgCount, figures.length, question.id);
      if (question.hideChoiceText) {
        assert.deepEqual(result.optionText, question.choices.map((_, index) => String.fromCharCode(97 + index) + '.'), question.id);
        const optionImages = pictures.slice(question.figure ? 1 : 0);
        assert.equal(new Set(optionImages).size, optionImages.length, `${question.id} has indistinguishable choices`);
      }
      rendered += pictures.length;
    }
  } finally {
    await pdf.close();
  }
  console.log(`Primary math figures: ${rendered} nonblank PNGs across ${illustrated.length} questions`);
}

auditFigures().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
