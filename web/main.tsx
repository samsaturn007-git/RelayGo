import { useEffect, useState, useCallback, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  Activity,
  Workflow,
  FlaskConical,
  Play,
  FolderClosed,
  Clock3,
  Search,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  X,
  Download,
  Plus,
  ShieldCheck,
  Check,
  ArrowRight,
  FileJson,
  AlertCircle,
  ChevronDown,
  Filter,
} from 'lucide-react'
import claudeCode from '@lobehub/icons-static-svg/icons/claudecode-color.svg'
import type { Snapshot, Policy, Prompt, Turn } from '../src/model'
import { Table, Stats, Detail, Dialog, Route, label, number } from './ui'
import './style.css'

const secret = new URLSearchParams(location.hash.slice(1)).get('key')
if (secret) {
  sessionStorage.setItem('relay-key', secret)
  history.replaceState(null, '', location.pathname)
}
const paths = ['Overview', 'Activity log', 'Routing rules'] as const
type Page = (typeof paths)[number]
const current = (): Page =>
  paths.find((p) => p.toLowerCase().replace(' ', '-') === location.hash.slice(1)) ?? 'Overview'
function go(p: Page) {
  location.hash = p.toLowerCase().replace(' ', '-')
}
async function request(path: string, body?: unknown, signal?: AbortSignal) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const key = sessionStorage.getItem('relay-key')
  if (key) headers.Authorization = 'Bearer ' + key
  const res = await fetch('/api/' + path, {
    headers,
    signal,
    method: body ? (path === 'policy' ? 'PUT' : 'POST') : 'GET',
    body: JSON.stringify(body),
  })
  if (!res.ok)
    throw Error(
      res.status === 401
        ? 'Open the private console link printed by RelayGo in your terminal.'
        : ((await res.json().catch(() => null))?.error?.message ?? 'Request failed'),
    )
  return res
}

function Rules({ data, saved }: { data: Snapshot; saved: () => void }) {
  const [p, set] = useState<Policy>(data.policy)
  const [model, edit] = useState('')
  const [error, fail] = useState('')
  const dirty = JSON.stringify(data.policy) !== JSON.stringify(p)
  function move(i: number, step: number) {
    const order = [...p.order]
    const [m] = order.splice(i, 1)
    if (step) order.splice(i + step, 0, m)
    set({ ...p, order })
  }
  function add() {
    const v = model.trim()
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(v) || p.order.includes(v) || p.order.length >= 8) {
      fail('Use a unique OpenAI model ID. The list supports up to eight models.')
      return
    }
    set({ ...p, order: [...p.order, v] })
    edit('')
    fail('')
  }
  async function save() {
    try {
      if (model.trim()) throw Error('Add the model or clear the field first.')
      if (!Number.isInteger(p.expiry) || p.expiry < 15 || p.expiry > 600)
        throw Error('Set expiry to 15–600 whole seconds.')
      await request('policy', p)
      saved()
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <section className="rules card">
      <div className="setting">
        <div>
          <h2>Fallback order</h2>
          <p>
            The first model is selected by default. You can choose any listed OpenAI model before approving a
            turn.
          </p>
        </div>
        <div>
          {p.order.map((id, i) => (
            <div key={id} className="rule">
              <span className="index">{i + 1}</span>
              <code>{id}</code>
              <button
                className="icon"
                aria-label={'Move ' + id + ' up'}
                disabled={!i}
                onClick={() => move(i, -1)}
              >
                <ArrowUp />
              </button>
              <button
                className="icon"
                aria-label={'Move ' + id + ' down'}
                disabled={i === p.order.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </button>
              <button className="icon" aria-label={'Remove ' + id} onClick={() => move(i, 0)}>
                <X />
              </button>
            </div>
          ))}
          <div className="add">
            <input
              aria-label="OpenAI model ID"
              value={model}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add()
              }}
              placeholder="OpenAI model ID"
            />
            <button className="btn" onClick={add}>
              <Plus />
              Add model
            </button>
          </div>
          {!p.order.length && <p>Handoffs are disabled until a model is added.</p>}
        </div>
      </div>
      <div className="setting">
        <div>
          <h2>Blocked providers</h2>
          <p>
            Blocked providers receive no requests from RelayGo for this project. Blocking Anthropic pauses all
            agent requests.
          </p>
        </div>
        <div>
          {(['anthropic', 'openai'] as const).map((v) => (
            <label className="block" key={v}>
              <input
                type="checkbox"
                checked={p.blocked.includes(v)}
                onChange={(e) =>
                  set({
                    ...p,
                    blocked: e.target.checked ? [...p.blocked, v] : p.blocked.filter((x) => x !== v),
                  })
                }
              />
              Block {v === 'anthropic' ? 'Anthropic' : 'OpenAI'}
              <small>{v === 'anthropic' ? 'Primary' : 'Fallback'}</small>
            </label>
          ))}
        </div>
      </div>
      <div className="setting">
        <div>
          <h2>Approval expiry</h2>
          <p>Unanswered requests return the original response. Each transfer requires a new approval.</p>
        </div>
        <label className="expiry">
          <input
            type="number"
            value={p.expiry || ''}
            min={15}
            max={600}
            aria-label="Expiry in seconds"
            onChange={(e) => set({ ...p, expiry: Number(e.target.value) })}
          />{' '}
          seconds
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {data.pending.length > 0 && (
        <p className="error">Saving rules will cancel pending requests for this project.</p>
      )}
      <footer>
        <button className="btn" onClick={() => go('Overview')}>
          Cancel
        </button>
        <button className="btn primary" disabled={!dirty} onClick={save}>
          <Check />
          Save rules
        </button>
      </footer>
    </section>
  )
}

function Review({
  item,
  demo,
  close,
  done,
}: {
  item: Prompt
  demo: boolean
  close: () => void
  done: (message: string) => void
}) {
  const [model, set] = useState(item.choices[0])
  const [preview, show] = useState('')
  const selected = useRef(model)
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  const remaining = Math.max(0, Math.ceil((item.expires - now) / 1000))
  async function reveal() {
    if (preview) {
      show('')
      return
    }
    try {
      const result = await (
        await request('pending/' + item.id + '?model=' + encodeURIComponent(model))
      ).json()
      if (selected.current === model) show(JSON.stringify(result, null, 2))
    } catch (e) {
      fail((e as Error).message)
    }
  }
  async function decide(choice: string | null) {
    wait(true)
    try {
      await request('pending/' + item.id, { model: choice })
      done(choice ? 'Approved for one turn' : 'Declined · Original response kept')
    } catch (e) {
      fail((e as Error).message)
      wait(false)
    }
  }
  return (
    <Dialog title="Review handoff" close={close}>
      <div className="line">
        <span className="flag">
          <AlertCircle />
          {item.reason}
        </span>
        <span>
          <Clock3 />
          Expires in {remaining}s
        </span>
      </div>
      <p>
        {label(item.model)} declined this turn.{' '}
        {demo
          ? 'This simulation uses local fixtures. No data leaves your computer.'
          : 'Approval sends the conversation, code, tool definitions and results to OpenAI. They may contain secrets.'}
      </p>
      <label className="select-label">
        Fallback model
        <select
          value={model}
          onChange={(e) => {
            selected.current = e.target.value
            set(e.target.value)
            show('')
          }}
        >
          {item.choices.map((m) => (
            <option key={m} value={m}>
              OpenAI · {m}
            </option>
          ))}
        </select>
      </label>
      <div className="context">
        <span>
          {item.messages} {item.messages === 1 ? 'message' : 'messages'} · {item.tools}{' '}
          {item.tools === 1 ? 'tool' : 'tools'} · ~{(item.bytes / 1024).toFixed(1)} KB
        </span>
        <button className="link" onClick={reveal}>
          <FileJson />
          {preview ? 'Hide' : 'Preview'} context
        </button>
      </div>
      {preview && <pre tabIndex={0}>{preview}</pre>}
      {error && <p className="error">{error}</p>}
      <footer>
        <button className="btn" disabled={busy || !remaining} onClick={() => decide(null)}>
          Decline
        </button>
        <button className="btn primary" disabled={busy || !remaining} onClick={() => decide(model)}>
          <ShieldCheck />
          Approve once
        </button>
      </footer>
    </Dialog>
  )
}

function App() {
  const [page, setPage] = useState<Page>(current)
  const [data, update] = useState<Snapshot>()
  const [error, fail] = useState('')
  const [query, search] = useState('')
  const [status, filter] = useState('')
  const [offset, move] = useState(0)
  const [detail, inspect] = useState<Turn>()
  const [review, select] = useState('')
  const [toast, notify] = useState('')
  const [running, run] = useState(false)
  const [example, setExample] = useState<{ model: string; text: string }>()
  const [version, refresh] = useState(0)
  const seen = useRef(new Set<string>())
  const overview = page === 'Overview'
  const queryArgs = new URLSearchParams(
    page === 'Activity log' ? { q: query, status, page: String(offset) } : { limit: '6' },
  )
  const params = queryArgs.toString()
  const reload = useCallback(() => refresh((v) => v + 1), [])
  useEffect(() => {
    function changed() {
      setPage(current())
      inspect(undefined)
      select('')
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  useEffect(() => {
    document.title = 'RelayGo · ' + page
    const ctrl = new AbortController()
    let timer: number
    async function poll() {
      try {
        const next: Snapshot = await (await request('status?' + params, undefined, ctrl.signal)).json()
        if (ctrl.signal.aborted) return
        update(next)
        fail('')
        const fresh = next.pending.find((p) => !seen.current.has(p.id))
        seen.current = new Set(next.pending.map((p) => p.id))
        select((id) => (next.pending.some((p) => p.id === id) ? id : (fresh?.id ?? '')))
        if (page === 'Activity log' && offset > 0 && !next.rows.length) move(0)
      } catch (e) {
        if (!ctrl.signal.aborted) fail((e as Error).message)
      }
      if (!ctrl.signal.aborted) timer = window.setTimeout(poll, 1000)
    }
    poll()
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [params, page, version])
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => notify(''), 3600)
      return () => clearTimeout(id)
    }
  }, [toast])
  async function demo() {
    setExample(undefined)
    run(true)
    try {
      const promise = request('demo', {})
      setTimeout(reload, 100)
      const result = await (await promise).text()
      const events = result
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice(6)))
      const stop = events.find((event) => event.type === 'message_delta')?.delta.stop_reason
      if (stop === 'end_turn') {
        const model = events.find((event) => event.type === 'message_start').message.model
        const text = events
          .filter((event) => event.delta?.type === 'text_delta')
          .map((event) => event.delta.text)
          .join('')
        setExample({ model, text })
      } else notify('Simulation ended · Original response kept')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      run(false)
      reload()
    }
  }
  async function download() {
    try {
      const blob = await (await request('activity.csv?' + params)).blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'relay-activity.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch (e) {
      notify((e as Error).message)
    }
  }
  if (!data)
    return (
      <main className="loading">
        <img width="36" src="/relay.svg" />
        {error || 'Connecting to RelayGo…'}
      </main>
    )
  const item = data.pending.find((p) => p.id === review)
  const tabs = [LayoutDashboard, Activity, Workflow]
  return (
    <>
      <header className="top">
        <div className="wrap bar">
          <a className="brand" href="#overview">
            <img src="/relay.svg" alt="" />
            RelayGo
          </a>
          <nav>
            {paths.map((p, i) => {
              const Icon = tabs[i]
              return (
                <a
                  key={p}
                  href={'#' + p.toLowerCase().replace(' ', '-')}
                  aria-current={p === page ? 'page' : undefined}
                >
                  <Icon />
                  {p}
                </a>
              )
            })}
          </nav>
          <div className="indicators">
            <span className={error ? 'offline' : 'online'}>
              <i />
              {error ? 'Disconnected' : 'Proxy online'}
            </span>
            {data.demo && (
              <span className="demo-tag" title="Offline demo · All activity is simulated">
                <FlaskConical />
                Demo mode
              </span>
            )}
          </div>
        </div>
      </header>
      <main className="wrap">
        <section className="page-title">
          <div>
            <h1>{page}</h1>
            <div className="sub">
              <span>
                <FolderClosed />
                {data.project}
              </span>
              <i />
              <span>
                <img alt="" src={claudeCode} />
                Claude Code
              </span>
              {overview && (
                <>
                  <i />
                  <span>
                    <Clock3 />
                    Last 24 hours
                  </span>
                </>
              )}
            </div>
          </div>
          {overview && data.demo && (
            <button className="primary btn" disabled={running} onClick={demo}>
              <Play />
              {running ? 'Simulating…' : 'Simulate refusal'}
            </button>
          )}
          {page === 'Activity log' && (
            <button className="btn" onClick={download}>
              <Download />
              Export CSV
            </button>
          )}
        </section>
        {error && <p className="error">{error}</p>}
        {overview && example && (
          <section className="example card">
            <div className="line">
              <h2>Simulated reply from {label(example.model)}</h2>
              <button
                className="icon"
                aria-label="Dismiss simulated reply"
                onClick={() => setExample(undefined)}
              >
                <X />
              </button>
            </div>
            <pre>{example.text}</pre>
          </section>
        )}
        {data.pending.map((p) => (
          <button className="pending" key={p.id} onClick={() => select(p.id)}>
            <ShieldCheck />
            {label(p.model)} · Review pending handoff <ArrowRight />
          </button>
        ))}
        {overview && (
          <>
            <Stats data={data} />
            <Route data={data} edit={() => go('Routing rules')} />
          </>
        )}
        {page === 'Activity log' && (
          <div className="filters">
            <label>
              <Search />
              <input
                type="search"
                aria-label="Search activity"
                placeholder="Search by model, outcome, or request ID"
                value={query}
                onChange={(e) => {
                  search(e.target.value)
                  move(0)
                }}
              />
            </label>
            <label>
              <Filter />
              <select
                aria-label="Filter by outcome"
                value={status}
                onChange={(e) => {
                  filter(e.target.value)
                  move(0)
                }}
              >
                <option value="">All outcomes</option>
                {[
                  'Refusals',
                  'Passed',
                  'Switched',
                  'Declined',
                  'Expired',
                  'Blocked',
                  'Failed',
                  'Cancelled',
                  'Unavailable',
                  'Unsupported',
                  'Pending',
                  'Approved',
                  'Refused',
                ].map((s) => (
                  <option value={s} key={s}>
                    {s === 'Refusals' ? 'All refusals' : s}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </label>
          </div>
        )}
        {page === 'Routing rules' ? (
          <Rules
            data={data}
            saved={() => {
              notify('Routing rules saved')
              reload()
              go('Overview')
            }}
          />
        ) : (
          <Table
            rows={data.rows}
            open={(t) => {
              if (data.pending.some((p) => p.id === t.id)) select(t.id)
              else inspect(t)
            }}
            more={overview ? () => go('Activity log') : undefined}
          />
        )}
        {page === 'Activity log' && (
          <div className="pages">
            <span>{number(data.total)} requests</span>
            <button
              className="btn"
              disabled={!offset}
              onClick={() => {
                move(offset - 1)
                scrollTo(0, 0)
              }}
            >
              <ChevronLeft />
              Previous
            </button>
            <span>
              {offset + 1} / {Math.max(1, Math.ceil(data.total / 20))}
            </span>
            <button
              className="btn"
              disabled={(offset + 1) * 20 >= data.total}
              onClick={() => {
                move(offset + 1)
                scrollTo(0, 0)
              }}
            >
              Next
              <ChevronRight />
            </button>
          </div>
        )}
        <div className="foot">
          <span>RelayGo · {location.host}</span>
          <span>
            {data.demo ? 'Simulated data · No external requests' : 'Local logs · Request content excluded'}
          </span>
        </div>
      </main>
      {item ? (
        <Review
          key={item.id}
          item={item}
          demo={data.demo}
          close={() => select('')}
          done={(msg) => {
            select('')
            notify(msg)
            reload()
          }}
        />
      ) : detail ? (
        <Detail turn={detail} close={() => inspect(undefined)} />
      ) : null}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
