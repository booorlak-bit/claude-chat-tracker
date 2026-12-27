// Pictures of what a chat points at: big ones under its latest reply, small ones beside its
// artifacts. The mod has them taken (bridge/chat-tracker/hooks/previews.ts); a thing without a
// picture is not here, and its link stays in the text.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow } from 'lucide-react';

import { Dialog, Skeleton } from '@/parts/kit/ui';

import { CLOUD, watchShot } from './cloud';
import { DEMO, DEMO_SHOTS } from './demo';
import type { Artifact, Preview } from './types';
import type { Words } from './words';

/** Where a picture is: this Mac's server, the private page's database, or the demo's own files. */
function useShot(id: string | undefined): string | null {
  const [kept, setKept] = useState<{ id: string; src: string } | null>(null);
  useEffect(() => {
    if (!CLOUD || !id) return;
    return watchShot(id, (src) => setKept({ id, src }));
  }, [id]);
  if (!id) return null;
  if (DEMO) return DEMO_SHOTS[id] ?? null;
  if (CLOUD) return kept?.id === id ? kept.src : null;
  return `/api/shot/${id}`;
}

function Frame({ shot }: { shot: string | undefined }) {
  const src = useShot(shot);
  return (
    <span className="tr-shot-frame">
      {src ? <img src={src} alt="" decoding="async" /> : shot ? <Skeleton shape="block" /> : <AppWindow aria-hidden />}
    </span>
  );
}

function Picture({ shot, title }: { shot: string; title: string }) {
  const src = useShot(shot);
  return src ? <img className="tr-picture-img" src={src} alt={title} /> : null;
}

const hostOf = (url: string) => new URL(url).host.replace(/^www\./, '');

/** What the reply points at, under its text. A link opens in a new tab, an image opens larger here. */
export function Previews({ items, artifacts, w }: { items: Preview[]; artifacts: Artifact[]; w: Words }) {
  const [large, setLarge] = useState<Preview | null>(null);
  // Kept while the window leaves, so it does not empty on its way out.
  const [shown, setShown] = useState<Preview | null>(null);
  if (items.length === 0) return null;
  // An artifact's title is translated in the chat's own list of them.
  const titleOf = (p: Preview) => artifacts.find((a) => a.url === p.url)?.title ?? p.title;
  return (
    <>
      <ul className="tr-shots" aria-label={w.inReply}>
        {items.map((p) => {
          const about = (
            <>
              <Frame shot={p.shot} />
              <span className="tr-shot-title">{titleOf(p)}</span>
              <span className="tr-shot-kind">{p.kind === 'artifact' ? w.artifact : p.kind === 'site' && p.url ? hostOf(p.url) : w.image}</span>
            </>
          );
          return (
            <li key={p.shot}>
              {p.kind !== 'image' && p.url ? (
                <a className="tr-shot" href={p.url} target="_blank" rel="noreferrer">
                  {about}
                </a>
              ) : (
                <button
                  type="button"
                  className="tr-shot"
                  onClick={() => {
                    setShown(p);
                    setLarge(p);
                  }}
                >
                  {about}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {/* On a phone the reply is in a panel, whose size a window inside it would take over. */}
      {createPortal(
        <Dialog
          open={large !== null}
          onOpenChange={(open) => !open && setLarge(null)}
          title={shown ? titleOf(shown) : ''}
          closeLabel={w.close}
          className="tr-picture"
        >
          {shown && <Picture shot={shown.shot} title={titleOf(shown)} />}
        </Dialog>,
        document.body,
      )}
    </>
  );
}

/** Everything the chat put online, each with a small picture. */
export function ArtifactList({ items }: { items: Artifact[] }) {
  return (
    <ul className="tr-arts">
      {items.map((a) => (
        <li key={a.url}>
          <a className="tr-art" href={a.url} target="_blank" rel="noreferrer">
            <Frame shot={a.shot} />
            <span className="tr-art-title">{a.title}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
