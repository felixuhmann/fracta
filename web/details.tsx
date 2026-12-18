import { useEffect, useState } from 'react'
import { Download, FileText, ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Status, type Output, type Task } from './tasks'
import type { Snapshot } from './use-run'
import { markdownWithDrawings } from './lib/markdown'

function url(run: Snapshot, file: Output) {
  return '/runs/' + encodeURIComponent(run.id) + '/artifacts/' + encodeURIComponent(file.key)
}

export function DownloadLink({ run, file }: { run: Snapshot; file: Output }) {
  return (
    <Button variant="outline" asChild>
      <a href={url(run, file)} download={file.name}>
        <Download />
        Download {file.name}
      </a>
    </Button>
  )
}

export function Preview({ run, file, close }: { run: Snapshot; file: Output; close: () => void }) {
  const [data, setData] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const response = await fetch(url(run, file), { signal: controller.signal })
      if (!response.ok) throw Error('Preview unavailable')
      const text = await response.text()
      setData(file.name.endsWith('.json') ? JSON.stringify(JSON.parse(text), null, 2) : text)
    }
    load().catch(() => {
      if (!controller.signal.aborted) setError('Could not load preview.')
    })
    return () => controller.abort()
  }, [run.id, file.key])
  return (
    <Dialog title={file.name} onClose={close} wide>
      <div className="preview">
        {error ||
          (data == null ? (
            'Loading…'
          ) : file.name.endsWith('.html') ? (
            <iframe
              title={file.name}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={
                "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'\">" +
                data
              }
            />
          ) : file.name.endsWith('.md') && data.includes('```svg') ? (
            <iframe
              title={file.name}
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={
                '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><style>pre{white-space:pre-wrap;font:14px/1.5 system-ui}svg{max-width:100%;height:auto}</style>' +
                markdownWithDrawings(data)
              }
            />
          ) : (
            <pre>{data}</pre>
          ))}
      </div>
      <DownloadLink run={run} file={file} />
    </Dialog>
  )
}

export function TaskDetails({ task, open }: { task: Task; open: (file: Output) => void }) {
  const { node } = task
  return (
    <div className="stack">
      <p>{task.goal}</p>
      <dl>
        <dt>Status</dt>
        <dd>
          <Status task={task} />
        </dd>
        <dt>Task ID</dt>
        <dd>{task.id}</dd>
        {node?.role && (
          <>
            <dt>Role</dt>
            <dd>{node.role}</dd>
          </>
        )}
        {node && (
          <>
            <dt>Revision</dt>
            <dd>{node.revision}</dd>
          </>
        )}
        {node?.approved != null && (
          <>
            <dt>Review</dt>
            <dd>{node.approved ? 'Approved' : 'Not approved'}</dd>
          </>
        )}
        {!!task.dependencies.length && (
          <>
            <dt>Depends on</dt>
            <dd>{task.dependencies.join(', ')}</dd>
          </>
        )}
        {!node && (
          <>
            <dt>Example output</dt>
            <dd>
              <code>{task.file}</code>
            </dd>
          </>
        )}
      </dl>
      {node?.evidence && (
        <section>
          <h3>Decision</h3>
          <p>{node.evidence}</p>
        </section>
      )}
      {node?.question && (
        <section>
          <h3>Needs input</h3>
          <p>{node.question}</p>
        </section>
      )}
      {!!task.outputs.length && (
        <section>
          <h3>Verified outputs</h3>
          {task.outputs.map((file) => (
            <Button variant="outline" key={file.key} onClick={() => open(file)}>
              <FileText />
              {file.name}
              <ArrowUpRight />
            </Button>
          ))}
        </section>
      )}
    </div>
  )
}

export function Usage({ run }: { run: Snapshot }) {
  return (
    <div className="usage">
      <h3>Session starts</h3>
      <progress aria-label="Session starts used" value={run.starts} max={run.limits.starts} />
      <dl>
        <dt>Used</dt>
        <dd>
          {run.starts} / {run.limits.starts}
        </dd>
        <dt>Reserved</dt>
        <dd>{run.reserved}</dd>
        <dt>Remaining</dt>
        <dd>{run.remaining}</dd>
        <dt>Tokens</dt>
        <dd>{run.tokens.toLocaleString()}</dd>
        <dt>Estimated cost</dt>
        <dd className="cost">{run.cost == null ? 'Unknown' : '$' + run.cost.toFixed(4)}</dd>
      </dl>
    </div>
  )
}

export function Timeline({ run }: { run: Snapshot | null }) {
  return (
    <section className="timeline">
      <h2>Event timeline</h2>
      {!run && <p>Start a run to see planning, review, and worker events here.</p>}
      <ol>
        {run?.events.toReversed().map((event) => (
          <li key={event.id}>
            <time>{new Date(event.time).toLocaleTimeString('en-GB')}</time>
            {event.message}
          </li>
        ))}
      </ol>
    </section>
  )
}
