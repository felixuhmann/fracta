import React from 'react'
import Markdown from 'react-markdown'
import DOMPurify from 'dompurify'

function Drawing({ source }: { source: string }) {
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: ['style', 'foreignObject', 'image', 'use', 'a', 'animate', 'set'],
    FORBID_ATTR: ['style', 'href', 'xlink:href']
  })
  const svg = new DOMParser().parseFromString(clean, 'image/svg+xml').documentElement
  if (svg.localName !== 'svg') return <code>{source}</code>
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  return (
    <img
      alt={svg.querySelector('title')?.textContent || 'SVG drawing'}
      src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.outerHTML)}
    />
  )
}

export default function Document({ text }: { text: string }) {
  return (
    <article className="document">
      <Markdown
        skipHtml
        components={{
          code: ({ children, className }) =>
            className === 'language-svg' && typeof children === 'string' ? (
              <Drawing source={children} />
            ) : (
              <code>{children}</code>
            ),
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ children, href }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a href={href} rel="noreferrer noopener" target="_blank">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            )
        }}
      >
        {text}
      </Markdown>
    </article>
  )
}
