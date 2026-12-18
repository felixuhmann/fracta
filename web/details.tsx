import { Progress } from '@/components/ui/progress'
import { lazy, useState } from 'react'
import { AsyncView } from './async-view'
import { useQuery } from '@tanstack/react-query'
import ky from 'ky'
import { Download, FileText, ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from './modal'
import { Status, type Output, type Task } from './tasks'
import type { Snapshot } from './use-run'

const Markdown = lazy(() => import('./lib/markdown'))
function url(run: Snapshot, file: Output) {
  return '/runs/' + encodeURIComponent(run.id) + '/artifacts/' + encodeURIComponent(file.key)
}

export function DownloadLink({ run, file }: { run: Snapshot; file: Output }) {
  return (
    <Button variant="outline" asChild>
      <a href={url(run, file)} download={file.name} aria-label={'Download ' + file.name}>
        <Download />
        <span>
          Download <span className="filename">{file.name}</span>
        </span>
      </a>
    </Button>
  )
}

export function Preview({ run, file, close }: { run: Snapshot; file: Output; close: () => void }) {
  const { data, error } = useQuery({
    queryKey: ['artifact', run.id, file.key],
    queryFn: ({ signal }) => ky.get(url(run, file), { signal, retry: 0 }).text()
  })
  return (
    <Modal title={file.name} onClose={close} wide>
      <div className="preview">
        {error ? (
          'Could not load preview.'
        ) : data == null ? (
          'Loading…'
        ) : (
          <AsyncView name="document">
            <Markdown text={data} />
          </AsyncView>
        )}
      </div>
      <DownloadLink run={run} file={file} />
    </Modal>
  )
}

export function TaskDetails({ task, run }: { task: Task; run?: Snapshot }) {
  const [preview, setPreview] = useState<Output>()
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
        <dt>Revision</dt>
        <dd>{task.revision}</dd>
        {task.approved != null && (
          <>
            <dt>Review</dt>
            <dd>{task.approved ? 'Approved' : 'Not approved'}</dd>
          </>
        )}
        {!!task.dependencies.length && (
          <>
            <dt>Depends on</dt>
            <dd>{task.dependencies.join(', ')}</dd>
          </>
        )}
      </dl>
      {task.evidence && (
        <section>
          <h3>Decision</h3>
          <p>{task.evidence}</p>
        </section>
      )}
      {task.question && (
        <section>
          <h3>Needs input</h3>
          <p>{task.question}</p>
        </section>
      )}
      {!!task.outputs.length && (
        <section>
          <h3>{run ? 'Verified outputs' : 'Recorded outputs'}</h3>
          {task.outputs.map((file) =>
            !run ? (
              <p key={file.key}>{file.name}</p>
            ) : (
              <Button variant="outline" key={file.key} onClick={() => setPreview(file)}>
                <FileText />
                {file.name}
                <ArrowUpRight />
              </Button>
            )
          )}
        </section>
      )}
      {run && preview && <Preview file={preview} run={run} close={() => setPreview(undefined)} />}
    </div>
  )
}

export function Usage({ run }: { run: Snapshot }) {
  return (
    <div className="usage">
      <h3>Session starts</h3>
      <Progress aria-label="Session starts used" value={(100 * run.starts) / run.limits.starts} />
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

export function Timeline({ run }: { run: Snapshot }) {
  return (
    <section className="timeline">
      <h2>Event timeline</h2>

      <ol>
        {run.events
          .filter((event) => !event.progress)
          .reverse()
          .map((event) => (
            <li key={event.id}>
              <time>{new Date(event.time).toLocaleTimeString('en-GB')}</time>
              {event.message}
            </li>
          ))}
      </ol>
    </section>
  )
}
