import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { CheckboxField, TextField } from '../../components/cms/fields.tsx'
import {
  Badge,
  Banner as Notice,
  Button,
  Card,
  DeleteDialog,
  ErrorState,
  Field,
  LoadingState,
  Page,
  PageLayout,
  StatCard,
  StatGrid,
  StickyActionBar,
  Textarea,
} from '@boon/ui'
import {
  couponsQueryKey,
  couponSummary,
  couponToForm,
  deleteCoupon,
  emptyCouponForm,
  fetchCoupon,
  formToInput,
  generateCode,
  saveCoupon,
  statusLabels,
  statusTones,
  type CouponDetail,
  type CouponForm,
} from '../../lib/coupons.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { statusLabels as orderStatusLabels } from '../../lib/orders.ts'

function RadioGroup<T extends string>({ legend, name, value, options, onChange }: {
  legend: string
  name: string
  value: T
  options: { value: T; label: string; children?: ReactNode }[]
  onChange: (v: T) => void
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="mt-2 space-y-2">
        {options.map((o) => (
          <div key={o.value}>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="size-4" />
              {o.label}
            </label>
            {value === o.value && o.children && <div className="mt-1 mb-2 pl-7">{o.children}</div>}
          </div>
        ))}
      </div>
    </fieldset>
  )
}

export function CouponEditPage() {
  const { id } = useParams()
  const couponId = id ? Number(id) : undefined
  const detail = useQuery({ queryKey: [...couponsQueryKey, couponId], queryFn: () => fetchCoupon(couponId!), enabled: couponId !== undefined })

  if (couponId !== undefined && detail.isPending) return <LoadingState label="Loading coupon…" />
  if (couponId !== undefined && detail.isError) {
    return (
      <Page title="Coupon" backTo="/coupons" backLabel="Coupons">
        <ErrorState message="Could not load this coupon." onRetry={() => detail.refetch()} />
      </Page>
    )
  }
  return <CouponFormView key={couponId ?? 'new'} id={couponId} detail={detail.data} initial={detail.data ? couponToForm(detail.data.coupon) : emptyCouponForm()} />
}

function CouponFormView({ id, detail, initial }: { id?: number; detail?: CouponDetail; initial: CouponForm }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const uid = useId()
  const [form, setForm] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)
  const set = <K extends keyof CouponForm>(key: K, value: CouponForm[K]) => {
    setProblem(null)
    setForm((f) => ({ ...f, [key]: value }))
  }
  const parsed = formToInput(form)

  const save = useMutation({
    mutationFn: (input: Parameters<typeof saveCoupon>[1]) => saveCoupon(id, input),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: couponsQueryKey })
      navigate(`/coupons/${c.id}`, { replace: true })
    },
  })
  const [removing, setRemoving] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteCoupon(id!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: couponsQueryKey })
      navigate('/coupons')
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if ('error' in parsed) {
      setProblem(parsed.error)
      return
    }
    setProblem(null)
    save.mutate(parsed.input)
  }
  const error = problem ?? (save.error ?? remove.error)?.message
  const coupon = detail?.coupon
  const used = (coupon?.usedCount ?? 0) > 0 || (detail?.recentOrders.length ?? 0) > 0
  const valueLabel = form.type === 'PERCENT' ? 'Percentage off' : 'Amount off (₹)'

  return (
    <Page
      title={id ? coupon?.code ?? 'Coupon' : 'Create coupon'}
      titleMeta={coupon && <Badge tone={statusTones[coupon.status]}>{statusLabels[coupon.status]}</Badge>}
      backTo="/coupons"
      backLabel="Coupons"
    >
      <form onSubmit={onSubmit} noValidate>
        {error && (
          <div className="mb-4" role="alert">
            <Notice title="Could not save the coupon">{error}</Notice>
          </div>
        )}
        <PageLayout
          main={
            <>
              <Card title="Coupon code">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-48 flex-1">
                    <TextField
                      label="Code"
                      required
                      maxLength={40}
                      placeholder="SUMMER10"
                      hint="Customers enter this at checkout. Letters, numbers, - and _; saved in capitals."
                      value={form.code}
                      onChange={(v) => set('code', v.toUpperCase())}
                    />
                  </div>
                  <Button onClick={() => set('code', generateCode())}>Generate</Button>
                </div>
              </Card>

              <Card title="Discount">
                <div className="space-y-4">
                  <RadioGroup
                    legend="Type"
                    name={`${uid}-type`}
                    value={form.type}
                    onChange={(v) => set('type', v)}
                    options={[
                      { value: 'PERCENT', label: 'Percentage' },
                      { value: 'FLAT', label: 'Fixed amount' },
                      { value: 'FREE_SHIPPING', label: 'Free shipping' },
                    ]}
                  />
                  {form.type === 'FREE_SHIPPING' ? (
                    <p className="text-sm text-ink/70">The delivery fee is waived. Item prices do not change.</p>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <TextField label={valueLabel} required value={form.value} onChange={(v) => set('value', v)} placeholder={form.type === 'PERCENT' ? '10' : '200'} />
                      {form.type === 'PERCENT' && (
                        <TextField label="Maximum discount (₹, optional)" hint="Caps the money taken off" value={form.maxDiscount} onChange={(v) => set('maxDiscount', v)} />
                      )}
                    </div>
                  )}
                </div>
              </Card>

              <Card title="Minimum purchase requirements">
                <RadioGroup
                  legend="Requirement"
                  name={`${uid}-min`}
                  value={form.minRequirement}
                  onChange={(v) => set('minRequirement', v)}
                  options={[
                    { value: 'NONE', label: 'No minimum requirements' },
                    {
                      value: 'SUBTOTAL',
                      label: 'Minimum purchase amount (₹)',
                      children: <TextField label="Minimum amount (₹)" hint="Item total before the discount" value={form.minSubtotal} onChange={(v) => set('minSubtotal', v)} />,
                    },
                    {
                      value: 'QUANTITY',
                      label: 'Minimum quantity of items',
                      children: <TextField label="Minimum items" value={form.minQuantity} onChange={(v) => set('minQuantity', v)} />,
                    },
                  ]}
                />
              </Card>

              <Card title="Customer eligibility">
                <RadioGroup
                  legend="Who can use it"
                  name={`${uid}-who`}
                  value={form.firstOrderOnly ? 'FIRST' : 'ALL'}
                  onChange={(v) => set('firstOrderOnly', v === 'FIRST')}
                  options={[
                    { value: 'ALL', label: 'All customers' },
                    { value: 'FIRST', label: 'First order only (no earlier website order)' },
                  ]}
                />
              </Card>

              <Card title="Maximum uses">
                <div className="space-y-3">
                  <CheckboxField label="Limit how many times this code can be used in total" checked={form.limitTotal} onChange={(v) => set('limitTotal', v)} />
                  {form.limitTotal && (
                    <div className="pl-7">
                      <TextField label="Total uses" value={form.usageLimit} onChange={(v) => set('usageLimit', v)} />
                    </div>
                  )}
                  <CheckboxField label="Limit uses per customer" checked={form.limitPerCustomer} onChange={(v) => set('limitPerCustomer', v)} />
                  {form.limitPerCustomer && (
                    <div className="pl-7">
                      <TextField label="Uses per customer" hint="1 means one use per customer" value={form.perCustomerLimit} onChange={(v) => set('perCustomerLimit', v)} />
                    </div>
                  )}
                </div>
              </Card>

              <Card title="Active dates">
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Start (IST)" type="datetime-local" required value={form.startsAt} onChange={(v) => set('startsAt', v)} />
                  <TextField label="End (IST, optional)" type="datetime-local" hint="Leave empty for no end" value={form.endsAt} onChange={(v) => set('endsAt', v)} />
                </div>
              </Card>

              {detail && <RecentOrders detail={detail} />}
            </>
          }
          aside={
            <>
              <Card title="Summary">
                <div className="space-y-4 text-sm">
                  <p>{'input' in parsed ? couponSummary(parsed.input) : 'Fill in the discount to see a summary.'}</p>
                  <CheckboxField label="Enabled" checked={form.active} onChange={(v) => set('active', v)} />
                  <Field label="Staff note (optional)" help="Never shown to customers">
                    <Textarea rows={3} maxLength={500} value={form.note} onChange={(e) => set('note', e.target.value)} />
                  </Field>
                </div>
              </Card>
              {detail && (
                <Card title="Usage">
                  <StatGrid>
                    <StatCard label="Times used" value={coupon?.usageLimit != null ? `${detail.stats.timesUsed} / ${coupon.usageLimit}` : detail.stats.timesUsed} hint="Paid or awaiting payment" />
                    <StatCard label="Paid orders" value={detail.stats.paidOrders} />
                    <StatCard label="Discount given" value={formatPaise(detail.stats.totalDiscount)} hint={coupon?.type === 'FREE_SHIPPING' ? 'Delivery fees waived are not counted' : undefined} />
                    <StatCard label="Sales" value={formatPaise(detail.stats.totalSales)} />
                  </StatGrid>
                </Card>
              )}
            </>
          }
        />
        <StickyActionBar>
          {id && !used && (
            <>
              <Button variant="critical" loading={remove.isPending} loadingLabel="Deleting…" onClick={() => setRemoving(true)}>
                Delete
              </Button>
              <DeleteDialog
                open={removing}
                onClose={() => setRemoving(false)}
                title="Delete this coupon"
                credentials={false}
                consequences={<p>The code stops working and is removed for good. It has never been used.</p>}
                actionLabel="Delete coupon"
                onConfirm={async () => {
                  await remove.mutateAsync()
                }}
              />
            </>
          )}
          {id && used && <p className="text-sm text-ink/70">Used coupons cannot be deleted. Untick Enabled to stop it.</p>}
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save
          </Button>
        </StickyActionBar>
      </form>
    </Page>
  )
}

function RecentOrders({ detail }: { detail: CouponDetail }) {
  return (
    <Card title="Recent orders">
      {detail.recentOrders.length === 0 ? (
        <p className="text-sm text-ink/70">No orders have used this coupon yet.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {detail.recentOrders.map((o) => (
            <li key={o.orderNo} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <Link to={`/orders/${o.orderNo}`} className="font-medium underline underline-offset-4">{o.orderNo}</Link>
                <span className="block text-xs text-ink/60">{o.shipName} · {formatDateTime(o.createdAt)} · {orderStatusLabels[o.status]}</span>
              </span>
              <span className="text-right">
                {formatPaise(o.total)}
                {o.discount > 0 && <span className="block text-xs text-ink/60">−{formatPaise(o.discount)} off</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
