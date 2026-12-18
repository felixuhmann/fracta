import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Document from '../web/lib/markdown.tsx'

test('Markdown renders citations without loading remote images, raw HTML or active links', () => {
  const text =
    '# Plan\n\n<b>Untrusted</b>\n[Source](https://example.org) ![Image](https://example.org/pixel) [bad](javascript:alert)'
  const html = renderToStaticMarkup(createElement(Document, { text }))
  assert.match(html, /<h1>Plan<\/h1>/)
  assert.match(html, /href="https:\/\/example.org"/)
  assert.doesNotMatch(html, /<b>|<img|javascript:/)
})
