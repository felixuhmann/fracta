import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markdownWithDrawings } from '../web/lib/markdown.ts'

test('Markdown previews render fenced SVG drawings and escape everything else', () => {
  const html = markdownWithDrawings('# Plan <b>\n```svg\n<svg viewBox="0 0 1 1"></svg>\n```\nCall A & B')
  assert.equal(
    html,
    '<pre># Plan &lt;b&gt;\n</pre><svg viewBox="0 0 1 1"></svg>\n<pre>\nCall A &amp; B</pre>'
  )
  assert.equal(markdownWithDrawings('no drawing'), '<pre>no drawing</pre>')
})
