const test = require('node:test');
const assert = require('node:assert/strict');
const { completeWithPi } = require('../core/pi-runtime.cjs');
const { createAiReview } = require('../core/ai-review-service.cjs');
const { chatStream } = require('./pi-sse.cjs');

// A response that starts streaming and then drops, the way Node reports a reset socket.
function droppedStream() {
  const first = { id: 'drop', object: 'chat.completion.chunk', created: 1, model: 'test',
    choices: [{ index: 0, delta: { role: 'assistant', content: '{"ques' }, finish_reason: null }] };
  let sent = false;
  const body = new ReadableStream({
    pull(controller) {
      if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(first) + '\n\n')); return; }
      controller.error(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
    }
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const base = { baseUrl: 'http://127.0.0.1:9/v1', model: 'test-model', apiKey: 'test-key-123456', allowInsecureHttp: true };

test('连接中途断开统一为可重试的 502', async () => {
  await assert.rejects(
    completeWithPi({ ...base, content: 'hi', fetchImpl: async () => droppedStream() }),
    error => error.status === 502 && error.interrupted === true && /连接中断/.test(error.message)
  );
});

test('正常结束与 HTTP 错误不被当成连接中断', async () => {
  const ok = await completeWithPi({ ...base, content: 'hi', fetchImpl: async () => chatStream('OK') });
  assert.equal(ok.text, 'OK');
  await assert.rejects(
    completeWithPi({ ...base, content: 'hi', fetchImpl: async () => new Response('{"error":{"message":"bad"}}', { status: 400, headers: { 'content-type': 'application/json' } }) }),
    error => !error.interrupted
  );
});

test('批阅首读连接中断时重试一次', async () => {
  const review = JSON.stringify({ questions: [{ questionNo: '1-一-1', questionText: '2+1=', result: '正确', errorType: '其他', knowledgePoints: ['加法'], studentAnswer: '3', correctAnswer: '3', solutionSummary: '2+1=3' }] });
  let calls = 0;
  const progress = [];
  const result = await createAiReview({
    ...base, subject: '语文',
    images: [{ mime: 'image/png', bytes: Buffer.from([1, 2, 3]) }],
    fetchImpl: async () => (++calls === 1 ? droppedStream() : chatStream(review)),
    onProgress: event => progress.push(event)
  });
  assert.equal(calls, 2);
  assert.equal(result.review.length, 1);
  assert.equal(result.review[0].result, '正确');
  assert.ok(progress.some(event => event.retry === 1));
});

test('批阅首读第二次仍中断时如实报错', async () => {
  let calls = 0;
  await assert.rejects(
    createAiReview({ ...base, subject: '语文', images: [{ mime: 'image/png', bytes: Buffer.from([1]) }],
      fetchImpl: async () => { calls++; return droppedStream(); } }),
    error => error.interrupted === true
  );
  assert.equal(calls, 2);
});
