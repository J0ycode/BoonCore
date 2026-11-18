import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Navigate, useLocation } from 'react-router'
import { AuthLayout, Banner, Button, Field, ForgetDeviceNotifications, Input, TestRolePicker } from '@boon/ui'
import { ApiError, fetchMe, login, meQueryKey, type StaffRole } from '../lib/api.ts'

const APP_NAME = 'Website admin'

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return 'Incorrect login ID or password.'
    if (err.status === 429) return 'Please wait a moment and try again.'
    if (err.status === 400) return 'Enter a valid login ID and password.'
    if (err.status === 503) return 'The test copy is not ready yet. Try again in a minute.'
  }
  return 'Could not sign in. Please try again.'
}

export function LoginPage() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  // Set when the login ID is a test login: the roles it may test as.
  const [testRoles, setTestRoles] = useState<StaffRole[] | null>(null)
  const signIn = useMutation({
    mutationFn: (testRole?: StaffRole) => login(username.trim(), password, testRole),
    onSuccess: (result) => {
      if ('chooseTestRole' in result) setTestRoles(result.roles)
      else queryClient.setQueryData(meQueryKey, result.user)
    },
  })

  if (me.data) {
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={from && from !== '/login' ? from : '/'} replace />
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    signIn.mutate(undefined)
  }

  if (testRoles) {
    return (
      <AuthLayout appName={APP_NAME} title="Test as which role?">
        <TestRolePicker
          roles={testRoles}
          pending={signIn.isPending ? (signIn.variables ?? null) : null}
          onPick={(role) => signIn.mutate(role as StaffRole)}
          onBack={() => {
            setTestRoles(null)
            signIn.reset()
          }}
        />
        {signIn.isError && <div className="mt-3"><Banner>{errorMessage(signIn.error)}</Banner></div>}
      </AuthLayout>
    )
  }

  return (
    <AuthLayout appName={APP_NAME} title="Staff sign in">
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
      <ForgetDeviceNotifications />
    </AuthLayout>
  )
}
