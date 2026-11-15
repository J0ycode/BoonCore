import type { ReactNode } from 'react'
import { Link } from 'react-router'

/**
 * Small markdown subset for CMS content: headings, paragraphs, lists, quotes, rules, bold, italic,
 * code and links. Output is built from React elements only, so any HTML in the source shows as text
 * and can never run. Links are limited to site paths, http(s), mailto and tel.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong' | 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }

export type Block =
  | { t: 'h'; level: 2 | 3 | 4; c: Inline[] }
  | { t: 'p' | 'quote'; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'hr' }

export function safeHref(url: string): string | null {
  const u = url.trim()
  if (/^\/(?!\/)/.test(u) || u.startsWith('#')) return u
  if (/^(https?:\/\/|mailto:|tel:)/i.test(u)) return u
  return null
}

const inlineRe = /\*\*(.+?)\*\*|\*(.+?)\*|_(.+?)_|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of text.matchAll(inlineRe)) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ t: 'strong', c: parseInline(m[1]) })
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ t: 'em', c: parseInline(m[2] ?? m[3]) })
    else if (m[4] !== undefined) out.push({ t: 'code', v: m[4] })
    else {
      const href = safeHref(m[6])
      out.push(href ? { t: 'link', href, c: parseInline(m[5]) } : { t: 'text', v: m[5] })
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) })
  return out
}

const listItem = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = []
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let para: string[] = []
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join(' ')) })
    para = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      flush()
      continue
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(trimmed)
    if (heading) {
      flush()
      // The page title is the h1, so markdown headings start at h2.
      blocks.push({ t: 'h', level: Math.min(4, Math.max(2, heading[1].length + 1)) as 2 | 3 | 4, c: parseInline(heading[2]) })
      continue
    }
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      flush()
      blocks.push({ t: 'hr' })
      continue
    }
    if (trimmed.startsWith('>')) {
      flush()
      const quote: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) quote.push(lines[i++].trim().replace(/^>\s?/, ''))
      i--
      blocks.push({ t: 'quote', c: parseInline(quote.join(' ')) })
      continue
    }
    const item = listItem.exec(line)
    if (item) {
      flush()
      const ordered = item[1] !== undefined
      const items: Inline[][] = []
      while (i < lines.length) {
        const m = listItem.exec(lines[i])
        if (!m || (m[1] !== undefined) !== ordered) break
        items.push(parseInline(m[2]))
        i++
      }
      i--
      blocks.push({ t: ordered ? 'ol' : 'ul', items })
      continue
    }
    para.push(trimmed)
  }
  flush()
  return blocks
}

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.v
      case 'strong':
        return <strong key={i} className="font-semibold">{renderInline(n.c)}</strong>
      case 'em':
        return <em key={i}>{renderInline(n.c)}</em>
      case 'code':
        return <code key={i} className="rounded bg-mist px-1 text-[0.9em]">{n.v}</code>
      case 'link':
        return n.href.startsWith('/') ? (
          <Link key={i} to={n.href} className="font-medium text-indigo underline underline-offset-2">
            {renderInline(n.c)}
          </Link>
        ) : (
          <a key={i} href={n.href} rel="noopener noreferrer" className="font-medium text-indigo underline underline-offset-2">
            {renderInline(n.c)}
          </a>
        )
    }
  })
}

const headingClass = { 2: 'mt-8 text-xl font-semibold', 3: 'mt-6 text-lg font-semibold', 4: 'mt-5 font-semibold' } as const

/** Renders CMS markdown. Parsed blocks are static content, so their position is a stable key. */
export function Markdown({ source, className = '' }: { source: string; className?: string }) {
  return (
    <div className={`max-w-[70ch] space-y-5 text-base leading-[1.75] text-ink/85 ${className}`}>
      {parseMarkdown(source).map((b, i) => {
        switch (b.t) {
          case 'h': {
            const H = `h${b.level}` as const
            return <H key={i} className={`${headingClass[b.level]} text-ink`}>{renderInline(b.c)}</H>
          }
          case 'p':
            return <p key={i}>{renderInline(b.c)}</p>
          case 'quote':
            return <blockquote key={i} className="border-l-4 border-berry/40 pl-5 italic">{renderInline(b.c)}</blockquote>
          case 'ul':
            return <ul key={i} className="list-disc space-y-1 pl-6">{b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>)}</ul>
          case 'ol':
            return <ol key={i} className="list-decimal space-y-1 pl-6">{b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>)}</ol>
          case 'hr':
            return <hr key={i} className="border-line" />
        }
      })}
    </div>
  )
}
