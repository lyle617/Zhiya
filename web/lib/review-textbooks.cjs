const {createHash, createHmac, randomBytes} = require('node:crypto');
const library = require('./textbook-library.cjs');

const sourceKinds = new Set(['textbook', 'workbook', 'assessment']);
const samePage = (a,b) => a && b && a.bookId === b.bookId && a.pdfPage === b.pdfPage;
const {normalizedStem:receiptText}=require('../public/shared/knowledge-render.js');
const {confirmedTopicRefs}=require('../core/topic-refs.cjs');
const taxonomy=require('../core/taxonomy.cjs');
const itemLocation = item => item ? {itemNo:item.itemNo,box:item.box} : {};

function citation(page, relation, via) {
  const {bookId, pdfPage, title, subject, kind, edition, printedPage, unit} = page;
  return {bookId, pdfPage, title, subject, kind, relation, ...(via ? {via} : {}),
    ...(edition ? {edition} : {}), ...(printedPage ? {printedPage} : {}), ...(unit ? {unit} : {})};
}

function stemQueries(text) {
  const parts = String(text || '').normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N} '’-]*/gu) || [];
  return [...new Set(parts.map(part => part.trim()).filter(part => {
    const letters = part.match(/\p{L}/gu) || [];
    return letters.length >= 6 && new Set(letters).size >= 4;
  }).sort((a,b) => b.length - a.length))].slice(0,2);
}

// Keep signs, delimiters and superscripts for exact matching. For a conflicting
// transcription, test whether the same context surrounds different numbers/signs.
const literal = value => String(value || '').normalize('NFC')
  .replace(/[！-～]/gu,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).replace(/\s+/gu,'');
function mathConflict(stem,text) {
  if (!/[+\-−×÷*/=<>≤≥≠]/u.test(stem) || text.includes(stem)) return false;
  const skeleton = value => value.replace(/\d+(?:\.\d+)?/gu,'#').replace(/[+\-−×÷*/=<>≤≥≠]/gu,'@');
  return skeleton(text).includes(skeleton(stem));
}

function createReviewTextbooks(root, catalog = library, linkedHashes = async () => [], receiptKey = randomBytes(32), pdfQueue, currentCurriculum) {
  async function context(subject, hashes, linkedPostId, curriculum) {
    const originals = linkedPostId ? await linkedHashes(linkedPostId,subject) : [];
    const cache = new Map();
    function search(filters) {
      const key = JSON.stringify(filters);
      if (!cache.has(key)) cache.set(key,catalog.searchPages(root,{subject,...filters}));
      return cache.get(key);
    }
    function knownPage(hash) {
      const page = catalog.getPageByImageHash(root,hash);
      return page?.subject === subject && sourceKinds.has(page.kind) ? page : null;
    }
    let submitted, linked;
    function candidate(question) {
      const location = String(question.questionNo).match(/^(\d+)[-–—]/);
      const index = location ? Number(location[1])-1 : hashes.length === 1 ? 0 : -1;
      if (!subject || index < 0 || index >= hashes.length || !question.questionText) return null;
      submitted ??= hashes.map(knownPage);
      if (submitted[index]) return {page:submitted[index],via:'image',index};
      // Text only retrieves candidates. The visual comparison checks conditions, signs, options and figures.
      const stem = literal(question.questionText);
      if (linkedPostId) {
        linked ??= originals.map(knownPage);
        const matches = linked.filter(page => page && literal(page.text).includes(stem));
        const page = matches.length === 1 ? matches[0] : matches.length ? null :
          linked.length === 1 ? linked[0] : linked.length === submitted.length ? linked[index] : null;
        return page && !mathConflict(stem,literal(page.text)) ? {page,via:'linked',index} : null;
      }
      if (stem.length < 6) return null;
      const matches = search({q:question.questionText,limit:32});
      const available = matches.filter(p => sourceKinds.has(p.kind) && literal(p.text).includes(stem));
      return matches.length < 32 && available.length === 1 ? {page:available[0],via:'catalog',index} : null;
    }
    function related(question) {
      if (!subject) return [];
      const refs = confirmedTopicRefs(question.topicRefs);
      for (const ref of refs) {
        const prepared = catalog.preparedMaterialPages?.(root, ref.topicId, curriculum?.edition) || [];
        const shortlist = ['textbook','workbook'].flatMap(kind=>prepared.find(page=>page.kind===kind)||[]);
        if (shortlist.length) return shortlist.map(page=>citation(page,'related'));
      }
      const topic = taxonomy.graph.byId[refs[0]?.topicId];
      const scope = subject==='数学' && curriculum ? {grade:topic?.grade??curriculum.grade,term:topic?.semester??curriculum.term,
        edition:curriculum.edition} : {};
      const queries = [
        ...stemQueries(question.questionText).map(q => ({q})),
        ...refs.map(r=>({topic:r.topicId})),
        ...(question.knowledgePoints || []).filter(p=>p.length>=2 && p!==subject).slice(0,3).map(q=>({q}))
      ];
      for (const query of queries) {
        const pages = ['textbook','workbook'].flatMap(kind => search({...scope,kind,...query,limit:1}).slice(0,1));
        if (pages.length) return pages.map(page=>citation(page,'related'));
      }
      return [];
    }
    function receipt(question, page, via, answer, status, item, version=3) {
      const legacy=version===1;
      const fields = [subject,hashes,linkedPostId||null,originals,
        question.questionNo,legacy?question.questionText:receiptText(question.questionText),via,page.bookId,page.pdfPage,page.edition,
        answer?.bookId,answer?.pdfPage,answer?.edition,status,
        ...(status === 'used' ? [question.result,legacy?question.studentAnswer:receiptText(question.studentAnswer),
          legacy?question.correctAnswer:receiptText(question.correctAnswer)] : [])];
      if (item) {
        fields.push(item.itemNo,item.box,item.edition,item.stem);
        if (version===2 || status==='used') {
          fields.push(item.answerRef?.bookId,item.answerRef?.pdfPage,item.answerRef?.itemNo,item.answerRef?.box);
        }
      }
      const signature = createHmac('sha256',receiptKey).update(JSON.stringify(fields)).digest('hex');
      return legacy ? signature : 'v'+version+'.'+signature;
    }
    return {candidate,related,receipt};
  }
  function paired(page,item) {
    const ref = item ? item.answerRef : page.answerRef;
    if (!ref || !page.edition) return null;
    let answer;
    try { answer = catalog.getPage(root,ref.bookId,ref.pdfPage); }
    catch (error) {
      if (error.code === 'ENOENT' || error.status === 429 || [5,6].includes(error.errcode)) return null;
      throw error;
    }
    return answer?.kind === 'answer' && answer.subject === page.subject && answer.edition === page.edition &&
      answer.grade === page.grade && answer.term === page.term ? answer : null;
  }
  function references(question, match, answer, used, ctx) {
    const {page,via,item} = match;
    const refs = [{...citation(page,'source',via),...itemLocation(item),receipt:ctx.receipt(question,page,via,null,'source',item),
      ...((item?item.answerRef:page.answerRef) && !answer ? {grading:'unused'} : {})}];
    if (answer) refs.push({...citation(answer,'answer',via),grading:used?'used':'unused',
      ...itemLocation(item?.answerRef),...(used ? {receipt:ctx.receipt(question,page,via,answer,'used',item)} : {})});
    return refs.concat(ctx.related(question).filter(ref=>!samePage(page,ref)));
  }

  async function review(questions, subject, images, linkedPostId, {align,grade,selectItems,topicIds,onTrace,signal,onProgress,timeoutMs=120000,allowance={},curriculum}) {
    const deadline = allowance.deadline ??= AbortSignal.timeout(Math.min(120000,timeoutMs));
    const budget = signal ? AbortSignal.any([signal,deadline]) : deadline;
    const progress = completed => onProgress?.({phase:'textbooks',completed,requested:questions.length});
    progress(0);
    const hashes = images.map(image=>createHash('sha256').update(image.bytes).digest('hex'));
    const ctx = await context(subject,hashes,linkedPostId,curriculum);
    const rendered = new Map(), groups = new Map(), itemGroups = new Map(), results = [];
    function imageFor(page) {
      const key = page.bookId+':'+page.pdfPage;
      if (!rendered.has(key)) rendered.set(key,Promise.resolve().then(()=>catalog.renderPage(root,page.bookId,page.pdfPage,pdfQueue)).catch(()=>null));
      return rendered.get(key);
    }
    allowance.calls ??= 0;
    // Abort waits for optional local rendering as well as gateway requests; completed batches remain usable.
    async function withinBudget(task) {
      signal?.throwIfAborted();
      if (budget.aborted) return null;
      let stop;
      const expired = new Promise(resolve=>{stop=()=>resolve(null);budget.addEventListener('abort',stop,{once:true});});
      try { return await Promise.race([expired,task()]); }
      finally { budget.removeEventListener('abort',stop);signal?.throwIfAborted(); }
    }
    function groupPage(groups,row,match) {
      const answer=match.item?.answerRef;
      const key=JSON.stringify([match.index,match.page.bookId,match.page.pdfPage,match.via,answer?.bookId,answer?.pdfPage]);
      if (!groups.has(key)) groups.set(key,{match,rows:[]});
      groups.get(key).rows.push({...row,match});
    }
    let completed=0;
    for (const [index,question] of questions.entries()) {
      signal?.throwIfAborted();
      const match = !budget.aborted && ctx.candidate(question);
      results.push({...question,textbookRefs:ctx.related(question)});
      const location=String(question.questionNo).match(/^(\d+)[-–—]/);
      const photoIndex=location?Number(location[1])-1:images.length===1?0:-1;
      const pinned=match?.via==='catalog'?null:match?.page;
      const canSearch=!budget.aborted && selectItems && subject==='数学' && photoIndex>=0 && photoIndex<images.length &&
        (!linkedPostId || pinned);
      const items=canSearch && catalog.searchQuestions?.(root,{subject,grade:pinned?.grade??curriculum?.grade,
        term:pinned?.term??curriculum?.term,edition:pinned?undefined:curriculum?.edition,bookId:pinned?.bookId,pdfPage:pinned?.pdfPage,
        q:question.questionText,topicIds:topicIds?.get(question.questionNo)||[],limit:3});
      onTrace?.({stage:'candidate',questionNo:question.questionNo,outcome:items?.length||match?'matched':'missing',
        via:items?.length?'item':match?.via,count:items?.length||(match?1:0),
        pages:items?.length?items.map(({bookId,pdfPage,itemNo})=>({bookId,pdfPage,itemNo})):
          match?[{bookId:match.page.bookId,pdfPage:match.page.pdfPage}]:[]});
      if (items?.length) {
        const key=JSON.stringify([photoIndex,items.map(i=>[i.bookId,i.pdfPage,i.itemNo])]);
        if (!itemGroups.has(key)) itemGroups.set(key,{photoIndex,items,rows:[]});
        const fallback=match && (pinned || !items.some(item=>samePage(item,match.page))) ? match : null;
        itemGroups.get(key).rows.push({index,question,fallback});
      } else if (match) groupPage(groups,{index,question},match);
      else completed++;
    }
    if (completed) progress(completed);
    async function reviewGroup({match,rows}) {
      const photo = images[match.index];
      const source = allowance.calls < 16 && await withinBudget(()=>match.via==='image' ? photo.bytes : imageFor(match.page));
      const answer = paired(match.page,match.item);
      for (let start=0; start<rows.length; start+=8) {
        const batch = rows.slice(start,start+8);
        signal?.throwIfAborted();
        let aligned = null;
        if (match.item) {
          aligned=new Set(batch.map(row=>row.question.questionNo));
        } else if (source && allowance.calls<16 && !budget.aborted) {
          allowance.calls++;
          aligned = await withinBudget(()=>align(batch.map(r=>r.question),photo,source,match,budget));
        }
        if (!match.item) for (const {question} of batch) {
          onTrace?.({stage:'visual',questionNo:question.questionNo,outcome:aligned?.has(question.questionNo)?'matched':'unconfirmed'});
        }
        if (aligned?.size) {
          const eligible = batch.filter(({question:q})=>aligned.has(q.questionNo) && q.result!=='待核对');
          let checked = null;
          if (eligible.length && source && answer && allowance.calls<16 && !budget.aborted) {
            const key = await withinBudget(()=>imageFor(answer));
            if (key && !budget.aborted) {
              allowance.calls++;
              checked = await withinBudget(()=>grade(eligible.map(r=>r.question),photo,source,key,budget,eligible.map(r=>r.match.item)));
            }
          }
          for (const {index,question,match} of batch) {
            if (!aligned.has(question.questionNo)) continue;
            const revised = checked?.get(question.questionNo);
            const result = revised || question;
            results[index] = {...result,textbookRefs:references(result,match,answer,Boolean(revised),ctx)};
          }
        }
        completed += batch.length;
        progress(completed);
      }
    }
    for (const {photoIndex,items,rows} of itemGroups.values()) {
      // Compare all plausible editions together. An unavailable candidate could hide an ambiguous match.
      const pictures=new Map();
      if (allowance.calls<16 && !budget.aborted) for (const item of items) {
        const key=item.bookId+':'+item.pdfPage;
        if (!pictures.has(key)) pictures.set(key,await withinBudget(()=>imageFor(item)));
      }
      for (let start=0;start<rows.length;start+=8) {
        const batch=rows.slice(start,start+8);
        let selection;
        if (allowance.calls<16 && !budget.aborted && pictures.size && [...pictures.values()].every(Boolean)) {
          allowance.calls++;
          selection=await withinBudget(()=>selectItems(batch.map(r=>r.question),images[photoIndex],items,pictures,budget));
        }
        const batchGroups=new Map();
        let skipped=0;
        for (const row of batch) {
          const item=selection?.get(row.question.questionNo);
          const page=item && catalog.getPage(root,item.bookId,item.pdfPage);
          onTrace?.({stage:'visual',questionNo:row.question.questionNo,outcome:page?'matched':'unconfirmed',
            ...(page?{bookId:item.bookId,pdfPage:item.pdfPage,itemNo:item.itemNo}:{})});
          if (page) groupPage(batchGroups,row,{page,item,via:'item',index:photoIndex});
          else if (row.fallback) groupPage(batchGroups,row,row.fallback);
          else skipped++;
        }
        for (const group of batchGroups.values()) await reviewGroup(group);
        if (skipped) {
          completed+=skipped;
          progress(completed);
        }
      }
    }
    for (const group of groups.values()) await reviewGroup(group);
    signal?.throwIfAborted();
    return results;
  }

  async function forSave(questions, subject, hashes, linkedPostId, claims = [], previousQuestions = [], curriculum) {
    const ctx = await context(subject,hashes,linkedPostId,curriculum ?? await currentCurriculum?.());
    return questions.map((question,index)=>{
      const refs = Array.isArray(claims[index]) ? claims[index] : [];
      const source = refs.find(ref=>ref?.relation==='source');
      const page = typeof source?.receipt==='string' && typeof source.bookId==='string' && Number.isSafeInteger(source.pdfPage)
        ? catalog.getPage(root,source.bookId,source.pdfPage) : null;
      const item = source?.via==='item' && page ? catalog.getQuestion?.(root,page.bookId,page.pdfPage,source.itemNo) : null;
      function valid(ref,answer,status) {
        if (!ref?.receipt) return false;
        if (ref.receipt===ctx.receipt(question,page,source.via,answer,status,item)) return true;
        if (/^v2\.[a-f0-9]{64}$/.test(ref.receipt)) {
          if (ref.receipt===ctx.receipt(question,page,source.via,answer,status,item,2)) return true;
          const archivedKey=refs.find(prior=>prior?.relation==='answer');
          return status==='source' && item && archivedKey &&
            ref.receipt===ctx.receipt(question,page,source.via,null,'source',{...item,answerRef:archivedKey},2);
        }
        if (item || !/^[a-f0-9]{64}$/.test(ref.receipt)) return false;
        // Legacy receipts signed the original spacing. Reuse that exact signed text only
        // when its token boundaries still agree with the current transcription.
        return [question,previousQuestions[index]].some(prior=>prior &&
          receiptText(prior.questionText)===receiptText(question.questionText) &&
          (status!=='used' || (prior.result===question.result && receiptText(prior.correctAnswer)===receiptText(question.correctAnswer) &&
            receiptText(prior.studentAnswer)===receiptText(question.studentAnswer))) &&
          ref.receipt===ctx.receipt({...prior,questionNo:question.questionNo},page,source.via,answer,status,null,1));
      }
      if (!samePage(source,page) || page.subject!==subject || !sourceKinds.has(page.kind) ||
          (source.via==='item' && (!item || item.edition!==page.edition || item.itemNo!==source.itemNo ||
            JSON.stringify(source.box)!==JSON.stringify(item.box))) || !valid(source,null,'source')) {
        return {...question,textbookRefs:ctx.related(question)};
      }
      const answer = paired(page,item);
      const claim = refs.find(ref=>ref?.relation==='answer' && ref.grading==='used');
      const used = samePage(claim,answer) && (!item || (claim.itemNo===item.answerRef?.itemNo &&
        JSON.stringify(claim.box)===JSON.stringify(item.answerRef?.box))) && valid(claim,answer,'used');
      return {...question,textbookRefs:references(question,{page,via:source.via,item},answer,used,ctx)};
    });
  }
  return {review,forSave};
}

module.exports = {createReviewTextbooks};
