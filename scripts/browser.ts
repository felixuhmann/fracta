import { chromium } from 'playwright'
import { host } from '../src/server.ts'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { testDatabase } from './test-database.ts'
import type { Job } from '../src/contracts.ts'

const db = await testDatabase()
process.env.DATABASE_URL = db.url
process.env.XAI_API_KEY = ''
const state = await mkdtemp(join(tmpdir(), 'fracta-browser-'))
const originalFetch = globalThis.fetch
const key = 'xai-test-only-never-sent'
const roles: string[] = []
const prompt = 'Prepare a short design proposal'
const answer =
  '# Proposal\n\nA quiet reading room.\n\n```svg\n<svg viewBox="0 0 10 10"><title>Room plan</title><path d="M0,0L10,10"/><script>alert(1)</script></svg>\n```'
const thinking = Promise.withResolvers<void>()
const advance = Promise.withResolvers<void>()
const release = Promise.withResolvers<void>()
const part = { artifact: 'part-notes.md', schema: 'markdown-v1', timeUnit: 'none' }
const children = [
  { id: 'research', goal: 'Collect requirements', inputs: [], outputs: [part], checks: ['document'] },
  {
    id: 'draft',
    goal: 'Write the proposal',
    inputs: [{ ...part, from: 'research' }],
    outputs: [{ ...part, artifact: 'answer.md' }],
    checks: ['document']
  }
]
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.hostname === '127.0.0.1') return originalFetch(input, init)
  assert.equal(url.origin, 'https://api.x.ai')
  const request = new Request(input, init)
  assert.equal(request.headers.get('authorization'), 'Bearer ' + key)
  if (url.pathname.endsWith('/language-models'))
    return Response.json({
      models: ['grok-a', 'grok-b'].map((id) => ({
        id,
        input_modalities: ['text'],
        output_modalities: ['text']
      }))
    })
  const body = await request.json()
  assert.ok(!JSON.stringify(body).includes(key))
  const { role, job }: { role: string; job: Job } = JSON.parse(body.messages[1].content)
  roles.push(role)
  const root = job.task.id === 'root'
  let value
  if (role === 'grader') {
    value =
      root && job.task.goal === prompt
        ? {
            decision: 'ready',
            evidence: 'One short proposal.',
            workstreams: ['Collect requirements', 'Design the solution'],
            estimatedSeconds: 100,
            estimatedBytes: 500
          }
        : root && !job.clarifications
          ? { decision: 'blocked', question: 'Who is the audience?', evidence: 'Need audience.' }
          : {
              decision: 'ready',
              workstreams: ['Draft the document'],
              estimatedSeconds: 30,
              evidence: 'One short document',
              estimatedBytes: 500
            }
  } else if (role === 'planner') value = { children, coverage: 'Research informs the final proposal.' }
  else if (role === 'worker') {
    const research = job.task.id === 'research'
    value = {
      report: research ? 'Requirements collected.' : 'Draft ready.',
      files: { [job.task.outputs[0].artifact]: research ? 'Quiet room' : answer }
    }
  } else value = { approved: true, evidence: 'Reviewed and approved.' }
  if (role === 'grader' && root && job.task.goal === prompt) {
    assert.equal(body.stream, true)
    const content = JSON.stringify(value)
    return new Response(
      new ReadableStream({
        async start(controller) {
          const send = (chunk: unknown) =>
            controller.enqueue(Buffer.from('data: ' + JSON.stringify(chunk) + '\n\n'))
          send({ choices: [{ delta: { reasoning_content: 'Private reasoning' } }] })
          await thinking.promise
          send({ choices: [{ delta: { content: content.slice(0, 20) } }] })
          await advance.promise
          send({ choices: [{ delta: { content: content.slice(20, 45) } }] })
          await release.promise
          send({ choices: [{ delta: { content: content.slice(45) }, finish_reason: 'stop' }] })
          send({ choices: [], usage: { total_tokens: 55, cost_in_usd_ticks: 100_000_000 } })
          controller.enqueue(Buffer.from('data: [DONE]\n\n'))
          controller.close()
        }
      }),
      { headers: { 'content-type': 'text/event-stream' } }
    )
  }
  return Response.json({
    choices: [{ message: { content: JSON.stringify(value) } }],
    usage: { total_tokens: 55, cost_in_usd_ticks: 100_000_000 }
  })
}
const app = await host(false, 0, state)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(10000)
  const errors: string[] = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text())
      console.error(msg.text())
    }
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  async function centered() {
    const dialog = page.getByRole('dialog')
    const rect = (await dialog.boundingBox())!
    const viewport = page.viewportSize()!
    assert.ok(Math.abs(rect.x + rect.width / 2 - viewport.width / 2) < 2)
    assert.ok(Math.abs(rect.y + rect.height / 2 - viewport.height / 2) < 2)
  }
  const capture = async (name: string) => {
    if (process.env.SCREENSHOTS) await page.screenshot({ path: '.audit/' + name + '.png', fullPage: true })
  }
  const status = (name: string) => page.locator('#status').getByText(name).waitFor()
  const settled = () =>
    page.waitForFunction(() => {
      const nodes = document.querySelectorAll('.task')
      return nodes.length && [...nodes].every((node) => getComputedStyle(node).opacity === '1')
    })
  const credentials = async () => {
    await page.fill('#auth-email', 'tester@example.org')
    await page.fill('#auth-password', 'test-password-only')
    await page.click('.auth-page button[type=submit]')
    await page.locator('#goal').waitFor()
  }
  await page.goto(app.origin)
  await button('Create account').waitFor()
  await capture('signin')
  const initialFocus = await button('Create account').evaluate((toggle) => {
    if (toggle instanceof HTMLButtonElement) toggle.click()
    const focused = document.activeElement?.id
    document.getElementById('auth-password')!.focus()
    return focused
  })
  assert.equal(initialFocus, 'auth-email')
  await page.getByRole('heading', { name: 'Create account' }).waitFor()
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'auth-password')
  await credentials()
  await capture('workspace')
  const importFile = page.locator('input[type=file]')
  await importFile.setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}')
  })
  await page
    .getByRole('alert')
    .getByText(/Invalid or incomplete trace/)
    .waitFor()
  await button('Load house demo').click()
  await status('completed')
  await settled()
  assert.equal(await page.locator('.task').count(), 121)
  await capture('house')
  const demoDownload = page.waitForEvent('download')
  await button('Export trace').click()
  const demoPath = await (await demoDownload).path()
  await page.click('#new')
  await importFile.setInputFiles(demoPath)
  await page.getByText('Imported trace', { exact: true }).waitFor()
  await settled()
  assert.equal(await page.locator('.task').count(), 121)
  await button('Search tasks').click()
  await page.fill('[aria-label="Search tasks and files"]', 'air-test')
  await page.press('[aria-label="Search tasks and files"]', 'Enter')
  await page
    .getByRole('log')
    .getByText(/folded gasket/)
    .waitFor()
  await button('Close').click()
  await button('Replay run').click()
  await button('Next step').click()
  assert.equal(await page.locator('.task').count(), 1)
  await button('Exit replay').click()
  await button('Database').click()
  await page.locator('tbody tr').first().click()
  await page.getByRole('log').waitFor()
  await button('Close').click()
  await button('Timeline').click()
  await page.locator('.timeline li').first().waitFor()
  assert.deepEqual(roles, [])
  await page.click('#new')
  assert.ok(await page.isDisabled('#start'))
  await button('Menu').click()
  await page.locator('[data-slot=sidebar][data-state=collapsed]').waitFor({ state: 'attached' })
  await button('Connect Grok').first().focus()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'goal', 'Skip the hidden sidebar')
  await page.keyboard.press('Control+b')
  await page.locator('[data-slot=sidebar][data-state=expanded]').waitFor()
  await page.fill('#goal', prompt)
  await button('Reference').click()
  await page.fill('#context', 'Private background content')
  await button('Connect Grok').first().click()
  await page.fill('#key', key)
  await page.click('#connect')
  await page.selectOption('#model', 'grok-b')
  await button('Run guardrails').click()
  await button('Save guardrails').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('Run guardrails').click()
  await page.fill('#limit', '0')
  await button('Save guardrails').click()
  await page.locator('#limit[aria-invalid=true]').waitFor()
  await page.fill('#limit', '20')
  await page.fill('#spending', '0')
  await button('Save guardrails').click()
  await page.locator('#spending[aria-invalid=true]').waitFor()
  await page.fill('#spending', '1')
  await button('Save guardrails').click()
  await capture('prompt')
  await page.press('#goal', 'Control+Enter')
  await status('running')
  await page.locator('.task [data-role=grader]').click()
  const log = page.getByRole('log')
  await log.getByText(/Checking the inputs/).waitFor()
  await log.getByText('Thinking').waitFor()
  assert.doesNotMatch(await log.innerText(), /Private reasoning|response bytes/)
  thinking.resolve()
  await log.getByText('20 response bytes received').waitFor()
  advance.resolve()
  await log
    .getByRole('timer')
    .filter({ hasText: /^[1-9]\d*s elapsed$/ })
    .waitFor()
  await log.getByText('45 response bytes received').waitFor()
  assert.equal(await log.getByText(/response bytes received/).count(), 1)
  assert.doesNotMatch(
    await log.innerText(),
    /Private background|Private reasoning|decision|One short proposal/i
  )
  await capture('streaming')
  assert.match(page.url(), /runs\/.*task=root/)
  release.resolve()
  await log.getByText(/Splitting the task.*Collect requirements.*Design the solution/).waitFor()
  await status('completed')
  await log.getByText('Verified answer.md').waitFor()
  assert.equal(await log.getByRole('timer').count(), 0)
  assert.equal(await log.getByText('Decision').count(), 1)
  await centered()
  await capture('transcript')
  await button('Close').click()
  await settled()
  assert.equal(await page.locator('.task [data-role=worker]').count(), 2)
  assert.equal(await page.locator('.task [data-role=orchestrator]').count(), 1)
  const node = page.locator('.task').filter({ hasText: 'Collect requirements' })
  const original = (await node.boundingBox())!
  const root = (await page.locator('.task').filter({ hasText: prompt }).boundingBox())!
  assert.ok(original.y > root.y + root.height)
  await capture('tree')
  await node.focus()
  await page.keyboard.press('ArrowRight')
  assert.ok((await node.boundingBox())!.x < original.x)
  await button('Zoom in').click()
  assert.ok((await node.boundingBox())!.width > original.width)
  await button('Fit tree').click()
  await button('Full screen').click()
  await button('Fit tree').focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.graph')))
  await page.keyboard.press('Escape')
  await button('Replay animation').click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.task')].some((n) => Number(getComputedStyle(n).opacity) < 0.9)
  )
  await settled()
  await button('Database').click()
  await page.locator('tbody').waitFor()
  await capture('database')
  await page.getByRole('searchbox').fill('research collect')
  await page.getByText('No matching tasks').waitFor()
  await page.getByRole('searchbox').clear()
  await button('Group').click()
  await page.getByRole('menuitem', { name: 'Role' }).click()
  const branch = page.locator('.group-header button').filter({ hasText: /worker/i })
  await branch.click()
  assert.equal(await page.locator('tbody td:first-child').count(), 1)
  await branch.click()
  await button('Role').first().click()
  await page.getByRole('menuitem', { name: 'None' }).click()
  await button('Task').click()
  assert.match(await page.locator('tbody tr').first().innerText(), /Collect requirements/)
  await page.getByRole('searchbox').fill('part-notes.md')
  assert.equal(await page.locator('tbody tr').count(), 1)
  await page.locator('tbody tr').click()
  await log.getByText('Requirements collected.').waitFor()
  assert.doesNotMatch(await log.innerText(), /Draft ready/)
  await page.reload()
  await log.getByText('Requirements collected.').waitFor()
  await page.getByRole('tab', { name: 'Details' }).click()
  await button('part-notes.md').click()
  await page.locator('.document').getByText('Quiet room').waitFor()
  await button('Close').click()
  assert.equal(await page.getByRole('tab', { name: 'Details' }).getAttribute('aria-selected'), 'true')
  await button('Close').click()
  await button('Filter').click()
  await page.getByRole('menuitem', { name: 'completed' }).click()
  assert.equal(await page.locator('tbody tr').count(), 3)
  await page.keyboard.press('Control+k')
  await page.fill('[aria-label="Search tasks and files"]', '  WRITE the proposal  ')
  await page.press('[aria-label="Search tasks and files"]', 'Enter')
  await log.getByText('Draft ready.').waitFor()
  await page.goBack()
  await log.waitFor({ state: 'hidden' })
  await button('Timeline').click()
  await page.locator('.timeline li').first().waitFor()
  await button('Search tasks').click()
  await page.fill('[aria-label="Search tasks and files"]', '  PART-NOTES.md  ')
  await page.press('[aria-label="Search tasks and files"]', 'Enter')
  await log.getByText('Requirements collected.').waitFor()
  await button('Close').click()
  await log.waitFor({ state: 'hidden' })
  await page.goBack()
  await page.getByRole('searchbox').waitFor()
  await page.goForward()
  await page.locator('.timeline li').first().waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  const sameRow = async (selector: string) => {
    const rows = await page.locator(selector).evaluateAll((elements) =>
      elements.map((element) => {
        const { y, height } = element.getBoundingClientRect()
        return Math.round(y + height / 2)
      })
    )
    assert.ok(
      rows.length > 1 && Math.max(...rows) - Math.min(...rows) < 2,
      selector + ' should fit on one row'
    )
  }
  await sameRow('header .brand, .header-actions')
  await sameRow('#result button, #result a')
  assert.ok(
    await page.locator('.timeline time').evaluateAll((times) =>
      times.every((t) => {
        const range = document.createRange()
        range.selectNodeContents(t)
        return range.getClientRects().length === 1
      })
    )
  )
  await button('Database').click()
  await page.getByRole('searchbox').fill('proposal')
  assert.ok((await page.getByRole('searchbox').boundingBox())!.width > 120)
  await page.setViewportSize({ width: 1360, height: 850 })
  await button('Graph').click()
  const count = roles.length
  await button('Replay run').click()
  await button('Next step').click()
  await button('Previous step').click()
  await page.locator('.task [data-role=grader]').waitFor()
  await capture('replay')
  for (let step = 0; step < 4; step++) await button('Next step').click()
  await page.locator('.task [data-role=grader]').click()
  await log.getByText('20 response bytes received').waitFor()
  assert.equal(await log.getByRole('timer').count(), 0)
  assert.doesNotMatch(await log.innerText(), /45 response bytes|One short proposal|Private reasoning/)
  await button('Close').click()
  await button('Play recording').click()
  await status('completed')
  assert.equal(roles.length, count)
  await button('Exit replay').click()
  await button('Preview answer.md').click()
  const image = page.locator('.document img')
  await image.waitFor()
  assert.doesNotMatch(decodeURIComponent((await image.getAttribute('src'))!), /script>/)
  await page.waitForFunction(
    () => document.querySelector<HTMLImageElement>('.document img')!.naturalWidth > 0
  )
  await button('Close').click()
  const downloading = page.waitForEvent('download')
  await page.click('#result a')
  assert.equal(await readFile(await (await downloading).path(), 'utf8'), answer)
  await button('Switch to light theme').click()
  await settled()
  await capture('light')
  const exporting = page.waitForEvent('download')
  await button('Export trace').click()
  const file = await (await exporting).path()
  const json = await readFile(file, 'utf8')
  for (const secret of [key, 'Private background content', 'A quiet reading room.', 'sessionId'])
    assert.ok(!json.includes(secret))
  await page.click('#new')
  await importFile.setInputFiles(file)
  await page.getByText('Imported trace', { exact: true }).waitFor()
  await settled()
  assert.equal(await page.locator('.task').count(), 3)
  assert.equal(await button('Preview answer.md').count(), 0)
  await node.click()
  await log.getByText('Requirements collected.').waitFor()
  await page.getByRole('tab', { name: 'Details' }).click()
  assert.equal(await button('part-notes.md').count(), 0)
  await button('Close').click()
  await button('Replay run').click()
  await button('Play recording').click()
  await status('completed')
  assert.equal(roles.length, count)
  await button('Exit replay').click()
  await page.click('#new')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await capture('phone')
  await sameRow('#model, #start')
  const longPrompt = 'Write a note about the new reading room and describe the furniture. '.repeat(5).trim()
  await page.fill('#goal', longPrompt)
  await page.click('#start')
  await status('paused')
  await button('Run guardrails').click()
  await button('Save guardrails').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.ok(await page.isDisabled('#submit-answer'))
  await button('Run guardrails').click()
  await page.fill('#limit', '41')
  await button('Save guardrails').click()
  await page.click('#submit-answer')
  await page.getByText('41 session starts', { exact: false }).waitFor()
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLButtonElement>('#submit-answer')?.disabled &&
      !document.querySelector<HTMLTextAreaElement>('#answer')?.disabled
  )
  await page.fill('#answer', 'For designers')
  await page.click('#submit-answer')
  await status('completed')
  await settled()
  assert.equal(await button('Replay animation').isVisible(), false)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('Menu').click()
  await capture('phone-sidebar')
  const recent = page.locator('aside').getByText(longPrompt, { exact: true }).last()
  assert.ok((await recent.boundingBox())!.height <= 36)
  await page.getByTitle(prompt, { exact: true }).filter({ visible: true }).first().click()
  await page.getByRole('heading', { name: prompt }).waitFor()
  await settled()
  await capture('phone-tree')
  await page.locator('.task').first().click()
  await log.waitFor()
  await centered()
  await capture('phone-transcript')
  assert.equal(await log.evaluate((element) => element.scrollTop), 0)
  await button('Jump to latest message').click()
  assert.ok(await log.evaluate((element) => element.scrollTop > 0))
  await button('Close').click()
  await button('Menu').click()
  await page.click('.account-menu button')
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await credentials()
  await button('Menu').click()
  await page.locator('aside').getByText(prompt).waitFor()
  assert.deepEqual(errors, [])
  console.log('Browser checks passed')
} catch (error) {
  const page = browser.contexts()[0].pages()[0]
  console.error((await page.locator('body').innerText()).slice(0, 1300), roles)
  if (process.env.SCREENSHOTS) await page.screenshot({ path: '.audit/failure.png' })
  throw error
} finally {
  thinking.resolve()
  advance.resolve()
  release.resolve()
  globalThis.fetch = originalFetch
  await browser.close()
  await app.close()
  await db.close()
  await rm(state, { recursive: true, force: true })
}
