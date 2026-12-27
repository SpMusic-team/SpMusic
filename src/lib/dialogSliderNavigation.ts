import type { KeyboardEvent } from 'react'

// Horizontal sliders in forms use vertical arrows to leave the whole field,
// skipping a paired numeric editor. Playback/volume sliders keep native keys.
export function navigateDialogSlider(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
      event.ctrlKey || event.metaKey || event.shiftKey ||
      (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  const dialog = event.currentTarget.closest('[data-slot="dialog-content"]')
  if (!dialog) return
  const field = event.currentTarget.closest('[data-slot="field"],[data-slot="field-set"]') ?? event.currentTarget
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
    'button, input, [role="slider"], [tabindex], select, textarea, a[href]'
  )).filter(node => node.tabIndex >= 0 && !node.matches(':disabled,[aria-disabled=true]') &&
    !node.closest('[hidden],[inert],[aria-hidden=true]') && node.getClientRects().length &&
    getComputedStyle(node).visibility === 'visible')
  const down = event.key === 'ArrowDown'
  const next = (down ? controls : controls.reverse()).find(node =>
    !field.contains(node) && !node.contains(field) &&
    (field.compareDocumentPosition(node) & (down ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING)))
  event.preventDefault()
  event.stopPropagation()
  next?.focus()
}
