import { bytesLimit, type Contract, type Files } from './contracts.ts'

export function verify(task: Contract, files: Files) {
  const [output] = task.outputs
  if (
    task.outputs.length !== 1 ||
    !output.artifact.endsWith('.md') ||
    output.schema !== 'markdown-v1' ||
    output.timeUnit !== 'none'
  )
    throw Error('Expected one Markdown document')
  const text = files[output.artifact]
  if (!text?.trim()) throw Error('Missing or empty ' + output.artifact)
  if (Buffer.byteLength(text) > bytesLimit) throw Error('Oversized ' + output.artifact)
  if (text.includes('\0')) throw Error('Expected a Markdown document')
}
