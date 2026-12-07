function makePdf(secondLine) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[6,7].map(content => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 360] /Resources << /Font << /F1 5 0 R >> >> /Contents ' + content + ' 0 R >>'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...['First lesson',secondLine].map(text => {
      const stream = 'BT /F1 16 Tf 20 300 Td (' + text + ') Tj ET';
      return '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream';
    })
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object,i) => {
    const start = pdf.length;
    pdf += (i+1) + ' 0 obj\n' + object + '\nendobj\n';
    return start;
  });
  const xref = pdf.length;
  pdf += 'xref\n0 8\n0000000000 65535 f \n' + offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
  return Buffer.from(pdf+'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF');
}
module.exports={makePdf};
