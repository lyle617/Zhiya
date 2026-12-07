function chatStream(text, { reasoning = '', status = 200, finishReason = 'stop' } = {}) {
  const delta = { role: 'assistant', ...(text ? { content: text } : {}), ...(reasoning ? { reasoning_content: reasoning } : {}) };
  const chunks = [
    { id: 'test-chat', object: 'chat.completion.chunk', created: 1, model: 'test', choices: [{ index: 0, delta, finish_reason: null }] },
    { id: 'test-chat', object: 'chat.completion.chunk', created: 1, model: 'test', choices: [{ index: 0, delta: {}, finish_reason: finishReason }] }
  ];
  return new Response(chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\n\n').join('') + 'data: [DONE]\n\n', { status, headers: { 'content-type': 'text/event-stream' } });
}
module.exports = { chatStream };
