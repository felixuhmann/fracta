const $ = (id) => document.getElementById(id)
const dialog = document.querySelector('dialog')
const guardrails = {
  starts: ['Session starts', 1, 200, 40, 'Total attempts across all roles, including retries.'],
  nodes: ['Tasks', 1, 60, 12, 'Total tasks in the tree, including the root.'],
  depth: ['Split depth', 0, 8, 3, 'Levels below the root. Set to zero to prevent splits.'],
  revisions: ['Revisions', 0, 10, 1, 'Automatic corrections per task for rejected plans or outputs.'],
  maxBytes: ['Output bytes', 1, 131072, 131072, 'Combined file size per worker attempt.'],
  spending: [
    'Spend (USD)',
    0,
    null,
    null,
    'Pause before another start if cost is unknown or reaches this amount. Admitted turns can still cost more. Leave blank for no cap.'
  ],
  running: [
    'Running',
    1,
    8,
    2,
    'Concurrent turns in the queue. The live SDK allows at most two across runs.'
  ],
  outstanding: [
    'Outstanding',
    1,
    16,
    4,
    'Wait when this many sessions are opening, queued or running across all runs.'
  ],
  queueSeconds: ['Queue time (s)', 1, 1800, 90, 'Seconds for opening a session and waiting in the queue.'],
  turnSeconds: ['Turn time (s)', 1, 1800, 90, 'Seconds allowed for each model turn.'],
  retries: ['Retries', 0, 5, 1, 'Extra attempts after a retryable failure.']
}
const examples = {
  mission: {
    goal: 'Build an offline mission control dashboard from this flight log. Plot altitude over time, show peak altitude and mark the first temperature above 80 °C.',
    source:
      'seconds,altitude_m,temp_c\n0,0,22\n5,320,41\n10,870,65\n15,1420,80\n20,1860,84\n25,1530,77\n30,980,63',
    label: 'Flight log (CSV)',
    plan: [
      { id: 'root', file: 'index.html' },
      {
        id: 'telemetry',
        parentId: 'root',
        goal: 'Validate the flight log and publish the flight metrics.',
        file: 'flight.json'
      },
      {
        id: 'display',
        parentId: 'root',
        goal: 'Build the offline chart using sample data.',
        file: 'view.html'
      },
      {
        id: 'parse',
        parentId: 'telemetry',
        goal: 'Parse and validate every row of the flight log.',
        file: 'samples.json'
      },
      {
        id: 'analyze',
        parentId: 'telemetry',
        goal: 'Find the peak altitude and first temperature above 80 °C.',
        file: 'flight.json',
        dependencies: ['parse']
      }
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
let example = Object.hasOwn(examples, params.get('example')) ? params.get('example') : null
let run
let stream
let selectedTask
let mode
const pathFor = (id) => '/runs/' + encodeURIComponent(id)
const finished = (status) => ['completed', 'cancelled'].includes(status)
const needsSource = (run) => run.status === 'blocked' || run.nodes.some((node) => node.status === 'blocked')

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

async function request(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw Error(data.error || 'Request failed (' + response.status + ')')
  }
  return response
}

function buildLimits(prefix) {
  const group = $(prefix + 'limits')
  for (const [name, [label, min, max, initial, help]] of Object.entries(guardrails)) {
    const field = element('div', 'limit')
    const row = element('div', 'row')
    const input = element('input')
    input.type = 'number'
    input.name = name
    input.id = prefix + (name === 'starts' ? 'limit' : name)
    input.min = min
    if (max != null) input.max = max
    input.required = initial != null
    input.defaultValue = initial ?? ''
    if (name === 'spending') {
      input.placeholder = 'No cap'
      input.step = 'any'
      input.oninput = () =>
        input.setCustomValidity(input.valueAsNumber <= 0 ? 'Enter a positive amount.' : '')
    }
    input.oninvalid = () => {
      group.open = true
    }
    const title = element('label', '', label)
    title.htmlFor = input.id
    const hint = element('p', 'hint', help)
    hint.id = input.id + '-help'
    input.setAttribute('aria-describedby', hint.id)
    row.append(title, input)
    field.append(row, hint)
    group.append(field)
  }
}

function readLimits(form) {
  return Object.fromEntries(
    Object.keys(guardrails).map((name) => {
      const input = form.elements[name]
      return [name, input.value === '' ? null : input.valueAsNumber]
    })
  )
}

function fillLimits(form, limits = {}) {
  for (const name of Object.keys(guardrails)) {
    const input = form.elements[name]
    input.value = limits[name] ?? input.defaultValue
    input.oninput?.()
  }
}

function updateProvider() {
  $('start').disabled = !mode || !(example || mode.connected || mode.live)
  $('provider').hidden = !!example || !mode
  if (!mode) return
  const reconnect = run?.model && !mode.models.includes(run.model) && !$('resume').hidden
  if (reconnect) $('resume').before($('provider'))
  else if (!$('draft').contains($('provider'))) $('limits').before($('provider'))
  $('credentials').hidden = mode.connected || (mode.live && !reconnect)
  $('resume').querySelector('button').disabled = !!reconnect
  $('mode').textContent = example
    ? mode.live
      ? 'Live SDK'
      : 'Local simulation'
    : mode.connected
      ? 'Grok connected'
      : mode.live
        ? 'Live SDK'
        : 'Examples only'
  $('mode').toggleAttribute('data-live', mode.live || (!example && mode.connected))
  $('example-mode').textContent = mode.live ? 'Live SDK · Billable' : 'Local simulations'
  $('disconnect').hidden = !mode.connected
  $('use-key').hidden = !mode.live || mode.connected || reconnect
  $('model').hidden = $('model-label').hidden = !mode.models.length
  $('billing').textContent = reconnect
    ? 'Reconnect to ' + run.model + ' to resume this run.'
    : mode.connected
      ? 'Your prompt and reference text go to xAI. Usage may incur charges.'
      : mode.live
        ? 'Live SDK sessions may incur charges.'
        : 'Connect Grok to run your prompt, or try an example below.'
}

function setMode(value) {
  mode = value
  $('model').replaceChildren(...mode.models.map((name) => new Option(name, name)))
  if (mode.models.includes(mode.model)) $('model').value = mode.model
}

async function changeConnection(remove) {
  const body = remove ? undefined : { key: $('key').value.trim() }
  $('key').value = ''
  const controls = document.querySelectorAll(
    '#provider button, #key, #model, #examples button, #reset-draft, #start'
  )
  controls.forEach((control) => {
    control.disabled = true
  })
  $('connect').textContent = 'Checking…'
  error()
  try {
    setMode(await (await request('/connection', body, remove ? 'DELETE' : 'POST')).json())
  } catch {
    error(
      remove
        ? 'Could not disconnect. Try again.'
        : 'Could not connect to Grok. Check your xAI key and try again.'
    )
  } finally {
    controls.forEach((control) => {
      control.disabled = false
    })
    $('connect').textContent = 'Connect Grok'
    updateProvider()
    if (!remove && !mode.connected) $('credentials').hidden = false
  }
}

$('connection').onsubmit = (event) => {
  event.preventDefault()
  changeConnection(false)
}
$('disconnect').onclick = () => changeConnection(true)
$('use-key').onclick = () => {
  $('credentials').hidden = !$('credentials').hidden
  if ($('credentials').hidden) $('key').value = ''
  else $('key').focus()
}

function updateLines() {
  const count = $('source').value.split('\n').length
  $('lines').textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n')
  $('lines').scrollTop = $('source').scrollTop
}

function choose(id) {
  example = id
  $('key').value = ''
  $('custom').hidden = $('example-source').hidden = !id
  $('reference').hidden = !!id
  for (const name of Object.keys(examples)) $(name).setAttribute('aria-pressed', name === id)
  const draft = drafts.get(id) ?? examples[id] ?? {}
  $('goal').value = draft.goal ?? ''
  $('goal').readOnly = !!id
  $('source').value = draft.source ?? ''
  $('source').rows = id === 'mission' ? 8 : 2
  $('input-label').textContent = examples[id]?.label ?? ''
  $('import').hidden = id !== 'mission'
  $('notice').textContent = id ? 'Example plan · Select a task to inspect it' : ''
  fillLimits($('draft'), draft.limits)
  updateProvider()
  updateLines()
  renderTree()
  error()
}

function sourceData(value) {
  if (!example) return value.trim() ? { context: value } : {}
  if (!value.trim()) return {}
  if (example === 'mission') return { csv: value }
  const fields = value.trim().split(/\s*,\s*|\s+/)
  if (fields.some((field) => !field || !Number.isFinite(Number(field)))) {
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
      frame.srcdoc =
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">` +
        data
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
  if (!example) return node.goal || node.id
  if (!node.parentId) return example === 'mission' ? 'Mission dashboard' : 'Maximum'
  return (
    { parse: 'Parse flight log', analyze: 'Analyze samples' }[node.id] ||
    node.id.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase())
  )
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
      ['Task', node.id],
      ['Status', statusText(node)],
      ['Role', node.role],
      ['Revision', node.revision],
      ['Review', node.approved == null ? null : node.approved ? 'Approved' : 'Not approved']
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
  showDialog(example ? taskTitle(node) : 'Task details', info)
}

function taskCard(node) {
  const card = element('div', 'task')
  const symbol = !example
    ? 'tree-icon'
    : !node.parentId
      ? example === 'mission'
        ? 'dashboard'
        : 'maximum'
      : ['telemetry', 'display', 'parse', 'analyze'].includes(node.id)
        ? node.id
        : 'tree-icon'
  const title = element('button', 'task-title')
  const tile = element('span', 'tile ' + symbol)
  tile.append(icon(symbol))
  title.append(tile, element('span', 'task-name', taskTitle(node)))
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
  const nodes = run?.nodes ?? examples[example]?.plan ?? []
  $('empty').hidden = !!nodes.length
  $('tree').hidden = !nodes.length
  function branch(parentId) {
    const children = nodes.filter((node) => node.parentId === parentId)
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
    const node = nodes.find((n) => n.id === selectedTask)
    if (node) detailsFor(node)
    else dialog.close()
  }
}

function messageNodes(message) {
  return message
    .split(/(https:\/\/\S+)/)
    .filter(Boolean)
    .map((part) => {
      if (!part.startsWith('https://')) return document.createTextNode(part)
      const link = element('a', '', 'Open voice room')
      link.href = part
      link.target = '_blank'
      link.rel = 'noreferrer'
      return link
    })
}

function renderEvents() {
  $('event-count').textContent = run.events.length
  const rows = run.events.toReversed().map((event) => {
    const row = element('li')
    const date = new Date(event.time)
    const text = element('span')
    text.append(...messageNodes(event.message))
    row.append(element('time', '', date.toLocaleTimeString('en-GB')), text)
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
  const root = run.nodes.find((node) => !node.parentId)
  if (run.status === 'completed' && root) {
    for (const file of root.outputs) {
      const preview = element('button', 'primary', 'Preview ' + file.name)
      preview.onclick = () => inspect(file)
      $('result').append(preview, fileLink(file, artifactPath(file)))
    }
  }
  $('resume').hidden = run.status !== 'blocked' && run.status !== 'paused'
  const pending = !!run.voice?.pending
  const room = pending ? run.voice.url : run.statusRoom
  const showVoice = !!run.hearing && !terminal && (pending || run.status === 'running')
  $('voice').hidden = !showVoice
  if (showVoice) {
    $('voice-link').hidden = !room
    if (room) {
      $('voice-link').href = room
      $('voice-link').textContent = pending ? 'Speak' : 'Open the status room'
    }
    $('status-call').hidden = pending || !!run.statusRoom || run.status !== 'running'
    $('voice-note').textContent = pending
      ? room
        ? 'Work is waiting for what you say. Fracta will state the problem and a suggested fix. Say what you want done.'
        : 'Opening a voice room for this decision.'
      : run.statusRoom
        ? 'The status room is open. Ask where the plan stands.'
        : 'Ask for a spoken status while this run continues.'
  }
  if (previous?.status !== run.status) updateProvider()
  if (!$('resume').hidden) {
    const blocked = needsSource(run)
    $('prompt').textContent = blocked ? 'Input needed' : 'Run paused'
    $('reason').textContent = run.nodes.find((n) => n.status === 'blocked')?.question || run.reason
    $('answer-label').textContent = blocked && example ? examples[example].label : 'Resolution'
    $('answer').required = blocked
    $('resume').querySelector('button').textContent = pending ? 'Save note' : 'Resume run'
    if (previous?.status !== run.status) {
      $('answer').value = ''
      fillLimits($('resume'), run.limits)
      $('new-limits').open = !blocked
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
      if (source === stream && next.model && next.status === 'paused' && run.status !== 'paused') {
        setMode(await (await request('/mode')).json())
      }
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
  source.onopen = async () => {
    if (run?.model && run.status === 'paused') {
      try {
        const current = await (await request('/mode')).json()
        if (source !== stream) return
        setMode(current)
        updateProvider()
      } catch {
        $('notice').textContent = 'Could not verify the connection. Reload to try again.'
      }
    }
    refresh()
  }
  source.onmessage = (event) => {
    if (source !== stream) return
    if (!event.lastEventId || Number(event.lastEventId) > (run.events.at(-1)?.id ?? -1)) refresh()
  }
  source.onerror = () => {
    if (source === stream && !finished(run.status)) $('notice').textContent = 'Reconnecting…'
  }
}

async function action(submit) {
  const controls = document.querySelectorAll('aside button, aside textarea, aside input, aside select')
  controls.forEach((control) => {
    control.disabled = true
  })
  error()
  try {
    const snapshot = await (await submit()).json()
    if (!run) {
      const hash = new URLSearchParams({ run: snapshot.id })
      if (example) hash.set('example', example)
      history.replaceState(null, '', '#' + hash)
      $('timeline').open = true
    }
    watch(snapshot)
    window.scrollTo(0, 0)
    return snapshot
  } catch (err) {
    error(err.message)
  } finally {
    controls.forEach((control) => {
      control.disabled = false
    })
    updateProvider()
  }
}

$('draft').onsubmit = (event) => {
  event.preventDefault()
  if ($('start').disabled) return
  $('key').value = ''
  const goal = $('goal').value.trim()
  if (!goal || goal.length > 16000) return error('Enter a prompt of up to 16,000 characters.')
  if (!example && $('context').value.trim().length > 32000)
    return error('Use up to 32,000 characters of reference text.')
  action(() =>
    request('/runs', {
      goal,
      ...(example ? { example } : { model: $('model').value || undefined }),
      ...sourceData($(example ? 'source' : 'context').value),
      limits: readLimits($('draft'))
    })
  )
}
$('cancel').onclick = () => action(() => request(pathFor(run.id) + '/cancel', {}))
$('status-call').onclick = async () => {
  const button = $('status-call')
  button.disabled = true
  error()
  try {
    const data = await (await request(pathFor(run.id) + '/voice', {})).json()
    const next = await (await request(pathFor(run.id))).json()
    renderRun(next)
    if (data.url) window.open(data.url, '_blank', 'noopener')
  } catch (err) {
    error(err.message)
  } finally {
    button.disabled = false
  }
}
$('resume').onsubmit = async (event) => {
  event.preventDefault()
  const source = example && needsSource(run)
  const answer = $('answer').value.trim()
  if (!source && answer.length > 16000) return error('Use up to 16,000 characters for your resolution.')
  const resumed = await action(() => {
    const body = { revision: run.revision, limits: readLimits($('resume')) }
    if (source) Object.assign(body, sourceData(answer))
    else if (answer) body.resolution = answer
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
  drafts.clear()
  $('context').value = ''
  $('limits').open = false
  choose(null)
  $('goal').focus()
}
$('guide').onclick = () => {
  const guide = $('guide-content').content.cloneNode(true)
  guide.querySelector('#mode-description').textContent = mode?.live
    ? 'Examples use the live SDK. A connected xAI key applies only to your own prompts.'
    : 'Examples run locally without billing. Your own prompts require an xAI key and can incur charges.'
  showDialog('How Fracta works', guide)
}
$('dismiss').onclick = () => dialog.close()
dialog.onclose = () => {
  selectedTask = null
  $('content').replaceChildren()
}
for (const id of ['custom', ...Object.keys(examples)]) {
  $(id).onclick = () => {
    drafts.set(example, { goal: $('goal').value, source: $('source').value, limits: readLimits($('draft')) })
    choose(id === 'custom' ? null : id)
  }
}
$('reset-draft').onclick = () => {
  drafts.delete(example)
  if (!example) $('context').value = ''
  choose(example)
}
$('import').onclick = () => $('upload-file').click()
$('upload-file').onchange = async (event) => {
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
$('source').onscroll = () => {
  $('lines').scrollTop = $('source').scrollTop
}
function setView(list) {
  $('tree').classList.toggle('outline', list)
  $('list').setAttribute('aria-pressed', list)
  $('diagram').setAttribute('aria-pressed', !list)
}
$('list').onclick = () => setView(true)
$('diagram').onclick = () => setView(false)

async function init() {
  buildLimits('')
  buildLimits('new-')
  choose(example)
  const narrow = matchMedia('(max-width: 740px)')
  setView(narrow.matches)
  narrow.onchange = () => setView(narrow.matches)
  try {
    setMode(await (await request('/mode')).json())
    updateProvider()
    if (params.has('run')) await action(() => request(pathFor(params.get('run'))))
  } catch (err) {
    $('mode').textContent = 'Offline'
    error(err.message + '. Reload to reconnect.')
  }
}
init()
