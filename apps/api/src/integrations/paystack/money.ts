// Paystack amounts are integer kobo (Finance slice 12 plan §5): converted at the boundary with the
// decimal library only, never `Math.round(x * 100)`. The functions live in @vento/shared.
export { fromKobo, toKobo } from '@vento/shared'
