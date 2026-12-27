import { Pill, Spinner } from '@/parts/kit/ui';

import type { Look } from './data';
import type { Words } from './words';

/** A chat's state in a word: Working, Needs you, New reply. */
export function StatePill({ look, w }: { look: Look; w: Words }) {
  return (
    <Pill tone={look.tone} className="tr-state">
      {look.key === 'working' && <Spinner size={12} />}
      {w.look[look.key]}
    </Pill>
  );
}
