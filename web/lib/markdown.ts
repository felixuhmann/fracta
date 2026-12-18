const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }

// shortcut: only fenced svg blocks render; other Markdown stays plain text. Add a Markdown renderer if previews need more.
export function markdownWithDrawings(text: string) {
  return text
    .split(/```svg[^\n]*\n([\s\S]*?)```/)
    .map((part, i) => (i % 2 ? part : '<pre>' + part.replace(/[&<>]/g, (c) => entities[c]) + '</pre>'))
    .join('')
}
