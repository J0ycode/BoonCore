import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Field, Input, LoadingState, Select, Tabs, Toolbar } from '@boon/ui'
import { Thumb } from '../../components/Thumb.tsx'
import { Markdown } from '../../lib/markdown.tsx'
import {
  assetDownloadHref,
  captionText,
  channelLabels,
  channels,
  fetchItems,
  formatDay,
  groupByDay,
  istToday,
  itemStatuses,
  itemStatusLabels,
  itemStatusTones,
  itemTypes,
  markItemPosted,
  marketingKeys,
  typeLabels,
  type Channel,
  type Item,
  type ItemFilters,
  type ItemStatus,
  type ItemType,
} from '../../lib/marketing.ts'
import { nextParams } from '../inventory/shared.tsx'

const pick = <T extends string>(list: readonly T[], v: string | null) => (list.includes(v as T) ? (v as T) : undefined)
const ymd = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)

/** Copies text and says so for a moment; a phone without clipboard access is told to select the text instead. */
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
      <Button size="sm" variant="primary" onClick={() => void copy()} disabled={!text}>
        {state === 'copied' ? 'Copied' : label}
      </Button>
      <span role="status" className="sr-only">
        {state === 'copied' ? `${label}: copied` : ''}
      </span>
      {state === 'failed' && (
        <span role="alert" className="text-xs text-critical">
          Could not copy. Press and hold the text to copy it.
        </span>
      )}
    </>
  )
}

function ItemCard({ item }: { item: Item }) {
  const qc = useQueryClient()
  const posted = useMutation({
    mutationFn: () => markItemPosted(item.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: marketingKeys.all }),
  })
  const caption = captionText(item.body, item.hashtags)
  const captionMl = item.bodyMl ? captionText(item.bodyMl, item.hashtags) : ''

  return (
    <article className="rounded-lg border border-line bg-surface p-4" aria-labelledby={`mk-item-${item.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`mk-item-${item.id}`} className="font-medium">
            <Link to={`/marketing/items/${item.id}`} className="hover:underline focus-visible:underline">
              {item.title}
            </Link>
          </h3>
          <p className="text-xs text-ink/60">
            {typeLabels[item.type]}
            {item.channels.length > 0 && ` · ${item.channels.map((c) => channelLabels[c]).join(', ')}`}
          </p>
        </div>
        <Badge tone={itemStatusTones[item.status]}>{itemStatusLabels[item.status]}</Badge>
      </div>

      {item.body.trim() && <Markdown source={item.body} className="mt-3 text-sm break-words" />}
      {item.bodyMl && (
        <div className="mt-3 rounded-lg bg-mist/50 p-3">
          <p className="text-xs font-medium text-ink/60">Malayalam</p>
          <div lang="ml">
            <Markdown source={item.bodyMl} className="text-sm break-words" />
          </div>
        </div>
      )}
      {item.hashtags && <p className="mt-2 text-sm break-words text-info">{item.hashtags}</p>}

      {item.assets.length > 0 && (
        <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Images">
          {item.assets.map((a, i) => (
            <li key={a.id} className="space-y-1">
              <Thumb url={a.url} alt={`Image ${i + 1} for ${item.title}`} loading="lazy" className="aspect-square w-full rounded-lg object-cover ring-1 ring-line" />
              <a href={assetDownloadHref(a.id)} download={a.fileName} className="block text-center text-sm font-medium text-info underline-offset-2 hover:underline focus-visible:underline">
                Download image<span className="sr-only"> {i + 1}</span>
              </a>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {item.type !== 'PLAN' && <CopyButton text={caption} label="Copy caption" />}
        {captionMl && <CopyButton text={captionMl} label="Copy Malayalam" />}
        {item.status !== 'POSTED' && (
          <Button size="sm" loading={posted.isPending} loadingLabel="Saving…" onClick={() => posted.mutate()}>
            Mark posted
          </Button>
        )}
        <ButtonLink size="sm" variant="plain" to={`/marketing/items/${item.id}`}>
          Edit
        </ButtonLink>
        {posted.isError && (
          <span role="alert" className="text-xs text-critical">
            {posted.error.message}
          </span>
        )}
      </div>
    </article>
  )
}

/**
 * Items as a day-by-day agenda (IST) with type tabs and channel, status and date filters kept in the URL.
 * `campaignId` limits it to one campaign, or to items outside any campaign with "none".
 */
export function Agenda({ campaignId, newItemHref }: { campaignId: number | 'none'; newItemHref: string }) {
  const [params, setParams] = useSearchParams()
  const type = pick(itemTypes, params.get('type'))
  const filters: ItemFilters = {
    campaignId,
    type,
    channel: pick(channels, params.get('channel')),
    status: pick(itemStatuses, params.get('status')),
    from: ymd(params.get('from')),
    to: ymd(params.get('to')),
  }
  const list = useQuery({ queryKey: [...marketingKeys.items, filters], queryFn: () => fetchItems(filters), placeholderData: keepPreviousData })
  const set = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes), { replace: true })
  const active = [filters.channel, filters.status, filters.from, filters.to].filter(Boolean).length
  const today = istToday()
  const items = list.data

  return (
    <div className="space-y-4">
      <Card flush>
        <Tabs<ItemType | 'all'>
          label="Item type"
          value={type ?? 'all'}
          onChange={(t) => set({ type: t === 'all' ? undefined : t })}
          items={[{ id: 'all', label: 'All' }, ...itemTypes.map((t) => ({ id: t, label: typeLabels[t] }))]}
        />
        <div className="p-3">
          <Toolbar
            activeFilters={active}
            onClearFilters={() => set({ channel: undefined, status: undefined, from: undefined, to: undefined })}
            actions={<ButtonLink to={newItemHref} variant="primary">Add item</ButtonLink>}
            filters={
              <>
                <Field label="Channel">
                  <Select value={filters.channel ?? ''} onChange={(e) => set({ channel: (e.target.value as Channel) || undefined })}>
                    <option value="">All channels</option>
                    {channels.map((c) => (
                      <option key={c} value={c}>{channelLabels[c]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Status">
                  <Select value={filters.status ?? ''} onChange={(e) => set({ status: (e.target.value as ItemStatus) || undefined })}>
                    <option value="">All statuses</option>
                    {itemStatuses.map((s) => (
                      <option key={s} value={s}>{itemStatusLabels[s]}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="From">
                  <Input type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
                </Field>
                <Field label="To">
                  <Input type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
                </Field>
              </>
            }
          />
        </div>
      </Card>

      {list.isError && !items ? (
        <Card>
          <ErrorState onRetry={() => list.refetch()} />
        </Card>
      ) : !items ? (
        <LoadingState label="Loading items…" />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState heading={type || active ? 'No items match' : 'No items yet'} icon="calendar" action={<ButtonLink to={newItemHref}>Add item</ButtonLink>}>
            {type || active ? 'Try another tab or clear the filters.' : 'Add a plan, a video script or a post caption.'}
          </EmptyState>
        </Card>
      ) : (
        <ol className={`space-y-6 ${list.isPlaceholderData ? 'opacity-60' : ''}`} aria-label="Agenda">
          {groupByDay(items).map((g) => (
            <li key={g.day ?? 'undated'}>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                {g.day ? formatDay(g.day) : 'No date'}
                {g.day === today && <Badge tone="new">Today</Badge>}
              </h2>
              <div className="space-y-3">
                {g.items.map((item) => (
                  <ItemCard key={item.id} item={item} />
                ))}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
