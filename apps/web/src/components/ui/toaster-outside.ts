type Outside = CustomEvent<{ originalEvent: Event }>

/**
 * A press on a toast (its Undo) while a sheet or dialog is open lands outside it. It must not
 * close the sheet: Undo for "Issue resolved" leaves the issue open in front of you.
 */
export function keepOpenForToasts<T extends Outside>(handler: ((event: T) => void) | undefined) {
  return (event: T) => {
    const target = event.detail.originalEvent.target
    if (target instanceof Element && target.closest('[data-sonner-toaster]')) {
      event.preventDefault()
      return
    }
    handler?.(event)
  }
}
