import {
  cloneElement,
  createElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react'
import { renderPdf } from '@/documents/pdf/render'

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

type LaidOutLine = {
  string?: string
  box?: { height?: number }
  runs?: { attributes?: { fontSize?: number } }[]
}
type LaidOutNode = { lines?: LaidOutLine[] | null; children?: LaidOutNode[] }

/**
 * The bug this catches keeps the text but gives its line a box thousands of points tall, so the
 * glyphs are painted far below the page. A line more than three times its largest font is that.
 */
function painted(line: LaidOutLine): boolean {
  const size = Math.max(0, ...(line.runs ?? []).map((r) => r.attributes?.fontSize ?? 0))
  return (line.box?.height ?? 0) <= size * 3
}

/**
 * The text react-pdf really lays out on each page: the document rendered for real and its layout
 * read back through `onRender`, keeping only lines that land on the page. Unlike `pdfText`, a
 * page number the renderer pushes off the page is missing here, so this proves it is printed.
 */
export async function renderedPageTexts(document: ReactElement): Promise<string[]> {
  let doc: ReactElement = document
  // Our document components are pure functions returning react-pdf's <Document>.
  while (typeof doc.type === 'function') {
    doc = (doc.type as (p: object) => ReactElement)(doc.props as object)
  }
  let layout: LaidOutNode | null = null
  const capture = (p: { _INTERNAL__LAYOUT__DATA_?: LaidOutNode }): void => {
    layout = p._INTERNAL__LAYOUT__DATA_ ?? null
  }
  await renderPdf(cloneElement(doc, { onRender: capture } as object))
  const lines = (n: LaidOutNode): string[] => [
    ...(n.lines ?? []).filter(painted).map((l) => l.string ?? ''),
    ...(n.children ?? []).flatMap(lines),
  ]
  const pages = (layout as LaidOutNode | null)?.children ?? []
  return pages.map((p) => lines(p).join('\n'))
}

type PdfStyle = Record<string, unknown>

/** A text drawn at paint time, with its own style and every ancestor's, outermost first. */
export type RenderText = { text: string; styles: PdfStyle[] }

const stylesOf = (style: unknown): PdfStyle[] =>
  Array.isArray(style)
    ? style.flatMap(stylesOf)
    : style && typeof style === 'object'
      ? [style as PdfStyle]
      : []

// Page 2, so a running header that skips page 1 is walked too.
const PAGE_PROPS = { pageNumber: 2, totalPages: 2, subPageNumber: 2, subPageTotalPages: 2 }

/**
 * Every text react-pdf lays out again once page numbers are known (a Text's `render`, and any
 * Text inside a View's `render`, such as a running header), with the styles it inherits: the
 * element tree walked as `pdfText` does, each `render` called for page 2 of 2. react-pdf 4.9
 * pushes such a text off the page when it or an ancestor sets `lineHeight`, so a guard reads
 * these chains.
 */
export function renderAncestors(document: ReactElement): RenderText[] {
  const out: RenderText[] = []
  const walk = (node: ReactNode, chain: PdfStyle[], dynamic: boolean): void => {
    if (Array.isArray(node)) {
      for (const n of node) walk(n, chain, dynamic)
      return
    }
    if (!isValidElement(node)) return
    const props = node.props as {
      children?: ReactNode
      style?: unknown
      render?: (p: object) => ReactNode
    }
    if (typeof node.type === 'function') {
      walk((node.type as (p: object) => ReactNode)(props), chain, dynamic)
      return
    }
    const own = [...chain, ...stylesOf(props.style)]
    const content = props.render ? props.render(PAGE_PROPS) : props.children
    if (node.type === 'TEXT' && (dynamic || props.render)) {
      const text = pdfText(createElement(Fragment, null, content)).replaceAll('\n', '')
      out.push({ text, styles: own })
      return
    }
    walk(content, own, dynamic || Boolean(props.render))
  }
  walk(document, [], false)
  return out
}
