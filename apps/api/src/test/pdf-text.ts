import { isValidElement, type ReactElement, type ReactNode } from 'react'

/**
 * Every string a react-pdf document would draw, without drawing it: the element tree walked,
 * function components called (ours are pure, no hooks) and `render` props called for page 1 of
 * 2. The PDF itself holds subset-font glyph ids, so its bytes can't be searched for words; this
 * reads the same strings the renderer is given.
 */
export function pdfText(document: ReactElement): string {
  const out: string[] = []
  const walk = (node: ReactNode | ((p: object) => ReactNode)): void => {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (typeof node === 'string' || typeof node === 'number') {
      out.push(String(node))
      return
    }
    if (Array.isArray(node)) {
      for (const n of node) walk(n)
      return
    }
    if (typeof node === 'function') {
      walk(node({ pageNumber: 1, totalPages: 2, subPageNumber: 1, subPageTotalPages: 1 }))
      return
    }
    if (!isValidElement(node)) return
    const props = node.props as {
      children?: ReactNode
      render?: (p: object) => ReactNode
    } & Record<string, unknown>
    // Document metadata (title, author, creator, producer) is drawn into the file too.
    for (const key of ['title', 'author', 'subject', 'creator', 'producer', 'keywords']) {
      if (typeof props[key] === 'string') out.push(props[key] as string)
    }
    if (typeof node.type === 'function') {
      walk((node.type as (p: object) => ReactNode)(props))
      return
    }
    if (props.render) walk(props.render)
    walk(props.children)
  }
  walk(document)
  return out.join('\n')
}
