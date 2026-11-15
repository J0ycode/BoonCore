// The package ships no type declarations; this covers the subset the shop uses.
declare module '@cashfreepayments/cashfree-js' {
  export type CashfreeCheckoutResult = { error?: { message?: string }; redirect?: boolean }
  export type Cashfree = {
    checkout(options: { paymentSessionId: string; redirectTarget?: '_self' | '_blank' | '_top' | '_modal' }): Promise<CashfreeCheckoutResult>
  }
  export function load(options: { mode: 'sandbox' | 'production' }): Promise<Cashfree | null>
}
