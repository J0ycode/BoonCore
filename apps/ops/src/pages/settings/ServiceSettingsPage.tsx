import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Badge, Banner, Button, Card, Checkbox, ErrorState, Field, Input, LoadingState, Page, Select, StickyActionBar } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import {
  fetchGoogleRedirectUri,
  fetchSettings,
  saveSettings,
  sendTestEmail,
  SETTING_GROUPS,
  settingSummary,
  settingsQueryKey,
  testConnection,
  type ServiceSetting,
  type SettingGroup,
} from '../../lib/credentials.ts'

export function ServiceSettingsPage() {
  const settings = useQuery({ queryKey: settingsQueryKey, queryFn: fetchSettings })
  const [editing, setEditing] = useState<SettingGroup | null>(null)

  return (
    <Page
      title="Service keys & settings"
      subtitle="Payment, email and messaging credentials. Saved values are encrypted on the server and override its environment."
    >
      {settings.isPending ? (
        <LoadingState />
      ) : settings.isError ? (
        <ErrorState onRetry={() => settings.refetch()} />
      ) : (
        SETTING_GROUPS.map((group) => {
          const rows = settings.data.filter((s) => s.group === group.id)
          return editing === group.id ? (
            <GroupForm key={group.id} title={group.title} rows={rows} onDone={() => setEditing(null)} />
          ) : (
            <Card
              key={group.id}
              title={group.title}
              subtitle={group.subtitle}
              actions={<Button onClick={() => setEditing(group.id)} aria-label={`Edit ${group.title}`}>Edit</Button>}
            >
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[minmax(10rem,auto)_1fr]">
                {rows.map((s) => (
                  <div key={s.key} className="contents">
                    <dt className="font-medium">{s.label}</dt>
                    <dd className="break-all text-ink/70">
                      {s.isSet ? settingSummary(s) : <Badge tone="attention">Not set</Badge>}
                    </dd>
                  </div>
                ))}
              </dl>
              {group.test && <ConnectionTest service={group.test} />}
              {group.id === 'smtp' && <SendTestEmail />}
              {group.id === 'google' && <GoogleRedirectUri />}
            </Card>
          )
        })
      )}
    </Page>
  )
}

function ConnectionTest({ service }: { service: 'cashfree' | 'smtp' }) {
  const test = useMutation({ mutationFn: () => testConnection(service) })
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3">
      <Button onClick={() => test.mutate()} loading={test.isPending}>Test connection</Button>
      <p role="status" className="text-sm">
        {test.isError && <span className="text-critical">{errorMessage(test.error)}</span>}
        {test.data && <span className={test.data.ok ? 'text-success' : 'text-critical'}>{test.data.message}</span>}
      </p>
    </div>
  )
}

function SendTestEmail() {
  const [to, setTo] = useState('')
  const send = useMutation({ mutationFn: () => sendTestEmail(to.trim() || undefined) })
  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        send.mutate()
      }}
    >
      <Field label="Send a test email to" help="Empty sends it to your own staff email.">
        <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} autoComplete="email" />
      </Field>
      <Button type="submit" loading={send.isPending}>Send test email</Button>
      <p role="status" className="text-sm">
        {send.isError && <span className="text-critical">{errorMessage(send.error)}</span>}
        {send.data && <span className={send.data.ok ? 'text-success' : 'text-critical'}>{send.data.message}</span>}
      </p>
    </form>
  )
}

function GoogleRedirectUri() {
  const uri = useQuery({ queryKey: [...settingsQueryKey, 'google-redirect'], queryFn: fetchGoogleRedirectUri })
  return (
    <p className="mt-4 border-t border-line pt-3 text-sm">
      Authorised redirect URI to add in Google Cloud Console:{' '}
      {uri.data ? <code className="break-all">{uri.data}</code> : uri.isError ? 'could not load' : 'loading…'}
    </p>
  )
}

/** Secrets start empty (never prefilled); an empty secret field means "keep the current value". */
function GroupForm({ title, rows, onDone }: { title: string; rows: ServiceSetting[]; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((s) => [s.key, s.secret ? '' : (s.value ?? '')])),
  )
  const [clear, setClear] = useState<Record<string, boolean>>({})
  const [password, setPassword] = useState('')

  const changes = (): Record<string, string | null> => {
    const out: Record<string, string | null> = {}
    for (const s of rows) {
      const v = values[s.key].trim()
      if (clear[s.key]) out[s.key] = null
      else if (s.secret ? v !== '' : v !== (s.value ?? '') && v !== '') out[s.key] = v
    }
    return out
  }

  const save = useMutation({
    mutationFn: () => saveSettings(password, changes()),
    onSuccess: (settings) => {
      queryClient.setQueryData(settingsQueryKey, settings)
      onDone()
    },
  })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }))
  const nothingChanged = Object.keys(changes()).length === 0

  return (
    <Card title={`Edit ${title}`}>
      <form onSubmit={onSubmit} className="grid gap-4">
        {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
        <div className="grid gap-4 sm:grid-cols-2">
          {rows.map((s) => (
            <div key={s.key} className="grid gap-1">
              <SettingInput setting={s} value={values[s.key]} disabled={Boolean(clear[s.key])} onChange={(v) => set(s.key, v)} />
              {s.source === 'database' && (
                <Checkbox
                  label={`Remove saved value (use ${s.env} from the server)`}
                  checked={Boolean(clear[s.key])}
                  onChange={(e) => setClear((c) => ({ ...c, [s.key]: e.target.checked }))}
                />
              )}
            </div>
          ))}
        </div>
        <Field label="Your password" help="Required to save credential changes.">
          <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <StickyActionBar>
          <Button onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={nothingChanged}>Save</Button>
        </StickyActionBar>
      </form>
    </Card>
  )
}

const PLACEHOLDERS: Partial<Record<ServiceSetting['kind'], string>> = {
  phone: '10-digit mobile',
  url: 'https://',
  verification: 'Only the content="…" value',
  languages: 'en or en,hi',
}

function SettingInput({ setting: s, value, disabled, onChange }: {
  setting: ServiceSetting
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const help = `${settingSummary(s)}${s.secret ? '. Leave blank to keep it.' : ''}`
  if (s.kind === 'bool' || s.kind === 'cashfreeEnv') {
    const options = s.kind === 'bool' ? [['true', 'On'], ['false', 'Off']] : [['production', 'Production (live)'], ['sandbox', 'Sandbox (test)']]
    return (
      <Field label={s.label} help={settingSummary(s)}>
        <Select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">Not set</option>
          {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </Select>
      </Field>
    )
  }
  return (
    <Field label={s.label} help={help}>
      <Input
        type={s.secret ? 'password' : s.kind === 'port' ? 'number' : s.kind === 'url' ? 'url' : s.kind === 'email' ? 'email' : 'text'}
        autoComplete={s.secret ? 'new-password' : 'off'}
        spellCheck={false}
        placeholder={s.secret ? 'Enter a new value' : PLACEHOLDERS[s.kind]}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  )
}
