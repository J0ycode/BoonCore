import { Link } from 'react-router'

export function NotFoundPage() {
  return (
    <section className="container-page py-24 text-center">
      <p className="eyebrow">Error 404</p>
      <h1 className="type-h1 mt-2">Page not found</h1>
      <p className="mx-auto mt-3 max-w-md text-muted">The page may have moved, or the link may be out of date.</p>
      <Link to="/" className="btn-primary btn-lg mt-8">
        Back to home
      </Link>
    </section>
  )
}
