import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Banner, Button, Card, Checkbox, Dialog, EmptyState, ErrorState, Field, Input, LoadingState, Page, ResponsiveTable, StatCard, StatGrid, StatusBadge } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { fetchReleases, isActiveRollback, notesForRelease, notesGroups, releasesKey, requestRollback, type Release, type Rollback } from '../../lib/releases.ts'

const ist = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const formatIst = (iso: string | null) => (iso ? `${ist.format(new Date(iso))} IST` : '—')

const ROLLBACK_BADGE: Record<Rollback['status'], { status: string; label: string }> = {
  PENDING: { status: 'pending', label: 'Pending' },
  RUNNING: { status: 'processing', label: 'Running' },
  DONE: { status: 'completed', label: 'Done' },
  FAILED: { status: 'failed', label: 'Failed' },
}
const RollbackBadge = ({ r }: { r: Rollback }) => <StatusBadge {...ROLLBACK_BADGE[r.status]} />

const COLLAPSED_BULLETS = 3

/** Release notes: "### " groups of bullets, collapsed to the first few bullets with a "Show all" toggle. */
function ReleaseNotes({ markdown }: { markdown: string | null }) {
  const [expanded, setExpanded] = useState(false)
  if (!markdown) return <p className="text-sm text-ink/60">No notes</p>
  const groups = notesGroups(markdown)
  const total = groups.reduce((n, g) => n + g.bullets.length, 0)
  let budget = expanded ? Infinity : COLLAPSED_BULLETS
  const shown = groups.flatMap((g) => {
    if (budget <= 0) return []
    const bullets = g.bullets.slice(0, budget)
    budget -= bullets.length
    return [{ ...g, bullets }]
  })
  return (
    <div className="grid gap-2 text-sm">
      {shown.map((g, i) => (
        <div key={`${i}-${g.heading ?? ''}`}>
          {g.heading && <h3 className="text-xs font-semibold uppercase text-ink/60">{g.heading}</h3>}
          {g.text.map((t) => <p key={t} className="break-words">{t}</p>)}
          {g.bullets.length > 0 && (
            <ul className="mt-1 grid list-disc gap-1 pl-5">
              {g.bullets.map((b) => <li key={b} className="break-words">{b}</li>)}
            </ul>
          )}
        </div>
      ))}
      {total > COLLAPSED_BULLETS && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="justify-self-start rounded text-sm font-medium text-ink/70 underline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {expanded ? 'Show less' : `Show all (${total})`}
        </button>
      )}
    </div>
  )
}

export function ReleasesPage() {
  const queryClient = useQueryClient()
  const [target, setTarget] = useState<Release | null>(null)
  const data = useQuery({
    queryKey: releasesKey,
    queryFn: fetchReleases,
    // Follows a rollback until the server-side watcher finishes it.
    refetchInterval: (q) => (q.state.data?.rollbacks.some(isActiveRollback) ? 5_000 : false),
  })

  const title = 'Releases'
  if (data.isPending) return <Page title={title}><LoadingState /></Page>
  if (data.isError) return <Page title={title}><ErrorState message={errorMessage(data.error)} onRetry={() => data.refetch()} /></Page>
  const { configured, current, releases, rollbacks } = data.data
  const live = releases.find((r) => r.isCurrent)
  const active = rollbacks.find(isActiveRollback)
  const latest = rollbacks[0]

  return (
    <Page title={title} subtitle="Every deploy from deploy/push.sh, newest first (the last 10). Roll back puts an earlier release's code back live; the database is never rolled back.">
      {!configured && (
        <Banner tone="warning" title="No release recorded yet">
          The release log appears on the server after the next deploy with deploy/push.sh.
        </Banner>
      )}
      {active && (
        <Banner tone="info" title={`Rollback to ${active.targetSha.slice(0, 7)}: ${ROLLBACK_BADGE[active.status].label.toLowerCase()}`}>
          {active.status === 'PENDING'
            ? 'Waiting for the server to pick it up (within a minute). This page updates by itself.'
            : 'The server is switching the images and restarting. This page updates by itself.'}
        </Banner>
      )}
      {!active && latest?.finishedAt && Date.now() - new Date(latest.finishedAt).getTime() < 15 * 60_000 && (
        <Banner tone={latest.status === 'DONE' ? 'success' : 'critical'} title={`Rollback to ${latest.targetSha.slice(0, 7)} ${latest.status === 'DONE' ? 'done' : 'failed'}`}>
          {latest.detail}
        </Banner>
      )}

      <StatGrid>
        <StatCard
          label="Live version"
          value={current.version ?? current.shortSha ?? 'Unknown'}
          hint={current.sha ? (current.version ? `Commit ${current.shortSha}` : undefined) : 'This build was not deployed by push.sh'}
        />
        <StatCard label="Deployed" value={live ? formatIst(live.deployedAt) : '—'} hint={live ? `by ${live.deployedBy}` : undefined} />
        <StatCard label="Commit" value={live?.subject ?? '—'} />
        <StatCard label="Migrations" value={live ? live.migrations.length : '—'} hint={live?.migrations.at(-1)} />
      </StatGrid>

      <Card title={`What's new in the live version${current.version ? ` (${current.version})` : ''}`}>
        <ReleaseNotes markdown={notesForRelease(current.version, live?.notes)} />
      </Card>

      <Card title="Release history">
        {releases.length === 0 ? (
          <EmptyState heading="No releases yet" icon="history">Releases are listed here from the next deploy on.</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {releases.map((r) => (
              <li key={r.sha} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {r.version && <span className="font-semibold">{r.version}</span>}
                      <code>{r.shortSha}</code>
                      {r.isCurrent && <Badge tone="success">Live</Badge>}
                      {r.dirty && <Badge tone="warning">Uncommitted changes</Badge>}
                      <span className="break-words">{r.subject}</span>
                    </p>
                    <p className="text-xs text-ink/60">
                      {formatIst(r.deployedAt)} · by {r.deployedBy} · {r.commits.length} commit{r.commits.length === 1 ? '' : 's'} · {r.migrations.length} migrations
                    </p>
                  </div>
                  {!r.isCurrent && (
                    <Button size="sm" onClick={() => setTarget(r)} disabled={Boolean(active)}>
                      Roll back to this
                    </Button>
                  )}
                </div>
                <div className="mt-2">
                  <ReleaseNotes markdown={notesForRelease(r.version, r.notes)} />
                </div>
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer rounded text-ink/70 focus-visible:outline-2 focus-visible:outline-offset-2">Technical details</summary>
                  <div className="mt-2 grid gap-3">
                    <p className="text-xs break-all text-ink/60">Full sha: <code>{r.sha}</code></p>
                    <div>
                      <h3 className="text-xs font-semibold uppercase text-ink/60">Commits in this release</h3>
                      {r.commits.length === 0 ? (
                        <p className="text-ink/60">None recorded.</p>
                      ) : (
                        <ul className="mt-1 grid gap-1">
                          {r.commits.map((c) => (
                            <li key={c.sha}>
                              <code>{c.sha.slice(0, 7)}</code> {c.subject} <span className="text-xs text-ink/60">({c.author}, {formatIst(c.date)})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xs font-semibold uppercase text-ink/60">Migrations ({r.migrations.length})</h3>
                      <ul className="mt-1 grid max-h-48 gap-0.5 overflow-y-auto text-xs">
                        {r.migrations.map((m) => <li key={m}><code>{m}</code></li>)}
                      </ul>
                    </div>
                    {!r.isCurrent && r.migrationsNewerThanRelease.length > 0 && (
                      <p className="text-xs text-warning">
                        {r.migrationsNewerThanRelease.length} migration{r.migrationsNewerThanRelease.length === 1 ? '' : 's'} in the database are newer than this release.
                      </p>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Rollback requests" flush>
        <ResponsiveTable<Rollback>
          label="Rollback requests"
          rows={rollbacks}
          rowKey={(r) => r.id}
          empty="No rollback has been requested."
          columns={[
            { id: 'at', header: 'Requested', cell: (r) => formatIst(r.createdAt) },
            { id: 'target', header: 'To', cell: (r) => <code>{r.targetSha.slice(0, 7)}</code> },
            { id: 'from', header: 'From', cell: (r) => (r.fromSha ? <code>{r.fromSha.slice(0, 7)}</code> : '—') },
            { id: 'by', header: 'By', cell: (r) => r.requestedByName },
            { id: 'status', header: 'Status', cell: (r) => <RollbackBadge r={r} /> },
            { id: 'detail', header: 'Detail', cell: (r) => r.detail ?? '' },
          ]}
          card={{
            primary: (r) => `To ${r.targetSha.slice(0, 7)} · ${formatIst(r.createdAt)}`,
            secondary: (r) => `${r.requestedByName}${r.detail ? ` · ${r.detail}` : ''}`,
            trailing: (r) => <RollbackBadge r={r} />,
          }}
        />
      </Card>

      {target && (
        <RollbackDialog
          release={target}
          onClose={() => setTarget(null)}
          onRequested={() => {
            setTarget(null)
            void queryClient.invalidateQueries({ queryKey: releasesKey })
          }}
        />
      )}
    </Page>
  )
}

function RollbackDialog({ release, onClose, onRequested }: { release: Release; onClose: () => void; onRequested: () => void }) {
  const [password, setPassword] = useState('')
  const [understood, setUnderstood] = useState(false)
  const submit = useMutation({ mutationFn: () => requestRollback(release.sha, password), onSuccess: onRequested })
  const newer = release.migrationsNewerThanRelease

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    submit.mutate()
  }

  return (
    <Dialog open title={`Roll back to ${release.version ?? release.shortSha}`} onClose={onClose} dismissible={!submit.isPending}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <p className="text-sm">
          The website, admin, store, POS and ops apps and the API go back to <strong>{release.subject}</strong>, deployed {formatIst(release.deployedAt)}. The
          server does it within a minute; the sites restart for a few seconds.
        </p>
        <Banner tone="warning" title="The database is not rolled back">
          {newer.length === 0
            ? 'No migration has been added since this release.'
            : `These ${newer.length} migration${newer.length === 1 ? '' : 's'} stay applied, and the older code runs on top of them. Do not roll back if any of them drops or renames something this release still uses.`}
        </Banner>
        {newer.length > 0 && (
          <ul className="grid max-h-40 gap-0.5 overflow-y-auto text-xs">
            {newer.map((m) => <li key={m}><code>{m}</code></li>)}
          </ul>
        )}
        <Field label="Your password">
          <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Checkbox
          required
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
          label="I understand the database is not rolled back"
        />
        {submit.isError && <Banner tone="critical">{errorMessage(submit.error)}</Banner>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={submit.isPending}>Cancel</Button>
          <Button type="submit" variant="primary" loading={submit.isPending} loadingLabel="Requesting…" disabled={!understood || !password}>
            Roll back
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
