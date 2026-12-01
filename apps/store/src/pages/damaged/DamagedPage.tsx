import { DamagedProducts } from '@boon/ui'
import { request } from '../../lib/api.ts'
import { VariantPicker, variantName } from '../inventory/shared.tsx'

/** Record damaged products at any shop or store room the user may use; stock goes down at once. */
export function DamagedPage() {
  return (
    <DamagedProducts
      request={request}
      picker={(onPick) => <VariantPicker label="Find the damaged product" onPick={(v) => onPick({ variantId: v.id, name: variantName(v) })} />}
    />
  )
}
