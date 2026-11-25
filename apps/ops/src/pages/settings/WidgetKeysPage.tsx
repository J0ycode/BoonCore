import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Card, Dialog, ErrorState, Field, Input, LoadingState, Page, ResponsiveTable, StatusBadge } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { formatDateTime } from '../../lib/format.ts'
import { createWidgetKey, fetchWidgetKeys, revokeWidgetKey, widgetKeysKey, widgetUrl, type WidgetKey } from '../../lib/widgetKeys.ts'

const status = (k: WidgetKey) =>
  k.revokedAt ? <StatusBadge status="revoked" tone="critical" /> : <StatusBadge status="active" tone="success" />

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
  }
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded-lg border border-line bg-mist px-2 py-1.5 text-xs break-all select-all">{value}</code>
        <Button size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </div>
  )
}

export function WidgetKeysPage() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [revoking, setRevoking] = useState<WidgetKey | null>(null)
  const keys = useQuery({ queryKey: widgetKeysKey, queryFn: fetchWidgetKeys })
  const create = useMutation({
    mutationFn: createWidgetKey,
    onSuccess: () => {
      setName('')
      queryClient.invalidateQueries({ queryKey: widgetKeysKey })
    },
  })
  const revoke = useMutation({
    mutationFn: revokeWidgetKey,
    onSuccess: () => {
      setRevoking(null)
      queryClient.invalidateQueries({ queryKey: widgetKeysKey })
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) create.mutate(name.trim())
  }

  const subtitle = "Keys for the home-screen sales widgets (Scriptable on iPhone, KWGT on Android). A key can only read today's sales totals. Revoke the key of a lost phone."
  if (keys.isPending) return <Page title="Widget keys"><LoadingState /></Page>
  if (keys.isError) return <Page title="Widget keys"><ErrorState onRetry={() => keys.refetch()} /></Page>
  const created = create.data

  return (
    <Page title="Widget keys" subtitle={subtitle}>
      <Card title="Create widget key">
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <Field label="Name" help="Whose phone it is, e.g. Owner's iPhone." className="min-w-64 flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          </Field>
          <Button type="submit" variant="primary" loading={create.isPending} loadingLabel="Creating…" disabled={!name.trim()}>
            Create widget key
          </Button>
        </form>
        {create.isError && <div className="mt-3"><Banner tone="critical">{errorMessage(create.error)}</Banner></div>}
      </Card>
      {revoke.isError && <Banner tone="critical">{errorMessage(revoke.error)}</Banner>}
      <Card title="Keys" flush>
        <ResponsiveTable<WidgetKey>
          label="Widget keys"
          rows={keys.data.items}
          rowKey={(k) => k.id}
          empty="No widget keys yet."
          columns={[
            { id: 'name', header: 'Name', cell: (k) => k.name },
            { id: 'created', header: 'Created', cell: (k) => `${formatDateTime(k.createdAt)}${k.createdByName ? ` by ${k.createdByName}` : ''}` },
            { id: 'used', header: 'Last used', cell: (k) => (k.lastUsedAt ? formatDateTime(k.lastUsedAt) : 'Never') },
            { id: 'status', header: 'Status', cell: status },
            {
              id: 'actions',
              header: <span className="sr-only">Actions</span>,
              cell: (k) => (k.revokedAt ? null : <Button size="sm" variant="critical" onClick={() => setRevoking(k)}>Revoke</Button>),
            },
          ]}
          card={{
            primary: (k) => k.name,
            secondary: (k) => `Created ${formatDateTime(k.createdAt)} · Last used ${k.lastUsedAt ? formatDateTime(k.lastUsedAt) : 'never'}`,
            trailing: (k) => (k.revokedAt ? status(k) : <Button size="sm" variant="critical" onClick={() => setRevoking(k)}>Revoke</Button>),
          }}
        />
      </Card>

      <Dialog open={!!created} title="Widget key created" onClose={() => create.reset()} dismissible={false}>
        {created && (
          <div className="space-y-4">
            <Banner tone="warning" title="Shown only once">
              Copy it now. It cannot be shown again; if it is lost, revoke it and create a new one. Anyone with the key can see today's sales totals.
            </Banner>
            <CopyRow label="iPhone (Scriptable): paste this key into the widget's Parameter" value={created.token} />
            <p className="text-xs text-muted">
              The script sends it as the header <code>Authorization: Bearer {'<key>'}</code>, never in the link.
            </p>
            <CopyRow label="Android (KWGT): widget link" value={widgetUrl(created.token)} />
            <Banner tone="critical" title="The Android link is a password">
              The key is inside this link. Anyone who has it can see the day's sales totals. Do not share it, message it or screenshot it.
            </Banner>
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => create.reset()}>Done, I have copied it</Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={!!revoking} title="Revoke widget key?" onClose={() => setRevoking(null)}>
        {revoking && (
          <div className="space-y-4">
            <p className="text-sm">The widget using “{revoking.name}” stops working at once. This cannot be undone.</p>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setRevoking(null)}>Cancel</Button>
              <Button variant="critical" loading={revoke.isPending} loadingLabel="Revoking…" onClick={() => revoke.mutate(revoking.id)}>
                Revoke
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </Page>
  )
}
