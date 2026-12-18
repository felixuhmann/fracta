import assert from 'node:assert/strict'

const replies = {
  grader: {
    decision: 'ready',
    workstreams: ['Draft the document'],
    estimatedSeconds: 30,
    estimatedBytes: 80,
    evidence: 'One short document.'
  },
  worker: { report: 'Written.', files: { 'answer.md': '# Vienna\n\nThe Danube flows through Vienna.' } },
  reviewer: { approved: true, evidence: 'The document answers the prompt.' }
}

const localFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin.startsWith('http://127.0.0.1:')) return localFetch(input, init)
  assert.equal(url.origin, 'https://api.x.ai')
  const request = new Request(input, init)
  assert.equal(request.headers.get('authorization'), 'Bearer xai-host-test-key')
  if (url.pathname === '/v1/language-models') {
    assert.equal(request.method, 'GET')
    return Response.json({
      models: [{ id: 'grok-test', input_modalities: ['text'], output_modalities: ['text'] }]
    })
  }
  assert.equal(url.pathname, '/v1/chat/completions')
  assert.equal(request.method, 'POST')
  const { messages, model } = await request.json()
  assert.equal(model, 'grok-test')
  const { role } = JSON.parse(messages[1].content)
  assert.ok(Object.hasOwn(replies, role))
  return Response.json({
    id: 'private-completion-' + role,
    choices: [{ message: { content: JSON.stringify(replies[role as keyof typeof replies]) } }],
    usage: { total_tokens: 42 }
  })
}
