import { chromium } from 'playwright'
import { host } from '../src/server.ts'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const state = await mkdtemp(join(tmpdir(), 'fracta-browser-'))
const originalFetch = globalThis.fetch
const key = 'xai-test-only-never-sent'
const roles: string[] = []
const prompt = 'Write a haiku about the Danube.'
const answer = 'Reeds sway in the dusk.\nVienna lights the river.\nA swan folds its wings.'
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.x.ai/')) return originalFetch(url, init)
  assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key)
  if (String(url).endsWith('/language-models'))
    return Response.json({
      models: ['grok-a', 'grok-b'].map((id) => ({
        id,
        input_modalities: ['text'],
        output_modalities: ['text']
      }))
    })
  const request = JSON.parse(String(init?.body))
  assert.equal(request.model, 'grok-b')
  assert.ok(!JSON.stringify(request).includes(key))
  const { role, job } = JSON.parse(request.messages[1].content)
  roles.push(role)
  assert.equal(job.task.goal, prompt)
  assert.equal(job.maxBytes, 5000)
  if (role === 'worker') assert.equal(job.files['context.txt'], 'Vienna')
  if (role === 'reviewer') assert.equal(job.candidate.answer, answer)
  const value =
    role === 'grader'
      ? { decision: 'ready', evidence: 'One short poem', estimatedBytes: 80 }
      : role === 'worker'
        ? { report: 'Written', files: { 'answer.md': answer } }
        : { approved: true, evidence: 'Reviewed the poem' }
  return Response.json({
    choices: [{ message: { content: JSON.stringify(value) } }],
    usage: { total_tokens: 55, cost_in_usd_ticks: 100_000_000 }
  })
}
const app = await host(false, 0, state)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(12000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text())
  })
  await page.goto(app.origin)
  await page.locator('#mode').getByText('Examples only').waitFor()
  assert.equal(await page.inputValue('#goal'), '')
  assert.equal(await page.isDisabled('#start'), true)
  if (process.env.SCREENSHOTS) await page.screenshot({ path: '.audit/home.png' })
  await page.fill('#goal', prompt)
  await page.fill('#context', 'Vienna')
  await page.fill('#key', key)
  await page.click('#connect')
  await page.selectOption('#model', 'grok-b')
  assert.equal(await page.inputValue('#key'), '')
  const other = await browser.newContext()
  assert.equal((await (await other.request.get(app.origin + '/mode')).json()).connected, false)
  assert.equal(
    (await other.request.post(app.origin + '/runs', { data: { goal: prompt, model: 'grok-b' } })).status(),
    409
  )
  await other.close()
  await page.click('#limits summary')
  await page.fill('#maxBytes', '5000')
  await page.fill('#limit', '2')
  await page.fill('#spending', '0.01')
  await page.click('#start')
  await page.locator('#status').getByText('paused').waitFor()
  assert.deepEqual(roles, ['grader'])
  assert.match(await page.innerText('#reason'), /Spending threshold/)
  await page.request.delete(app.origin + '/connection')
  await page.reload()
  await page.locator('#status').getByText('paused').waitFor()
  assert.equal(await page.isDisabled('#resume button'), true)
  await page.fill('#key', key)
  await page.click('#connect')
  await page.locator('#mode').getByText('Grok connected').waitFor()
  await page.fill('#new-spending', '0.05')
  await page.click('#resume button')
  await page.locator('#reason').getByText('No session starts remaining').waitFor()
  assert.deepEqual(roles, ['grader', 'worker'])
  await page.fill('#new-limit', '3')
  await page.click('#resume button')
  await page.locator('#status').getByText('completed').waitFor()
  assert.deepEqual(roles, ['grader', 'worker', 'reviewer'])
  assert.equal(await page.innerText('#cost'), '$0.0300')
  await page.click('#result button')
  await page.locator('.preview pre').waitFor()
  assert.equal(await page.innerText('.preview pre'), answer)
  await page.click('#dismiss')
  const documentDownload = page.waitForEvent('download')
  await page.click('#result a')
  const document = await documentDownload
  assert.equal(document.suggestedFilename(), 'answer.md')
  assert.equal(await readFile(await document.path(), 'utf8'), answer)
  await page.click('#new')
  await page.click('#disconnect')
  await page.locator('#mode').getByText('Examples only').waitFor()
  for (const file of await readdir(state, { recursive: true, withFileTypes: true }))
    if (file.isFile()) assert.ok(!(await readFile(join(file.parentPath, file.name))).includes(key))
  await page.click('#mission')
  assert.equal(await page.locator('#goal').getAttribute('readonly'), '')
  await page.click('#start')
  await page.locator('#status').getByText('running').waitFor()
  await page.reload()
  await page.locator('#status').getByText('completed').waitFor()
  assert.equal(await page.locator('.task').count(), 5)
  if (process.env.SCREENSHOTS) await page.screenshot({ path: '.audit/done.png' })
  await page.click('#result button')
  await page.frameLocator('iframe').locator('polyline').waitFor({ state: 'attached' })
  assert.equal(await page.frameLocator('iframe').locator('dd').first().textContent(), '1860 m')
  await page.click('#dismiss')
  const downloading = page.waitForEvent('download')
  await page.click('#result a')
  const download = await downloading
  const path = join(state, 'index.html')
  await download.saveAs(path)
  await page.context().setOffline(true)
  await page.goto(pathToFileURL(path).href)
  assert.deepEqual(await page.locator('dd').allTextContents(), ['1860 m', '20 s'])
  await page.context().setOffline(false)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(app.origin)
  await page.click('#numbers')
  await page.fill('#source', '')
  await page.click('#start')
  await page.locator('#status').getByText('blocked').waitFor()
  await page.fill('#answer', '-7, 5, 9')
  await page.click('#resume button')
  await page.locator('#status').getByText('completed').waitFor()
  assert.equal(await page.locator('.task').count(), 1)
  await page.click('#result button')
  await page.locator('.preview pre').waitFor()
  assert.deepEqual(JSON.parse(await page.innerText('.preview pre')), { maximum: 9 })
  assert.deepEqual(errors, [])
  console.log('Browser checks passed')
} catch (error) {
  console.error((await browser.contexts()[0]?.pages()[0]?.locator('body').innerText())?.slice(0, 1500), roles)
  throw error
} finally {
  globalThis.fetch = originalFetch
  await browser.close()
  await app.close()
  await rm(state, { recursive: true, force: true })
}
