import { Link } from 'react-router'
import { PageHeader } from '../components/PageHeader.tsx'
import { useDocumentMeta } from '../lib/cms.ts'
import { clockTime, dayRange, telHref, useStores } from '../lib/stores.ts'

export function StoresPage() {
  const { data, isPending, isError, refetch } = useStores()
  useDocumentMeta('Our stores', 'Visit a Boon Baby baby shop. Addresses, opening hours, phone numbers and directions.')

  return (
    <>
      <PageHeader eyebrow="Visit us" title="Our stores" subtitle="Come in to see and feel our baby clothing and essentials." />
      <section aria-label="Stores" className="container-page py-10 sm:py-12">
        {isPending ? (
          <ul role="status" aria-label="Loading stores" className="grid gap-6 sm:grid-cols-2">
            {Array.from({ length: 2 }, (_, i) => (
              <li key={i} className="h-40 animate-pulse rounded-card bg-mist" />
            ))}
          </ul>
        ) : isError ? (
          <div role="alert" className="rounded-card bg-mist px-6 py-16 text-center">
            <p>We could not load our stores.</p>
            <button type="button" onClick={() => refetch()} className="btn-secondary mt-6">
              Try again
            </button>
          </div>
        ) : data.stores.length === 0 ? (
          <p className="rounded-card bg-mist px-6 py-16 text-center text-muted">Our shop details are coming soon. You can always shop online.</p>
        ) : (
          <>
            <ul className="grid gap-6 sm:grid-cols-2">
              {data.stores.map((s) => (
                <li key={s.slug} className="card p-6">
                  <h2 className="type-h3">
                    <Link to={`/stores/${s.slug}`} className="hover:underline">
                      {s.name}
                    </Link>
                  </h2>
                  <address className="mt-2 not-italic text-muted">{s.address}</address>
                  {s.phone && (
                    <p className="mt-2">
                      <a href={telHref(s.phone)} className="link">
                        {s.phone}
                      </a>
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Link to={`/stores/${s.slug}`} className="btn-secondary">
                      Store details
                    </Link>
                    <a href={s.directionsUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary">
                      Directions<span className="sr-only"> (opens Google Maps)</span>
                    </a>
                  </div>
                </li>
              ))}
            </ul>
            {data.hours.length > 0 && (
              <div className="mt-8">
                <h2 className="type-h3">Opening hours</h2>
                <ul className="mt-2 text-muted">
                  {data.hours.map((h) => (
                    <li key={h.dayOfWeek.join()}>
                      {dayRange(h.dayOfWeek)}: {clockTime(h.opens)} – {clockTime(h.closes)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
    </>
  )
}
