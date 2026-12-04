import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, Checkbox, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { request, type StaffRole } from '../../lib/api.ts'
import { roleLabel } from '../../lib/ops.ts'

type TesterRow = { id: number; name: string; username: string; role: StaffRole; active: boolean; isTester: boolean }

const testersKey = ['ops', 'testers'] as const

/** Owner and developer: who may sign in to the test (staging) site. The flag has no effect on the live site. */
export function TestersPage() {
  const queryClient = useQueryClient()
  const users = useQuery({ queryKey: testersKey, queryFn: () => request<{ users: TesterRow[] }>('GET', '/ops/testers') })
  const toggle = useMutation({
    mutationFn: ({ id, isTester }: { id: number; isTester: boolean }) => request('PUT', `/ops/testers/${id}`, { isTester }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: testersKey }),
  })

  return (
    <Page
      title="Testers"
      subtitle="Only these accounts can sign in to the test site, where they can switch the role they act as. On the live site they sign in as usual."
      narrow
    >
      <Card>
        {users.isPending && <LoadingState />}
        {users.isError && <ErrorState message={errorMessage(users.error)} onRetry={() => void users.refetch()} />}
        {users.data?.users.length === 0 && <EmptyState heading="No accounts yet" />}
        {toggle.isError && (
          <p role="alert" className="px-4 pt-3 text-sm text-critical">
            {errorMessage(toggle.error)}
          </p>
        )}
        {users.data && users.data.users.length > 0 && (
          <ul className="divide-y divide-line">
            {users.data.users.map((user) => (
              <li key={user.id} className="px-4 py-3">
                <Checkbox
                  label={`${user.name} (${user.username})`}
                  help={`${roleLabel(user.role)}${user.active ? '' : ' · deactivated'}`}
                  checked={user.isTester}
                  disabled={toggle.isPending}
                  onChange={(event) => toggle.mutate({ id: user.id, isTester: event.target.checked })}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  )
}
