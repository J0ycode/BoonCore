import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Banner, Button, Card, EmptyState, ErrorState, Field, Input, LoadingState, Page, StickyActionBar, Textarea } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import {
  createVaultEntry,
  deleteVaultEntry,
  fetchVault,
  rekeyVault,
  setupVault,
  updateVaultEntry,
  vaultQueryKey,
  type VaultData,
  type VaultMeta,
} from '../../lib/credentials.ts'
import {
  checkVerifier,
  deriveVaultKey,
  makeVerifier,
  newSalt,
  openEntry,
  sealEntry,
  VAULT_ITERATIONS,
  type VaultFields,
} from '../../lib/vaultCrypto.ts'

const IDLE_LOCK_MS = 5 * 60_000
const CLIPBOARD_CLEAR_MS = 30_000
const MIN_PASSPHRASE = 12
const emptyFields: VaultFields = { title: '', url: '', username: '', password: '', notes: '' }

type Unlocked = { key: CryptoKey; entries: { id: number; fields: VaultFields }[] }

const shared = 'One vault is shared by every owner and developer of the business. Anyone with the passphrase sees every entry.'

export function VaultPage() {
  const vault = useQuery({ queryKey: vaultQueryKey, queryFn: fetchVault })
  const [unlocked, setUnlocked] = useState<Unlocked | null>(null)
  const lock = () => setUnlocked(null)

  // Auto-lock after 5 minutes without input, and whenever the tab is hidden.
  useEffect(() => {
    if (!unlocked) return
    let timer = window.setTimeout(lock, IDLE_LOCK_MS)
    const activity = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(lock, IDLE_LOCK_MS)
    }
    const hidden = () => {
      if (document.visibilityState === 'hidden') lock()
    }
    const events = ['pointerdown', 'keydown', 'scroll'] as const
    events.forEach((e) => window.addEventListener(e, activity, { passive: true }))
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.clearTimeout(timer)
      events.forEach((e) => window.removeEventListener(e, activity))
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [unlocked])

  return (
    <Page
      title="Hosting vault"
      subtitle="Logins for hosting, Cloudflare, the domain and other services. Encrypted in this browser; the server cannot read them."
      primaryAction={unlocked ? <Button onClick={lock}>Lock</Button> : undefined}
    >
      <Banner tone="info">{shared}</Banner>
      {vault.isPending ? (
        <LoadingState />
      ) : vault.isError ? (
        <ErrorState onRetry={() => vault.refetch()} />
      ) : !vault.data.vault ? (
        <SetupForm />
      ) : !unlocked ? (
        <UnlockForm data={vault.data} meta={vault.data.vault} onUnlock={setUnlocked} />
      ) : (
        <UnlockedVault meta={vault.data.vault} state={unlocked} onChange={setUnlocked} />
      )}
    </Page>
  )
}

async function decryptAll(key: CryptoKey, data: VaultData) {
  return Promise.all(data.entries.map(async (e) => ({ id: e.id, fields: await openEntry(key, e) })))
}

function SetupForm() {
  const queryClient = useQueryClient()
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [understood, setUnderstood] = useState(false)
  const setup = useMutation({
    mutationFn: async () => {
      const salt = newSalt()
      const key = await deriveVaultKey(passphrase, salt, VAULT_ITERATIONS)
      return setupVault({ salt, iterations: VAULT_ITERATIONS, verifier: await makeVerifier(key) })
    },
    onSuccess: (data) => queryClient.setQueryData(vaultQueryKey, data),
  })
  const mismatch = confirm !== '' && confirm !== passphrase
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!mismatch && understood) setup.mutate()
  }
  return (
    <Card title="Set up the vault">
      <form onSubmit={onSubmit} className="grid max-w-md gap-4">
        <Banner tone="warning">
          A forgotten passphrase cannot be recovered or reset by anyone, including the developer. Every entry would be lost.
          Store it somewhere safe, separate from your login password.
        </Banner>
        {setup.isError && <Banner>{errorMessage(setup.error)}</Banner>}
        <Field label="Vault passphrase" help={`At least ${MIN_PASSPHRASE} characters. A few unrelated words work well.`}>
          <Input type="password" required minLength={MIN_PASSPHRASE} autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
        </Field>
        <Field label="Confirm passphrase" error={mismatch ? 'The passphrases do not match.' : undefined}>
          <Input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" required checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-1" />
          I understand the passphrase cannot be recovered.
        </label>
        <div>
          <Button type="submit" variant="primary" loading={setup.isPending} loadingLabel="Creating vault…">Create vault</Button>
        </div>
      </form>
    </Card>
  )
}

function UnlockForm({ data, meta, onUnlock }: { data: VaultData; meta: VaultMeta; onUnlock: (u: Unlocked) => void }) {
  const [passphrase, setPassphrase] = useState('')
  const unlock = useMutation({
    mutationFn: async () => {
      const key = await deriveVaultKey(passphrase, meta.salt, meta.iterations)
      if (!(await checkVerifier(key, meta.verifier))) throw new Error('wrong')
      return { key, entries: await decryptAll(key, data) }
    },
    onSuccess: (u) => {
      setPassphrase('')
      onUnlock(u)
    },
  })
  return (
    <Card title="Unlock the vault">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          unlock.mutate()
        }}
        className="grid max-w-md gap-4"
      >
        {unlock.isError && <Banner>That passphrase is not right.</Banner>}
        <Field label="Vault passphrase" help="It locks again after 5 minutes idle or when you leave this tab.">
          <Input type="password" required autoComplete="current-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
        </Field>
        <div>
          <Button type="submit" variant="primary" loading={unlock.isPending} loadingLabel="Unlocking…">Unlock</Button>
        </div>
      </form>
    </Card>
  )
}

function UnlockedVault({ meta, state, onChange }: { meta: VaultMeta; state: Unlocked; onChange: (u: Unlocked) => void }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [rekeying, setRekeying] = useState(false)
  const refresh = () => queryClient.invalidateQueries({ queryKey: vaultQueryKey })

  const save = useMutation({
    mutationFn: async ({ id, fields }: { id: number | 'new'; fields: VaultFields }) => {
      const blob = await sealEntry(state.key, fields)
      const saved = id === 'new' ? await createVaultEntry(blob) : await updateVaultEntry(id, blob)
      return { id: saved.id, fields }
    },
    onSuccess: (entry) => {
      const others = state.entries.filter((e) => e.id !== entry.id)
      onChange({ ...state, entries: [...others, entry].sort((a, b) => a.id - b.id) })
      setEditing(null)
      refresh()
    },
  })
  const remove = useMutation({
    mutationFn: (id: number) => deleteVaultEntry(id),
    onSuccess: (_d, id) => {
      onChange({ ...state, entries: state.entries.filter((e) => e.id !== id) })
      refresh()
    },
  })

  const current = typeof editing === 'number' ? state.entries.find((e) => e.id === editing)?.fields : emptyFields
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => setEditing('new')}>Add login</Button>
        <Button onClick={() => setRekeying(true)}>Change passphrase</Button>
      </div>
      {rekeying && <RekeyForm meta={meta} state={state} onDone={(u) => { if (u) onChange(u); setRekeying(false) }} />}
      {editing !== null && current && (
        <EntryForm
          key={editing}
          initial={current}
          saving={save.isPending}
          error={save.isError ? errorMessage(save.error) : null}
          onSave={(fields) => save.mutate({ id: editing, fields })}
          onCancel={() => setEditing(null)}
        />
      )}
      {remove.isError && <Banner>{errorMessage(remove.error)}</Banner>}
      {state.entries.length === 0 ? (
        <EmptyState heading="No logins yet" />
      ) : (
        <ul className="grid gap-3">
          {[...state.entries]
            .sort((a, b) => a.fields.title.localeCompare(b.fields.title))
            .map((e) => (
              <EntryCard
                key={e.id}
                fields={e.fields}
                onEdit={() => setEditing(e.id)}
                onDelete={() => {
                  if (window.confirm(`Delete "${e.fields.title}" from the vault?`)) remove.mutate(e.id)
                }}
              />
            ))}
        </ul>
      )}
    </>
  )
}

function EntryCard({ fields, onEdit, onDelete }: { fields: VaultFields; onEdit: () => void; onDelete: () => void }) {
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState('')
  const clearTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(clearTimer.current), [])

  // Best effort: browsers may refuse to clear the clipboard when the page is not focused.
  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(`${label} copied. The clipboard clears in 30 seconds.`)
      window.clearTimeout(clearTimer.current)
      clearTimer.current = window.setTimeout(() => {
        navigator.clipboard.writeText('').catch(() => undefined)
        setCopied('')
      }, CLIPBOARD_CLEAR_MS)
    } catch {
      setCopied('Could not copy. Select the text instead.')
    }
  }

  return (
    <li>
      <Card
        title={fields.title || 'Untitled'}
        actions={
          <div className="flex gap-1">
            <Button variant="plain" onClick={onEdit} aria-label={`Edit ${fields.title}`}>Edit</Button>
            <Button variant="plain" onClick={onDelete} aria-label={`Delete ${fields.title}`}>Delete</Button>
          </div>
        }
      >
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[8rem_1fr]">
          {fields.url && (
            <>
              <dt className="font-medium">Website</dt>
              <dd className="break-all">
                {/^https?:\/\//i.test(fields.url) ? (
                  <a href={fields.url} target="_blank" rel="noreferrer noopener" className="text-indigo underline">{fields.url}</a>
                ) : (
                  fields.url
                )}
              </dd>
            </>
          )}
          <dt className="font-medium">Username</dt>
          <dd className="flex flex-wrap items-center gap-2 break-all">
            {fields.username || <span className="text-ink/50">None</span>}
            {fields.username && <Button size="sm" variant="plain" onClick={() => copy('Username', fields.username)}>Copy</Button>}
          </dd>
          <dt className="font-medium">Password</dt>
          <dd className="flex flex-wrap items-center gap-2 break-all">
            <span className="font-mono">{shown ? fields.password : '••••••••'}</span>
            <Button size="sm" variant="plain" onClick={() => setShown((s) => !s)} aria-pressed={shown}>{shown ? 'Hide' : 'Show'}</Button>
            <Button size="sm" variant="plain" onClick={() => copy('Password', fields.password)}>Copy</Button>
          </dd>
          {fields.notes && (
            <>
              <dt className="font-medium">Notes</dt>
              <dd className="whitespace-pre-wrap">{fields.notes}</dd>
            </>
          )}
        </dl>
        <p role="status" className="mt-2 text-xs text-ink/60">{copied}</p>
      </Card>
    </li>
  )
}

function EntryForm({ initial, saving, error, onSave, onCancel }: {
  initial: VaultFields
  saving: boolean
  error: string | null
  onSave: (fields: VaultFields) => void
  onCancel: () => void
}) {
  const [fields, setFields] = useState(initial)
  const set = (k: keyof VaultFields) => (e: { target: { value: string } }) => setFields((f) => ({ ...f, [k]: e.target.value }))
  return (
    <Card title={initial.title ? `Edit ${initial.title}` : 'Add login'}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave(fields)
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        {error && <div className="sm:col-span-2"><Banner>{error}</Banner></div>}
        <Field label="Title"><Input required maxLength={200} value={fields.title} onChange={set('title')} /></Field>
        <Field label="Website"><Input type="url" placeholder="https://" value={fields.url} onChange={set('url')} /></Field>
        <Field label="Username"><Input autoComplete="off" spellCheck={false} value={fields.username} onChange={set('username')} /></Field>
        <Field label="Password"><Input type="password" autoComplete="new-password" value={fields.password} onChange={set('password')} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} maxLength={4000} value={fields.notes} onChange={set('notes')} /></Field>
        <StickyActionBar className="sm:col-span-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>Save</Button>
        </StickyActionBar>
      </form>
    </Card>
  )
}

/** Derives a new key, re-encrypts every entry in this browser and replaces them all in one request. */
function RekeyForm({ meta, state, onDone }: { meta: VaultMeta; state: Unlocked; onDone: (u: Unlocked | null) => void }) {
  const queryClient = useQueryClient()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const rekey = useMutation({
    mutationFn: async () => {
      const oldKey = await deriveVaultKey(current, meta.salt, meta.iterations)
      if (!(await checkVerifier(oldKey, meta.verifier))) throw new Error('The current passphrase is not right.')
      const salt = newSalt()
      const key = await deriveVaultKey(next, salt, VAULT_ITERATIONS)
      const entries = await Promise.all(state.entries.map(async (e) => ({ id: e.id, ...(await sealEntry(key, e.fields)) })))
      const data = await rekeyVault({ salt, iterations: VAULT_ITERATIONS, verifier: await makeVerifier(key), entries })
      queryClient.setQueryData(vaultQueryKey, data)
      return { key, entries: state.entries }
    },
    onSuccess: (u) => onDone(u),
  })
  const mismatch = confirm !== '' && confirm !== next
  return (
    <Card title="Change vault passphrase">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!mismatch) rekey.mutate()
        }}
        className="grid max-w-md gap-4"
      >
        <Banner tone="warning">Tell the other owners and developers the new passphrase. The old one stops working.</Banner>
        {rekey.isError && <Banner>{rekey.error instanceof Error && !('status' in rekey.error) ? rekey.error.message : errorMessage(rekey.error)}</Banner>}
        <Field label="Current passphrase">
          <Input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New passphrase" help={`At least ${MIN_PASSPHRASE} characters.`}>
          <Input type="password" required minLength={MIN_PASSPHRASE} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirm new passphrase" error={mismatch ? 'The passphrases do not match.' : undefined}>
          <Input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" loading={rekey.isPending} loadingLabel="Re-encrypting…">Change passphrase</Button>
          <Button onClick={() => onDone(null)}>Cancel</Button>
        </div>
      </form>
    </Card>
  )
}
