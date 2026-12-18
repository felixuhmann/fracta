import { chromium } from 'playwright'
import { host } from '../src/server.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const state = await mkdtemp(join(tmpdir(), 'fracta-browser-'))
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
  await page.locator('#mode').getByText('Demo mode').waitFor()
  if (process.env.SCREENSHOTS) await page.screenshot({ path: '.audit/home.png' })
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
} finally {
  await browser.close()
  await app.close()
  await rm(state, { recursive: true, force: true })
}
