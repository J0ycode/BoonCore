import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DocumentCapture } from './DocumentCapture.tsx'

describe('DocumentCapture', () => {
  it('opens on the camera with a labelled preview, capture control and close', () => {
    const html = renderToStaticMarkup(<DocumentCapture title="Capture bill" submitLabel="Upload and read bill" onSubmit={() => undefined} onClose={() => undefined} />)
    expect(html).toContain('Capture bill')
    expect(html).toContain('0 of 8 pages')
    expect(html).toContain('aria-label="Camera preview"')
    expect(html).toContain('aria-label="Capture page 1"')
    expect(html).toContain('aria-label="Capture page (Space)"')
    expect(html).toContain('aria-label="Close"')
    expect(html).toContain('Starting the camera…')
  })
})
