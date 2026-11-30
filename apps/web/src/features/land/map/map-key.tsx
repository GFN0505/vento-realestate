import { useId, useState } from 'react'
import { LEGEND, MAP_COPY } from './map-words'

/**
 * The legend (board LandTitle), so colour is never alone: each tone with its line style (Blocking
 * sales is dashed, as on the map). Wide screens show it at the bottom; phones fold it into a Key
 * button in the top row so it never covers the zoom buttons (UI review U1).
 */
export function MapKey({ open: always = false }: { open?: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const legend = (
    <ul id={`${id}-legend`} className={always ? 'vento-map-legend is-bottom' : 'vento-map-legend'}>
      {LEGEND.map((item) => (
        <li key={item.tone}>
          <i aria-hidden data-tone={item.tone} />
          {item.label}
        </li>
      ))}
    </ul>
  )
  if (always) return legend
  return (
    <div className="vento-map-keybox">
      <button
        type="button"
        className="vento-map-key"
        aria-expanded={open}
        aria-controls={`${id}-legend`}
        onClick={() => setOpen(!open)}
      >
        {MAP_COPY.key}
      </button>
      {open && legend}
    </div>
  )
}
