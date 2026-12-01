/**
 * The site diary's toasts ("Saved on phone", "2 entries synced"…) show bottom-centre, above the
 * phone's tabs and the form's Save bar (the Toaster's bottom offset), where the thumb and eyes
 * already are, never over the top bar and its outbox chip. Every other toast stays top-centre.
 */
export const DIARY_TOAST = { position: 'bottom-center' } as const
