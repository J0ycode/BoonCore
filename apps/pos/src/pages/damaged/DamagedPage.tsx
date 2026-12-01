import { useRef, useState } from 'react'
import { DamagedProducts } from '@boon/ui'
import { useShop } from '../../components/Layout.tsx'
import { request } from '../../lib/api.ts'
import { ScanBar } from '../till/ScanBar.tsx'

/** Record damaged products at the current shop; stock goes down at once. */
export function DamagedPage() {
  const shop = useShop()
  const scanRef = useRef<HTMLInputElement>(null)
  const [term, setTerm] = useState('')
  return (
    <DamagedProducts
      request={request}
      shop={{ id: shop.id, name: shop.name }}
      picker={(onPick) => (
        <ScanBar
          shopId={shop.id}
          term={term}
          onTermChange={setTerm}
          onAdd={(h) => {
            setTerm('')
            onPick({ variantId: h.variantId, name: `${h.productName} · ${h.label}` })
          }}
          inputRef={scanRef}
          placeholder="Scan barcode or type SKU / name"
          actionLabel="Select"
        />
      )}
    />
  )
}
