import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Banner, Button, Card, ErrorState, LoadingState, Page, StickyActionBar } from '@boon/ui'
import { formatDateTime, formatPaise, parseRupees } from '../../lib/format.ts'
import { templateLabels } from '../../lib/orders.ts'
import {
  fetchSettings,
  fetchTemplates,
  PLACEHOLDERS,
  saveSettings,
  saveTemplate,
  settingsQueryKey,
  TEMPLATE_MAX_LENGTH,
  templatesQueryKey,
  type MessageTemplate,
  type ShopSettings,
} from '../../lib/settings.ts'
import { errorMessage, fieldClass } from '../inventory/shared.tsx'
import { LaunchCard } from './LaunchForm.tsx'

export function SettingsPage() {
  const settings = useQuery({ queryKey: settingsQueryKey, queryFn: fetchSettings })
  const templates = useQuery({ queryKey: templatesQueryKey, queryFn: fetchTemplates })

  return (
    <Page title="Settings" narrow>
      <Card title="Website launch">
        <LaunchCard />
      </Card>
      <Card title="Store">
        {settings.isPending ? (
          <LoadingState />
        ) : settings.isError ? (
          <ErrorState onRetry={() => settings.refetch()} />
        ) : (
          <StoreForm key={`${settings.data.shopName}|${settings.data.phone}`} settings={settings.data} />
        )}
      </Card>
      <Card title="Checkout">
        {settings.isPending ? (
          <LoadingState />
        ) : settings.isError ? (
          <ErrorState onRetry={() => settings.refetch()} />
        ) : (
          <CheckoutForm
            key={`${settings.data.giftWrapFee}|${settings.data.deliveryDaysMin}|${settings.data.deliveryDaysMax}`}
            settings={settings.data}
          />
        )}
      </Card>
      <Card title="WhatsApp message templates">
        <PlaceholderHelp />
        {templates.isPending ? (
          <LoadingState label="Loading templates…" />
        ) : templates.isError ? (
          <ErrorState onRetry={() => templates.refetch()} />
        ) : (
          <div className="mt-4 space-y-6">
            {templates.data.map((t) => (
              <TemplateEditor key={`${t.key}|${t.updatedAt ?? ''}`} template={t} />
            ))}
          </div>
        )}
      </Card>
    </Page>
  )
}

function StoreForm({ settings }: { settings: ShopSettings }) {
  const ids = { name: useId(), phone: useId() }
  const queryClient = useQueryClient()
  const [shopName, setShopName] = useState(settings.shopName)
  const [phone, setPhone] = useState(settings.phone)
  const save = useMutation({
    mutationFn: () => saveSettings({ shopName: shopName.trim(), phone: phone.trim() }),
    onSuccess: (saved) => queryClient.setQueryData(settingsQueryKey, saved),
  })
  const dirty = shopName.trim() !== settings.shopName || phone.trim() !== settings.phone
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
      {save.isSuccess && !dirty && <Banner tone="success">Store details saved.</Banner>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={ids.name} className="block text-sm font-medium">Store name</label>
          <input id={ids.name} required maxLength={80} value={shopName} onChange={(e) => setShopName(e.target.value)} className={`${fieldClass} mt-1 w-full`} />
        </div>
        <div>
          <label htmlFor={ids.phone} className="block text-sm font-medium">Store phone</label>
          <input id={ids.phone} required type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" className={`${fieldClass} mt-1 w-full`} />
        </div>
      </div>
      <dl className="grid gap-3 rounded-lg bg-mist/60 p-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink/60">Delivery fee</dt>
          <dd className="font-medium">{formatPaise(settings.deliveryFee)}</dd>
        </div>
        <div>
          <dt className="text-ink/60">Free delivery from</dt>
          <dd className="font-medium">{formatPaise(settings.freeDeliveryThreshold)}</dd>
        </div>
        <p className="text-xs text-ink/60 sm:col-span-2">Delivery pricing is set in the server configuration and cannot be changed here.</p>
      </dl>
      <StickyActionBar>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}>Save</Button>
      </StickyActionBar>
    </form>
  )
}

/** Gift wrap price and the delivery estimate customers see at checkout. Store name and phone are sent unchanged. */
function CheckoutForm({ settings }: { settings: ShopSettings }) {
  const ids = { wrap: useId(), min: useId(), max: useId() }
  const queryClient = useQueryClient()
  const [wrap, setWrap] = useState(String(settings.giftWrapFee / 100))
  const [min, setMin] = useState(String(settings.deliveryDaysMin))
  const [max, setMax] = useState(String(settings.deliveryDaysMax))
  const fee = parseRupees(wrap)
  const minDays = /^\d{1,2}$/.test(min) ? Number(min) : null
  const maxDays = /^\d{1,2}$/.test(max) ? Number(max) : null
  const problem =
    fee === null
      ? 'Enter the gift wrap price in rupees (0 for free).'
      : minDays === null || maxDays === null
        ? 'Enter delivery days as whole numbers.'
        : minDays > maxDays
          ? 'The fastest delivery cannot be later than the slowest.'
          : null
  const save = useMutation({
    mutationFn: () =>
      saveSettings({ shopName: settings.shopName, phone: settings.phone, giftWrapFee: fee!, deliveryDaysMin: minDays!, deliveryDaysMax: maxDays! }),
    onSuccess: (saved) => queryClient.setQueryData(settingsQueryKey, saved),
  })
  const dirty = fee !== settings.giftWrapFee || minDays !== settings.deliveryDaysMin || maxDays !== settings.deliveryDaysMax
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!problem) save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
      {dirty && problem && <Banner tone="warning">{problem}</Banner>}
      {save.isSuccess && !dirty && <Banner tone="success">Checkout settings saved.</Banner>}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={ids.wrap} className="block text-sm font-medium">Gift wrap price (₹)</label>
          <input id={ids.wrap} inputMode="decimal" value={wrap} onChange={(e) => setWrap(e.target.value)} className={`${fieldClass} mt-1 w-full`} />
        </div>
        <div>
          <label htmlFor={ids.min} className="block text-sm font-medium">Delivery from (days)</label>
          <input id={ids.min} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} className={`${fieldClass} mt-1 w-full`} />
        </div>
        <div>
          <label htmlFor={ids.max} className="block text-sm font-medium">Delivery up to (days)</label>
          <input id={ids.max} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} className={`${fieldClass} mt-1 w-full`} />
        </div>
      </div>
      <p className="text-xs text-ink/60">The gift wrap price is added to the order total on the server. Checkout shows the delivery dates as an estimate.</p>
      <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty || !!problem}>Save checkout settings</Button>
    </form>
  )
}

function PlaceholderHelp() {
  return (
    <details className="rounded-lg bg-mist/60 p-3 text-sm">
      <summary className="cursor-pointer font-medium">Placeholders you can use</summary>
      <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {PLACEHOLDERS.map((p) => (
          <div key={p.name} className="contents">
            <dt><code className="rounded bg-surface px-1 font-mono text-xs">{`{${p.name}}`}</code></dt>
            <dd className="text-ink/70">{p.help}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function TemplateEditor({ template }: { template: MessageTemplate }) {
  const bodyId = useId()
  const countId = useId()
  const queryClient = useQueryClient()
  const [body, setBody] = useState(template.body)
  const save = useMutation({
    mutationFn: () => saveTemplate(template.key, body.trim()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: templatesQueryKey }),
  })
  const trimmed = body.trim()
  const dirty = trimmed !== template.body
  const tooLong = trimmed.length > TEMPLATE_MAX_LENGTH

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={bodyId} className="text-sm font-medium">{templateLabels[template.key]}</label>
        <span id={countId} className={`text-xs tabular-nums ${tooLong ? 'text-critical' : 'text-ink/60'}`}>
          {trimmed.length} / {TEMPLATE_MAX_LENGTH}
        </span>
      </div>
      <textarea
        id={bodyId}
        rows={4}
        value={body}
        aria-describedby={countId}
        aria-invalid={tooLong || undefined}
        onChange={(e) => setBody(e.target.value)}
        className={`${fieldClass} mt-1 w-full font-mono`}
      />
      {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-ink/60">
          {template.updatedAt ? `Edited ${formatDateTime(template.updatedAt)}${template.updatedBy ? ` by ${template.updatedBy}` : ''}` : 'Default wording'}
        </span>
        <div className="flex gap-2">
          {body !== template.defaultBody && (
            <Button variant="plain" onClick={() => setBody(template.defaultBody)}>Use default</Button>
          )}
          <Button type="submit" loading={save.isPending} disabled={!dirty || !trimmed || tooLong}>Save</Button>
        </div>
      </div>
    </form>
  )
}
