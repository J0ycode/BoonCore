import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, Card, Checkbox, EmptyState, ErrorState, Field, Input, LoadingState, Page } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import {
  fetchWhatsApp,
  generateVerifyToken,
  saveWhatsApp,
  testWhatsApp,
  whatsappQueryKey,
  type SecretView,
  type TestResult,
  type WhatsAppAdmin,
  type WhatsAppChanges,
} from '../../lib/whatsapp.ts'
import { errorMessage, fieldClass } from '../inventory/shared.tsx'

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
    window.setTimeout(() => setState('idle'), 2500)
  }
  return (
    <>
      <Button size="sm" onClick={() => void copy()} disabled={!text}>
        {state === 'copied' ? 'Copied' : label}
      </Button>
      <span role="status" className="sr-only">{state === 'copied' ? `${label}: copied` : ''}</span>
      {state === 'failed' && <span role="alert" className="text-xs text-critical">Could not copy. Select the text instead.</span>}
    </>
  )
}

/** A secret is never shown: "set, ends 1234" with Replace and Clear. `value` undefined = unchanged, null = clear. */
function SecretField({ label, view, value, onChange }: { label: string; view: SecretView; value: string | null | undefined; onChange: (v: string | null | undefined) => void }) {
  if (view.fromEnv) {
    return (
      <Field label={label} help="Set by an environment variable on the server, which overrides this page.">
        <Input value={view.masked ?? 'set'} readOnly className={fieldClass} />
      </Field>
    )
  }
  if (value !== undefined && value !== null) {
    return (
      <Field label={label} help="Saved encrypted. It is never shown again.">
        <Input type="password" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} className={fieldClass} />
      </Field>
    )
  }
  return (
    <div>
      <p className="block text-sm font-medium">{label}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink/70">{value === null ? 'Will be cleared on save' : view.isSet ? view.masked : 'Not set'}</span>
        <Button size="sm" onClick={() => onChange('')}>{view.isSet ? 'Replace' : 'Set'}</Button>
        {view.isSet && value !== null && <Button size="sm" variant="critical" onClick={() => onChange(null)}>Clear</Button>}
        {value === null && <Button size="sm" variant="plain" onClick={() => onChange(undefined)}>Undo</Button>}
      </div>
    </div>
  )
}

function SettingsForm({ data }: { data: WhatsAppAdmin }) {
  const qc = useQueryClient()
  const s = data.settings
  const [form, setForm] = useState({
    enabled: s.enabled,
    businessNumber: s.businessNumber ?? '',
    phoneNumberId: s.phoneNumberId ?? '',
    wabaId: s.wabaId ?? '',
    verifyToken: s.verifyToken ?? '',
    replyEnabled: s.replyEnabled,
    replyText: s.replyText,
  })
  const [accessToken, setAccessToken] = useState<string | null | undefined>(undefined)
  const [appSecret, setAppSecret] = useState<string | null | undefined>(undefined)
  const save = useMutation({
    mutationFn: saveWhatsApp,
    onSuccess: () => {
      setAccessToken(undefined)
      setAppSecret(undefined)
      return qc.invalidateQueries({ queryKey: whatsappQueryKey })
    },
  })
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const changes: WhatsAppChanges = {
      enabled: form.enabled,
      replyEnabled: form.replyEnabled,
      replyText: form.replyText.trim() || null,
      wabaId: form.wabaId.trim() || null,
    }
    if (form.businessNumber.replace(/\D/g, '') !== (s.businessNumber ?? '')) changes.businessNumber = form.businessNumber.trim() || null
    if (!s.fromEnv.phoneNumberId) changes.phoneNumberId = form.phoneNumberId.trim() || null
    if (!s.fromEnv.verifyToken) changes.verifyToken = form.verifyToken.trim() || null
    if (accessToken !== undefined && accessToken !== '') changes.accessToken = accessToken
    if (accessToken === null) changes.accessToken = null
    if (appSecret !== undefined && appSecret !== '') changes.appSecret = appSecret
    if (appSecret === null) changes.appSecret = null
    save.mutate(changes)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {!s.secretKeySet && (
        <Banner tone="warning" title="WHATSAPP_SECRET_KEY is not set">
          The access token and app secret cannot be saved here. Set them as server environment variables instead.
        </Banner>
      )}
      {s.undecryptable.length > 0 && (
        <Banner tone="critical" title="Stored secrets cannot be read">
          {s.undecryptable.join(', ')}: WHATSAPP_SECRET_KEY is missing or changed. Replace them.
        </Banner>
      )}
      <Checkbox label="WhatsApp login on the website" help="Shows Verify on WhatsApp on the shop login." checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
      <Field label="Business WhatsApp number" help="The number customers message. Also the shop's WhatsApp number.">
        <Input value={form.businessNumber} onChange={(e) => set('businessNumber', e.target.value)} inputMode="tel" className={fieldClass} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Phone number ID" help={s.fromEnv.phoneNumberId ? 'Set by WHATSAPP_PHONE_NUMBER_ID.' : undefined}>
          <Input value={form.phoneNumberId} onChange={(e) => set('phoneNumberId', e.target.value)} readOnly={s.fromEnv.phoneNumberId} inputMode="numeric" className={fieldClass} />
        </Field>
        <Field label="WhatsApp Business Account ID (optional)">
          <Input value={form.wabaId} onChange={(e) => set('wabaId', e.target.value)} inputMode="numeric" className={fieldClass} />
        </Field>
      </div>
      <SecretField label="Access token (permanent System User token)" view={s.accessToken} value={accessToken} onChange={setAccessToken} />
      <SecretField label="App secret" view={s.appSecret} value={appSecret} onChange={setAppSecret} />
      <Field label="Webhook verify token" help={s.fromEnv.verifyToken ? 'Set by WHATSAPP_VERIFY_TOKEN.' : 'Any random text; paste the same into Meta.'}>
        <Input value={form.verifyToken} onChange={(e) => set('verifyToken', e.target.value)} readOnly={s.fromEnv.verifyToken} autoComplete="off" className={fieldClass} />
      </Field>
      {!s.fromEnv.verifyToken && <Button size="sm" onClick={() => set('verifyToken', generateVerifyToken())}>Generate</Button>}
      <Checkbox label="Send a confirmation reply" help="Free text reply inside WhatsApp's 24-hour window. Login never waits for it." checked={form.replyEnabled} onChange={(e) => set('replyEnabled', e.target.checked)} />
      <Field label="Confirmation text">
        <Input value={form.replyText} onChange={(e) => set('replyText', e.target.value)} maxLength={300} disabled={!form.replyEnabled} className={fieldClass} />
      </Field>
      {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
      {save.isSuccess && <Banner tone="success">Saved.</Banner>}
      <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving">Save</Button>
    </form>
  )
}

function StatusCard({ data }: { data: WhatsAppAdmin }) {
  const [result, setResult] = useState<TestResult | null>(null)
  const test = useMutation({ mutationFn: testWhatsApp, onSuccess: setResult })
  const { status, settings } = data
  return (
    <Card title="Status">
      <div className="space-y-3 text-sm">
        <p>
          <span className="font-medium">{status.configured ? 'Configured' : 'Not configured'}</span>
          {' · '}
          {status.loginAvailable ? 'Shown on the shop login' : 'Not shown on the shop login'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink/60">Webhook URL</span>
          <code className="rounded bg-surface px-1 font-mono text-xs">{status.webhookUrl}</code>
          <CopyButton text={status.webhookUrl} label="Copy URL" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink/60">Verify token</span>
          <code className="rounded bg-surface px-1 font-mono text-xs">{settings.verifyToken ?? 'not set'}</code>
          <CopyButton text={settings.verifyToken ?? ''} label="Copy token" />
        </div>
        <p>
          <span className="text-ink/60">Last webhook: </span>
          {status.lastWebhookAt ? formatDateTime(status.lastWebhookAt) : 'never'}
          <span className="text-ink/60"> · Ignored messages: </span>
          {status.ignoredMessages}
        </p>
        <Button onClick={() => test.mutate()} loading={test.isPending} loadingLabel="Testing">Test connection</Button>
        {test.isError && <Banner>{errorMessage(test.error)}</Banner>}
        {result?.ok === true && (
          <Banner tone="success">
            Connected: {result.displayNumber ?? 'number unknown'}
            {result.verifiedName ? ` (${result.verifiedName})` : ''}, quality {result.qualityRating ?? 'unknown'}.
          </Banner>
        )}
        {result?.ok === false && <Banner>{result.error}</Banner>}
      </div>
    </Card>
  )
}

const STATUS_LABEL = {
  pending: 'Pending',
  awaiting_confirm: 'Awaiting confirm',
  verified: 'Verified',
  denied: 'Denied',
  failed: 'Confirm send failed',
  expired: 'Expired',
  mismatch: 'Wrong number',
} as const

function LogCard({ data }: { data: WhatsAppAdmin }) {
  const { counts, log } = data
  return (
    <Card title="Login log" subtitle={`Today ${counts.verifiedToday}/${counts.today} verified · This month ${counts.verifiedMonth}/${counts.month} verified · Kept 30 days`}>
      {log.length === 0 ? (
        <EmptyState heading="No WhatsApp logins yet" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-ink/60">
              <tr>
                <th scope="col" className="py-1 pr-3 font-medium">Phone</th>
                <th scope="col" className="py-1 pr-3 font-medium">Created</th>
                <th scope="col" className="py-1 pr-3 font-medium">Status</th>
                <th scope="col" className="py-1 font-medium">Verified</th>
              </tr>
            </thead>
            <tbody>
              {log.map((row) => (
                <tr key={row.id} className="border-t border-line">
                  <td className="py-1 pr-3 font-mono">{row.phone}</td>
                  <td className="py-1 pr-3">{formatDateTime(row.createdAt)}</td>
                  <td className="py-1 pr-3">{STATUS_LABEL[row.status]}</td>
                  <td className="py-1">{row.verifiedAt ? formatDateTime(row.verifiedAt) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function SetupGuide() {
  return (
    <Card title="Setup guide (Meta)">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>At developers.facebook.com, create an app of type Business.</li>
        <li>Add the WhatsApp product to the app.</li>
        <li>In WhatsApp, API Setup, add and verify the business phone number.</li>
        <li>In Business Settings, Users, System users: add a system user (Admin), assign the app and the WhatsApp account, and generate a permanent token with whatsapp_business_messaging.</li>
        <li>Copy the Phone number ID and the WhatsApp Business Account ID into this page; paste the token here.</li>
        <li>In App settings, Basic: copy the App secret here.</li>
        <li>Generate a verify token here and save.</li>
        <li>In WhatsApp, Configuration, Webhook: paste the webhook URL and verify token, verify, then subscribe to the messages field.</li>
        <li>Press Test connection, then tick WhatsApp login and save.</li>
      </ol>
    </Card>
  )
}

export function WhatsAppPage() {
  const query = useQuery({ queryKey: whatsappQueryKey, queryFn: fetchWhatsApp })
  return (
    <Page title="WhatsApp" narrow>
      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : (
        <div className="space-y-6">
          <StatusCard data={query.data} />
          <Card title="Settings">
            <SettingsForm data={query.data} />
          </Card>
          <LogCard data={query.data} />
          <SetupGuide />
        </div>
      )}
    </Page>
  )
}
