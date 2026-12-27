// A light reading of the Markdown a chat writes: paragraphs, lists, bold, code and links.
// It builds React elements, never HTML, so nothing in a reply runs on the page.

import type { ReactNode } from 'react';

/** A link as it is read: without https://, and with the middle of a long one left out. */
function shortLink(url: string): string {
  const plain = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  return plain.length > 44 ? `${plain.slice(0, 28)}…${plain.slice(-12)}` : plain;
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  // The last one is a bare link, without the full stop or the bracket that ends the words around it.
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>"'`|)\]]*[^\s<>"'`|)\].,;:!?*_»”’…])/g;
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    const k = `${key}-${n++}`;
    if (token.startsWith('**')) out.push(<strong key={k}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) out.push(<code key={k}>{token.slice(1, -1)}</code>);
    else if (token.startsWith('http')) {
      out.push(
        <a key={k} href={token} title={token} target="_blank" rel="noreferrer">
          {shortLink(token)}
        </a>,
      );
    } else {
      const label = token.slice(1, token.indexOf(']('));
      const href = token.slice(token.indexOf('](') + 2, -1);
      out.push(
        /^https?:\/\//.test(href) ? (
          <a key={k} href={href} target="_blank" rel="noreferrer">
            {label}
          </a>
        ) : (
          <span key={k} className="tr-prose-ref">
            {label}
          </span>
        ),
      );
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const LISTED = /^\s*([-*•]|\d+[.)])\s+/;

/** A block with a list right under its words, without an empty line between, falls into its parts. */
function runs(block: string): string[] {
  const out: string[] = [];
  let was: boolean | null = null;
  for (const line of block.split('\n')) {
    const listed = LISTED.test(line);
    if (was === listed) out.push(`${out.pop()}\n${line}`);
    else out.push(line);
    was = listed;
  }
  return out;
}

export function Prose({ text }: { text: string }) {
  const blocks = text
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .flatMap(runs);
  return (
    <div className="tr-prose">
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (LISTED.test(lines[0] ?? '')) {
          const ordered = /^\s*\d/.test(lines[0] ?? '');
          const items = lines.map((l, j) => <li key={j}>{inline(l.replace(LISTED, ''), `${i}-${j}`)}</li>);
          return ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
        }
        const heading = /^#{1,6}\s+/.test(block);
        const body = block.replace(/^#{1,6}\s+/, '');
        return heading ? (
          <p key={i} className="tr-prose-head">
            {inline(body, String(i))}
          </p>
        ) : (
          <p key={i}>
            {lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(l, `${i}-${j}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/** One line for a card: no Markdown marks, no line breaks. */
export function flat(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*([-*•]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}
