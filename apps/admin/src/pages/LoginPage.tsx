import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Navigate, useLocation } from 'react-router'
import { AuthLayout, Banner, Button, Field, Input } from '@boon/ui'
import { ApiError, fetchMe, login, meQueryKey } from '../lib/api.ts'

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return 'Incorrect login ID or password.'
    if (err.status === 429) {
      const wait = err.retryAfterSeconds ? ` Try again in ${Math.ceil(err.retryAfterSeconds / 60)} min.` : ''
      return `Too many login attempts.${wait}`
    }
    if (err.status === 400) return 'Enter a valid login ID and password.'
  }
  return 'Could not sign in. Please try again.'
}

export function LoginPage() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const signIn = useMutation({
    mutationFn: () => login(username.trim(), password),
    onSuccess: (user) => queryClient.setQueryData(meQueryKey, user),
  })

  if (me.data) {
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={from && from !== '/login' ? from : '/'} replace />
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    signIn.mutate()
  }

  return (
    <AuthLayout appName="Website admin" title="Staff sign in">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="Login ID">
          <Input
            id="username"
            type="text"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="py-2"
          />
        </Field>
        <Field label="Password">
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="py-2"
          />
        </Field>
        {signIn.isError && <Banner>{errorMessage(signIn.error)}</Banner>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={signIn.isPending} loadingLabel="Signing in…">
          Sign in
        </Button>
      </form>
    </AuthLayout>
  )
}
