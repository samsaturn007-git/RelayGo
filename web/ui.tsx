import { useEffect, useRef, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleSlash,
  Clock3,
  CornerUpRight,
  X,
  OctagonAlert,
  ShieldCheck,
  ChevronRight,
  ArrowRightLeft,
  Ban,
  Coins,
  ArrowUpRight,
  SlidersHorizontal,
} from 'lucide-react'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import type { Turn, Summary, Snapshot, Usage } from '../src/model'

export function label(model: string) {
  if (model.startsWith('claude-'))
    return model.replace(
      /^claude-(\w+)-(\d+)(?:-(\d+))?.*$/,
      (_, name, major, minor) =>
        'Claude ' + name[0].toUpperCase() + name.slice(1) + ' ' + major + (minor ? '.' + minor : ''),
    )
  return model.replace(/^gpt-/, 'GPT-').replace(/-mini$/, ' mini')
}
export const number = (n: number) => n.toLocaleString('en-US')
export const dollars = (n: number | null, digits = 4) => (n === null ? '—' : '$' + n.toFixed(digits))
export function sum(t: Turn) {
  return t.primary.cost == null || t.fallback?.cost === null ? null : t.primary.cost + (t.fallback?.cost ?? 0)
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    el.current?.showModal()
  }, [])
  return (
    <dialog
      ref={el}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === el.current) close()
      }}
    >
      <div>
        <header className="dialog-head">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

function Spark({ series, k }: { series: Summary[]; k: keyof Summary }) {
  const data = series.map((b) => b[k])
  const min = Math.min(...data),
    range = Math.max(...data) - min || 1
  const points = data.map((v, i) => [(i * 106) / 23, 31 - ((v - min) / range) * 26])
  let path = 'M0 ' + points[0][1]
  points.slice(1).forEach(([x, y], i) => {
    const [lastX, lastY] = points[i]
    path += ' C ' + (lastX + 2) + ' ' + lastY + ' ' + (x - 2) + ' ' + y + ' ' + x + ' ' + y
  })
  return (
    <svg className="spark" viewBox="0 0 108 40" aria-hidden="true">
      <defs>
        <linearGradient id={k} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".20" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path + ' V40 H0Z'} fill={'url(#' + k + ')'} />
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}
export function Stats({ data }: { data: Snapshot }) {
  const stats = [
    ['count', 'Requests', ArrowRightLeft],
    ['refusals', 'Refusals', Ban],
    ['switched', 'Switches', CornerUpRight],
    ['cost', 'Est. cost', Coins],
  ] as const
  const { unpriced } = data.summary
  return (
    <section className="stats" aria-label="Last 24 hours">
      {stats.map(([key, title, Icon]) => (
        <div
          className={'card metric ' + key}
          key={key}
          title={
            key === 'cost' && unpriced
              ? unpriced + ' requests have incomplete pricing and may only be partially counted.'
              : 'Last 24 hours'
          }
        >
          <div className="metric-label">
            <Icon />
            {title}
          </div>
          <strong>
            {key === 'cost'
              ? dollars(data.summary.cost, 2) + (unpriced ? '*' : '')
              : number(data.summary[key])}
          </strong>
          <Spark k={key} series={data.series} />
        </div>
      ))}
    </section>
  )
}
function Flow({ reverse = false }: { reverse?: boolean }) {
  return (
    <svg
      className={reverse ? 'flow reverse' : 'flow'}
      viewBox="0 0 220 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {[-40, -29, -18, -8, 0, 8, 18, 29, 40].map((d, i) => {
        const path = 'M0 50 C55 50 59 ' + (50 + d) + ' 110 ' + (50 + d) + ' S165 50 220 50'
        return (
          <g key={i}>
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
              strokeWidth={d === 0 ? 1.4 : 1}
              opacity={0.75 - Math.abs(d) * 0.011}
            />
            {i % 3 === 1 && (
              <circle r="2.5" fill="currentColor">
                <animateMotion
                  dur={5 + i / 4 + 's'}
                  begin={-i * 1.3 + 's'}
                  repeatCount="indefinite"
                  path={path}
                />
              </circle>
            )}
          </g>
        )
      })}
    </svg>
  )
}
export function Route({ data, edit }: { data: Snapshot; edit: () => void }) {
  const { policy, primary } = data
  const active = !policy.blocked.includes('anthropic')
  const fallback = policy.blocked.includes('openai')
    ? 'Blocked'
    : !data.ready
      ? 'API key missing'
      : label(policy.order[0] ?? 'Not configured')
  const enabled = active && data.ready && !policy.blocked.includes('openai') && policy.order.length > 0
  return (
    <section className={'route card' + (enabled ? '' : ' paused')}>
      <div className="section-head">
        <h2>Model route</h2>
        <button className="link" onClick={edit}>
          <SlidersHorizontal />
          Edit route
        </button>
      </div>
      <div className="diagram">
        <div className="node">
          <img src={claude} alt="Anthropic" />
          <div>
            <span>Primary</span>
            <strong>{active ? label(primary) : 'Blocked'}</strong>
          </div>
        </div>
        <Flow />
        <div className="gate">
          <ShieldCheck />
          {enabled ? 'Approval required' : 'Failover off'}
        </div>
        <Flow reverse />
        <div className="node">
          <img src={openai} alt="OpenAI" />
          <div>
            <span>Fallback</span>
            <strong>{fallback}</strong>
          </div>
        </div>
      </div>
    </section>
  )
}

function Badge({ outcome }: { outcome: Turn['outcome'] }) {
  const Icon =
    outcome === 'Passed'
      ? CheckCircle2
      : outcome === 'Switched'
        ? ArrowRightLeft
        : outcome === 'Pending' || outcome === 'Expired'
          ? Clock3
          : outcome === 'Declined'
            ? CircleSlash
            : outcome === 'Approved'
              ? Check
              : OctagonAlert
  return (
    <span className={'badge ' + outcome}>
      <Icon />
      {outcome}
    </span>
  )
}
export function Table({ rows, open, more }: { rows: Turn[]; open: (t: Turn) => void; more?: () => void }) {
  return (
    <section className="card activity">
      {more && (
        <div className="section-head">
          <h2>Recent activity</h2>
          <button className="link" onClick={more}>
            View all
            <ArrowUpRight />
          </button>
        </div>
      )}
      {!rows.length ? (
        <div className="empty">
          <ArrowRightLeft />
          <b>No activity found</b>
          <span>{more ? 'Requests will appear here as they arrive.' : 'Try another search or filter.'}</span>
        </div>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Outcome</th>
                <th>Model route</th>
                <th>Detection</th>
                <th>Tokens</th>
                <th>Est. cost</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} onClick={() => open(t)}>
                  <td title={new Date(t.time).toLocaleString()}>
                    {new Date(t.time).toLocaleTimeString('en-GB', { hour12: false })}
                  </td>
                  <td>
                    <Badge outcome={t.outcome} />
                  </td>
                  <td>
                    <span className="models">
                      <img alt="" src={claude} />
                      {label(t.model)}
                      {t.target && (
                        <>
                          <ArrowRight />
                          <img alt="" src={openai} />
                          {label(t.target)}
                        </>
                      )}
                    </span>
                  </td>
                  <td>{t.reason ?? <span className="muted">—</span>}</td>
                  <td>
                    {number(
                      t.primary.input +
                        t.primary.output +
                        (t.fallback?.input ?? 0) +
                        (t.fallback?.output ?? 0),
                    )}
                  </td>
                  <td>{dollars(sum(t))}</td>
                  <td>
                    <button className="icon" aria-label={'View request ' + t.id}>
                      <ChevronRight />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
function Charge({ name, usage }: { name: string; usage: Usage }) {
  return (
    <div className="charge">
      <b>{label(name)}</b>
      <span>
        {number(usage.input)} in · {number(usage.output)} out
      </span>
      <code>{dollars(usage.cost, 6)}</code>
    </div>
  )
}
export function Detail({ turn: t, close }: { turn: Turn; close: () => void }) {
  return (
    <Dialog title="Request details" close={close}>
      <div className="line">
        <Badge outcome={t.outcome} />
        <span>{new Date(t.time).toLocaleString()}</span>
      </div>
      <p>{t.detail || 'Passed through to Claude Code.'}</p>
      <div className="charges">
        <Charge name={t.model} usage={t.primary} />
        {t.target && t.fallback && <Charge name={t.target} usage={t.fallback} />}
      </div>
      <dl>
        <dt>Detection</dt>
        <dd>{t.reason || 'None'}</dd>
        {t.target && (
          <>
            <dt>Approved model</dt>
            <dd>{t.target}</dd>
          </>
        )}
        <dt>Estimated cost</dt>
        <dd>{dollars(sum(t), 6)}</dd>
        <dt>Request ID</dt>
        <dd>
          <code>{t.id}</code>
        </dd>
      </dl>
      <p className="small">
        Estimates use standard token rates. A dash means pricing or usage is unavailable. Request content is
        excluded from the log.
      </p>
    </Dialog>
  )
}
