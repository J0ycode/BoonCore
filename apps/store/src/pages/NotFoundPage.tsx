import { Link } from 'react-router'

export function NotFoundPage() {
  return (
    <div>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/otp-requests" className="mt-4 inline-block text-indigo underline">
        Go to OTP requests
      </Link>
    </div>
  )
}
