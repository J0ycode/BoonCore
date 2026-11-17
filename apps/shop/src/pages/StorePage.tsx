import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { PageHeader } from '../components/PageHeader.tsx'
import { ApiError } from '../lib/api.ts'
import { useDocumentMeta } from '../lib/cms.ts'
import { clockTime, dayRange, telHref, useStore } from '../lib/stores.ts'
import { NotFoundPage } from './NotFoundPage.tsx'

export function StorePage() {
  const { slug = '' } = useParams()
  const { data, isPending, isError, error, refetch } = useStore(slug)
  // The map is a Google embed: it loads (and may set Google cookies) only once the visitor asks for it.
  const [showMap, setShowMap] = useState(false)
  useDocumentMeta(data?.store.name ?? 'Our stores', data?.store.description ?? '')

  if (isError && error instanceof ApiError && error.status === 404) return <NotFoundPage />
  if (isPending) {
    return (
      <div role="status" aria-label="Loading store" className="container-page animate-pulse py-12">
        <div className="h-9 w-1/2 rounded-lg bg-mist" />
        <div className="mt-6 h-40 rounded-card bg-mist" />
      </div>
    )
  }
  if (isError) {
    return (
      <div role="alert" className="container-page py-16 text-center">
        <p>We could not load this store.</p>
        <button type="button" onClick={() => refetch()} className="btn-secondary mt-6">
          Try again
        </button>
      </div>
    )
  }

  const { store, hours } = data
  return (
    <>
      <nav aria-label="Breadcrumb" className="container-page pt-6 text-sm text-muted">
        <Link to="/" className="hover:underline">Home</Link>
        {' › '}
        <Link to="/stores" className="hover:underline">Our stores</Link>
        {' › '}
        <span aria-current="page">{store.name}</span>
      </nav>
      <PageHeader eyebrow="Visit us" title={store.name} subtitle={store.description} />
      <div className="container-page grid gap-8 py-10 sm:py-12 lg:grid-cols-2">
        <section aria-labelledby="store-address">
          <h2 id="store-address" className="type-h3">Address</h2>
          <address className="mt-2 not-italic">{store.address}</address>
          <div className="mt-4 flex flex-wrap gap-3">
            <a href={store.directionsUrl} target="_blank" rel="noopener noreferrer" className="btn-primary">
              Get directions<span className="sr-only"> (opens Google Maps)</span>
            </a>
            <a href={store.mapsUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary">
              Open in Google Maps<span className="sr-only"> (new tab)</span>
            </a>
          </div>
          {hours.length > 0 && (
            <>
              <h2 className="mt-8 type-h3">Opening hours</h2>
              <ul className="mt-2">
                {hours.map((h) => (
                  <li key={h.dayOfWeek.join()}>
                    {dayRange(h.dayOfWeek)}: {clockTime(h.opens)} – {clockTime(h.closes)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {store.phone && (
            <>
              <h2 className="mt-8 type-h3">Phone</h2>
              <p className="mt-2">
                <a href={telHref(store.phone)} className="link">{store.phone}</a>
              </p>
            </>
          )}
        </section>
        <section aria-labelledby="store-map">
          <h2 id="store-map" className="sr-only">Map</h2>
          {showMap ? (
            <iframe
              title={`Map of ${store.name}`}
              src={store.embedUrl}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="aspect-[4/3] w-full rounded-card border-0"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-card bg-mist p-6 text-center">
              <p className="text-muted">The map is from Google Maps, which may set cookies.</p>
              <button type="button" onClick={() => setShowMap(true)} className="btn-secondary">
                Show map
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
