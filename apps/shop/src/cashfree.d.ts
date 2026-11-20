// The package ships no type declarations; this covers the subset the shop uses.
declare module '@cashfreepayments/cashfree-js' {
  export type CashfreeCheckoutResult = {
    error?: { message?: string }
    /** True when inline checkout could not open (in-app browsers); the SDK then sends the customer to the return URL. */
    redirect?: boolean
    /** Present once a payment attempt finishes, whatever its status. Final status must be confirmed server-side. */
    paymentDetails?: { paymentMessage?: string }
  }
  export type CashfreeCheckoutOptions = {
    paymentSessionId: string
    /** An element mounts the payment form inline inside it. */
    redirectTarget?: '_self' | '_blank' | '_top' | '_modal' | HTMLElement
    appearance?: { width?: string; height?: string }
  }
  export type Cashfree = {
    checkout(options: CashfreeCheckoutOptions): Promise<CashfreeCheckoutResult>
  }
  export function load(options: { mode: 'sandbox' | 'production' }): Promise<Cashfree | null>
}
