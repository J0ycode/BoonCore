import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Navigate, useLocation } from 'react-router'
import { AuthInput, AuthLayout, AuthPasswordInput, AuthSubmit, Banner, Field, ForgetDeviceNotifications, PasskeySignIn, TestRolePicker } from '@boon/ui'
import { ApiError, fetchMe, login, meQueryKey, type StaffRole, type StaffUser } from '../lib/api.ts'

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
    <AuthLayout appName={APP_NAME} title="Sign in" subtitle="Access your Boon Baby account">
      <form onSubmit={onSubmit} autoComplete="off" className="space-y-4">
        <Field label="Login ID" labelHidden>
          <AuthInput
            icon="user"
            id="username"
            type="text"
            placeholder="Login ID"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </Field>
        <Field label="Password" labelHidden>
          <AuthPasswordInput
            id="password"
            placeholder="Password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {signIn.isError && <Banner>{errorMessage(signIn.error)}</Banner>}
        <AuthSubmit loading={signIn.isPending} loadingLabel="Signing in…">
          Sign in
        </AuthSubmit>
      </form>
      <PasskeySignIn<StaffUser> onSignedIn={(user) => queryClient.setQueryData(meQueryKey, user)} />
      <ForgetDeviceNotifications />
    </AuthLayout>
  )
}
