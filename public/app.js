const $ = id => document.getElementById(id)
const dialog = document.querySelector('dialog')
const exampleNotice = $('notice').textContent
const examples = {
  mission: {
    goal: 'Build an offline mission control dashboard from this flight log. Plot altitude over time, show peak altitude and mark the first temperature above 80 °C.',
    source: 'seconds,altitude_m,temp_c\n0,0,22\n5,320,41\n10,870,65\n15,1420,80\n20,1860,84\n25,1530,77\n30,980,63',
    label: 'Flight log (CSV)',
    plan: [
      { id: 'root', file: 'index.html' },
      { id: 'telemetry', parentId: 'root', goal: 'Validate the flight log and publish the flight metrics.', file: 'flight.json' },
      { id: 'display', parentId: 'root', goal: 'Build the offline chart using sample data.', file: 'view.html' },
      { id: 'parse', parentId: 'telemetry', goal: 'Parse and validate every row of the flight log.', file: 'samples.json' },
      { id: 'analyze', parentId: 'telemetry', goal: 'Find the peak altitude and first temperature above 80 °C.', file: 'flight.json', dependencies: ['parse'] }
    ]
  },
  numbers: {
    goal: 'Find the maximum of these numbers.',
    source: '7, 42, 16',
    label: 'Numbers (comma separated)',
    plan: [{ id: 'root', file: 'result.json' }]
  }
}
const params = new URLSearchParams(location.hash.slice(1))
const drafts = new Map()
let example = params.get('example') === 'numbers' ? 'numbers' : 'mission'
let run
let stream
let selectedTask
let live
const pathFor = id => '/runs/' + encodeURIComponent(id)
const finished = status => ['completed', 'cancelled'].includes(status)
const needsSource = run => run.status === 'blocked' || run.nodes.some(node => node.status === 'blocked')

function element(tag, className, text) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text != null) el.textContent = text
  return el
}

function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', '#' + id)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}

function error(message) {
  $('error').hidden = !message
  $('error').textContent = message || ''
}

async function request(path, body) {
  const response = await fetch(path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw Error(data.error || 'Request failed (' + response.status + ')')
  }
  return response
}

function updateLines() {
  const count = $('source').value.split('\n').length
  $('lines').textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n')
  $('lines').scrollTop = $('source').scrollTop
}

function choose(id) {
  example = id
  for (const name of Object.keys(examples)) $(name).setAttribute('aria-pressed', name === id)
  const draft = drafts.get(id) ?? examples[id]
  $('goal').value = draft.goal
  $('source').value = draft.source
  $('source').rows = id === 'mission' ? 8 : 2
  $('input-label').textContent = examples[id].label
  $('import').hidden = id !== 'mission'
  $('limit').value = draft.limit ?? 40
  updateLines()
  renderTree()
  error()
}

function sourceData(value) {
  if (!value.trim()) return {}
  if (example === 'mission') return { csv: value }
  const fields = value.trim().split(/\s*,\s*|\s+/)
  if (fields.some(field => !field || !Number.isFinite(Number(field)))) {
    throw Error('Enter numbers separated by commas or spaces.')
  }
  return { numbers: fields.map(Number) }
}

function showDialog(title, ...contents) {
  $('dialog-title').textContent = title
  $('content').replaceChildren(...contents)
  if (!dialog.open) dialog.showModal()
}

function fileLink(file, url) {
  const link = element('a', 'download', 'Download ' + file.name)
  link.href = url
  link.download = file.name
  link.prepend(icon('download'))
  return link
}

function artifactPath(file) {
  return pathFor(run.id) + '/artifacts/' + encodeURIComponent(file.key)
}

async function inspect(file) {
  selectedTask = null
  const url = artifactPath(file)
  const body = element('div', 'preview', 'Loading…')
  showDialog(file.name, fileLink(file, url), body)
  try {
    const data = await (await request(url)).text()
    if (!body.isConnected) return
    if (file.name.endsWith('.html')) {
      const frame = element('iframe')
      frame.title = file.name
      frame.setAttribute('sandbox', 'allow-scripts')
      frame.referrerPolicy = 'no-referrer'
      frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">` + data
      body.replaceChildren(frame)
    } else {
      const text = file.name.endsWith('.json') ? JSON.stringify(JSON.parse(data), null, 2) : data
      body.replaceChildren(element('pre', '', text))
    }
  } catch (err) {
    body.textContent = err.message
  }
}

function outputButton(file) {
  const button = element('button', 'output', file.name)
  button.prepend(icon('file'))
  button.onclick = () => inspect(file)
  return button
}

function taskTitle(node) {
  if (!node.parentId) return example === 'mission' ? 'Mission dashboard' : 'Maximum'
  return ({ parse: 'Parse flight log', analyze: 'Analyze samples' })[node.id]
    || node.id.replaceAll('-', ' ').replace(/^./, c => c.toUpperCase())
}

function statusText(node) {
  const label = node.status.replaceAll(/[-_]/g, ' ')
  return label + (node.queuePosition != null ? ' #' + node.queuePosition : '')
}

function detailsFor(node) {
  selectedTask = node.id
  const info = element('div')
  info.append(element('p', '', node.goal || $('goal').value))
  if (run) {
    const list = element('dl')
    const facts = [
      ['Task', node.id], ['Status', statusText(node)], ['Role', node.role],
      ['Revision', node.revision], ['Review', node.approved == null ? null : node.approved ? 'Approved' : 'Not approved']
    ]
    for (const [label, value] of facts) {
      if (value != null) list.append(element('dt', '', label), element('dd', '', value))
    }
    info.append(list)
    if (node.evidence) info.append(element('h3', '', 'Decision'), element('p', '', node.evidence))
    if (node.question) info.append(element('h3', '', 'Needs input'), element('p', '', node.question))
  } else {
    info.append(element('h3', '', 'Example output'), element('code', '', node.file))
  }
  if (node.dependencies?.length) {
    info.append(element('h3', '', 'Depends on'), element('p', '', node.dependencies.join(', ')))
  }
  if (node.outputs?.length) {
    info.append(element('h3', '', 'Verified outputs'), ...node.outputs.map(outputButton))
  }
  showDialog(taskTitle(node), info)
}

function taskCard(node) {
  const card = element('div', 'task')
  const symbol = !node.parentId ? (example === 'mission' ? 'dashboard' : 'maximum')
    : ['telemetry', 'display', 'parse', 'analyze'].includes(node.id) ? node.id : 'tree-icon'
  const title = element('button', 'task-title')
  const tile = element('span', 'tile ' + symbol)
  tile.append(icon(symbol))
  title.append(tile, taskTitle(node))
  title.onclick = () => detailsFor(node)
  card.append(title)
  if (!run) {
    const file = element('span', 'planned', node.file)
    file.prepend(icon('file'))
    card.append(file)
    return card
  }
  card.dataset.status = node.status
  const state = element('div', 'task-state')
  state.append(element('span', 'status', statusText(node)))
  if (node.role) state.append(element('span', '', node.role))
  if (node.approved) {
    const approved = element('span', 'approved', 'Approved')
    approved.prepend(icon('check'))
    state.append(approved)
  }
  card.append(state)
  if (node.evidence) card.append(element('p', 'evidence', node.evidence))
  card.append(...node.outputs.map(outputButton))
  return card
}

function renderTree() {
  const nodes = run?.nodes ?? examples[example].plan
  function branch(parentId) {
    const children = nodes.filter(node => node.parentId === parentId)
    if (!children.length) return
    const group = element('ul')
    for (const node of children) {
      const item = element('li')
      item.append(taskCard(node))
      const descendants = branch(node.id)
      if (descendants) item.append(descendants)
      group.append(item)
    }
    return group
  }
  $('count').textContent = nodes.length + (nodes.length === 1 ? ' task' : ' tasks')
  $('tree').replaceChildren(branch() || '')
  if (selectedTask) {
    const node = nodes.find(n => n.id === selectedTask)
    if (node) detailsFor(node)
    else dialog.close()
  }
}

function renderEvents() {
  $('event-count').textContent = run.events.length
  const rows = run.events.toReversed().map(event => {
    const row = element('li')
    const date = new Date(event.time)
    row.append(element('time', '', date.toLocaleTimeString('en-GB')), element('span', '', event.message))
    return row
  })
  $('events').replaceChildren(...rows)
}

function renderRun(snapshot) {
  const previous = run
  run = snapshot
  const terminal = finished(run.status)
  const limit = run.starts + run.reserved + run.remaining
  $('draft').hidden = true
  $('monitor').hidden = false
  $('run-goal').textContent = run.goal
  $('status').textContent = run.status
  $('status').dataset.status = run.status
  $('cancel').hidden = terminal
  $('new').hidden = !terminal
  $('starts').textContent = run.starts + ' / ' + limit
  const progress = document.querySelector('progress')
  progress.max = limit
  progress.value = run.starts
  for (const key of ['tokens', 'reserved', 'remaining']) $(key).textContent = run[key].toLocaleString()
  $('cost').textContent = run.cost == null ? 'Unknown' : '$' + run.cost.toFixed(4)
  $('result').replaceChildren()
  const root = run.nodes.find(node => !node.parentId)
  if (run.status === 'completed' && root) {
    for (const file of root.outputs) {
      const preview = element('button', 'primary', 'Preview ' + file.name)
      preview.onclick = () => inspect(file)
      $('result').append(preview, fileLink(file, artifactPath(file)))
    }
  }
  $('resume').hidden = run.status !== 'blocked' && run.status !== 'paused'
  if (!$('resume').hidden) {
    const blocked = needsSource(run)
    $('prompt').textContent = blocked ? 'Input needed' : 'Run paused'
    $('reason').textContent = run.nodes.find(n => n.status === 'blocked')?.question || run.reason
    $('answer-label').textContent = blocked ? examples[example].label : 'Resolution'
    $('answer').required = blocked
    if (previous?.status !== run.status) {
      $('answer').value = ''
      $('new-limit').value = limit
    }
  }
  $('notice').textContent = ''
  renderTree()
  renderEvents()
  if (terminal) stream?.close()
}

function watch(snapshot) {
  stream?.close()
  renderRun(snapshot)
  if (finished(run.status)) return
  const path = pathFor(run.id)
  const source = new EventSource(path + '/events')
  stream = source
  let fetching = false
  let pending = false

  async function refresh() {
    if (source !== stream || finished(run.status)) return
    if (fetching) {
      pending = true
      return
    }
    fetching = true
    try {
      const next = await (await request(path)).json()
      if (source === stream) renderRun(next)
    } catch {
      if (source === stream) {
        $('notice').textContent = 'Could not refresh. Retrying…'
        setTimeout(refresh, 2000)
      }
    } finally {
      fetching = false
      if (pending) {
        pending = false
        refresh()
      }
    }
  }
  source.onopen = refresh
  source.onmessage = event => {
    if (source !== stream) return
    if (!event.lastEventId || Number(event.lastEventId) > (run.events.at(-1)?.id ?? -1)) refresh()
  }
  source.onerror = () => {
    if (source === stream && !finished(run.status)) $('notice').textContent = 'Reconnecting…'
  }
}

async function action(submit) {
  const controls = document.querySelectorAll('aside button, aside textarea, aside input')
  controls.forEach(control => { control.disabled = true })
  error()
  try {
    const snapshot = await (await submit()).json()
    if (!run) {
      history.replaceState(null, '', '#run=' + encodeURIComponent(snapshot.id) + '&example=' + example)
      $('timeline').open = true
    }
    watch(snapshot)
    window.scrollTo(0, 0)
    return snapshot
  } catch (err) {
    error(err.message)
  } finally {
    controls.forEach(control => { control.disabled = false })
  }
}

$('draft').onsubmit = event => {
  event.preventDefault()
  action(() => request('/runs', {
    goal: $('goal').value.trim(),
    ...sourceData($('source').value),
    limits: { starts: $('limit').valueAsNumber }
  }))
}
$('cancel').onclick = () => action(() => request(pathFor(run.id) + '/cancel', {}))
$('resume').onsubmit = async event => {
  event.preventDefault()
  const source = needsSource(run)
  const answer = $('answer').value.trim()
  const resumed = await action(() => {
    const body = { revision: run.revision }
    if (source) Object.assign(body, sourceData(answer))
    else if (answer) body.resolution = answer
    const starts = $('new-limit').valueAsNumber
    if (starts !== run.starts + run.reserved + run.remaining) body.limits = { starts }
    return request(pathFor(run.id) + '/resume', body)
  })
  if (resumed && source) $('source').value = answer
}
$('new').onclick = () => {
  stream?.close()
  stream = run = null
  history.replaceState(null, '', location.pathname)
  $('draft').hidden = false
  $('monitor').hidden = true
  $('timeline').open = false
  $('events').replaceChildren(element('li', '', 'Events will appear here when you start a run.'))
  $('event-count').textContent = ''
  $('notice').textContent = exampleNotice
  updateLines()
  error()
  renderTree()
  $('goal').focus()
}
$('guide').onclick = () => {
  const guide = $('guide-content').content.cloneNode(true)
  guide.querySelector('#mode-description').textContent = live
    ? 'Live mode uses Grok sessions and can incur charges.'
    : 'Demo mode uses a local simulation. No Grok sessions are billed.'
  showDialog('How Fracta works', guide)
}
$('dismiss').onclick = () => dialog.close()
dialog.onclose = () => {
  selectedTask = null
  $('content').replaceChildren()
}
for (const id of Object.keys(examples)) {
  $(id).onclick = () => {
    drafts.set(example, { goal: $('goal').value, source: $('source').value, limit: $('limit').value })
    choose(id)
  }
}
$('reset-draft').onclick = () => {
  drafts.delete(example)
  choose(example)
}
$('import').onclick = () => $('upload-file').click()
$('upload-file').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  event.target.value = ''
  try {
    if (file.size > 128 * 1024) throw Error('Choose a CSV up to 128 KB.')
    $('source').value = await file.text()
    updateLines()
    error()
  } catch (err) {
    error(err.message)
  }
}
$('source').oninput = updateLines
$('source').onscroll = () => { $('lines').scrollTop = $('source').scrollTop }
function setView(list) {
  $('tree').classList.toggle('outline', list)
  $('list').setAttribute('aria-pressed', list)
  $('diagram').setAttribute('aria-pressed', !list)
}
$('list').onclick = () => setView(true)
$('diagram').onclick = () => setView(false)

async function init() {
  choose(example)
  const narrow = matchMedia('(max-width: 740px)')
  setView(narrow.matches)
  narrow.onchange = () => setView(narrow.matches)
  try {
    const mode = await (await request('/mode')).json()
    live = mode.live
    $('mode').textContent = live ? 'Live mode' : 'Demo mode'
    $('mode').dataset.live = live
    if (params.has('run')) await action(() => request(pathFor(params.get('run'))))
    $('start').disabled = false
  } catch (err) {
    $('mode').textContent = 'Offline'
    error(err.message + '. Reload to reconnect.')
  }
}
init()
