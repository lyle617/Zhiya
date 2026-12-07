// Visually checked on the specified PDF bytes. Boxes are [left, top, width, height]
// as fractions of the physical page after its intrinsic rotation.
const workbook = 'e212e3ba412ff2066b09ad4dc84cd7b0a3d16edbf4223b4b64558b18ac1b2478';
const answers = 'd301a7cab931f8ea8a09e1da78e2afe8cc9be6cde9911e17bbd9a64cda912044';
const textbook = 'd0ee4e1d113286cd67c44b3583de1f228ca5ac76db5118e05932c66dbe6cfdd1';
const edition = '2026秋 53天天练 人教版';
const topicIds = ['cnm_p037'];

function practice(pdfPage,printedPage,itemNo,box,stem,answerBox) {
  return {bookId:workbook,edition,pdfPage,printedPage,itemNo,box,stem,topicIds,
    answerRef:{bookId:answers,edition,pdfPage:2,printedPage:'117',itemNo,box:answerBox}};
}
function lesson(pdfPage,printedPage,itemNo,box,stem) {
  return {bookId:textbook,edition:'人教版',pdfPage,printedPage,itemNo,box,stem,topicIds};
}
module.exports = {
  version:1,
  items:[
    practice(6,'1','1',[.078,.226,.81,.157],
      '思思在睡前整理自己的书包，为第二天上学做准备。先帮她圈出需要装进书包里的文具，再数一数，一共有（　）种文具。',[.061,.218,.431,.101]),
    practice(6,'1','2',[.078,.39,.811,.226],
      '文明礼仪我最行。（连一连） 向老师问好 举手发言 乱扔垃圾 认真倾听 不浪费粮食 随地吐痰 文明的行为 不文明的行为',[.061,.321,.431,.088]),
    practice(6,'1','3',[.078,.626,.802,.318],
      '把下面的海洋动物分类，再涂一涂、填一填。',[.061,.411,.431,.166]),
    practice(7,'2','4',[.137,.066,.788,.578],
      '中秋节快到了，奶奶做了一些美味的月饼，她打算把月饼装盒。按要求分一分，并将结果表示出来。按颜色装盒 按形状装盒 奶奶想把月饼装在3个盒子里，她可以按（　）装盒。粉色月饼和黄色月饼相差（　）个。（　）形状的月饼最多，（　）形状的月饼最少。（填序号）',[.061,.58,.431,.282]),
    lesson(5,'1','1',[.096,.176,.804,.727],
      '把下面的气球分类。按形状分类，每种气球各有几个？将结果表示出来。哪种气球最多？哪种最少？按颜色分，你是怎样表示分的结果的？'),
    lesson(6,'2','1',[.09,.301,.813,.24],
      '按形状分一分，再涂一涂、填一填。'),
    lesson(6,'2','2',[.09,.552,.813,.35],
      '把下面的蔬菜分类。（1）按蔬菜的种类分一分，将结果表示出来。（2）哪种蔬菜最多？哪种最少？')
  ]
};
