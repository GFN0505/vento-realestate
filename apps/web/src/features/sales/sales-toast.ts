/**
 * Sales' toasts show bottom-centre, above the phone's tabs (the Toaster's bottom offset), so on
 * a phone they never cover a full-screen sheet's title or its close button, nor the picked-units
 * bar at the top of the list. Every other module's toasts stay top-centre (diary-toast.ts does
 * the same for the site diary).
 */
export const SALES_TOAST = { position: 'bottom-center' } as const
