import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { confirmMatches, DeleteButton, deleteFormProblem } from './Delete.tsx'

const ok = { reason: 'duplicate test order', password: 'secret', confirm: '', choice: '' }

describe('deleteFormProblem', () => {
  it('passes a complete low-impact form', () => {
    expect(deleteFormProblem(ok, {})).toBeNull()
  })

  it('requires a reason of at least 3 characters and the password', () => {
    expect(deleteFormProblem({ ...ok, reason: '  a ' }, {})).toMatch(/reason/)
    expect(deleteFormProblem({ ...ok, password: '' }, {})).toMatch(/password/)
  })

  it('requires the typed confirmation for high-impact deletes', () => {
    expect(deleteFormProblem(ok, { confirmText: 'BB-2026-000123' })).toMatch(/Type BB-2026-000123/)
    expect(deleteFormProblem({ ...ok, confirm: 'bb-2026-000123 ' }, { confirmText: 'BB-2026-000123' })).toBeNull()
  })

  it('requires a choice when choices are offered, and refuses blocked records', () => {
    const choices = [{ value: 'anonymise' }, { value: 'cascade' }]
    expect(deleteFormProblem(ok, { choices })).toMatch(/Choose/)
    expect(deleteFormProblem({ ...ok, choice: 'cascade' }, { choices })).toBeNull()
    expect(deleteFormProblem(ok, { blocked: true })).not.toBeNull()
  })
})

describe('confirmMatches', () => {
  it('matches phones on their last 10 digits', () => {
    expect(confirmMatches('98765 43210', '+919876543210')).toBe(true)
    expect(confirmMatches('9876543211', '+919876543210')).toBe(false)
    expect(confirmMatches('DELETE', 'DELETE')).toBe(true)
    expect(confirmMatches('DELET', 'DELETE')).toBe(false)
  })
})

describe('DeleteButton', () => {
  it('names what it deletes', () => {
    const html = renderToStaticMarkup(<DeleteButton name="order BB-1" onClick={() => {}} />)
    expect(html).toContain('aria-label="Delete order BB-1"')
    expect(html).toContain('title="Delete order BB-1"')
  })
})

describe('deleteFormProblem without credentials', () => {
  it('needs no reason or password, but still honours type-to-confirm', () => {
    expect(deleteFormProblem({ reason: '', password: '', confirm: '', choice: '' }, { credentials: false })).toBeNull()
    expect(deleteFormProblem({ reason: '', password: '', confirm: '', choice: '' }, { credentials: false, confirmText: 'DELETE' })).not.toBeNull()
  })
})
