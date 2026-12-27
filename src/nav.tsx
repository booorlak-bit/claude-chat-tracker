import type { ReactNode } from 'react';

/** One row of the left column: a topic, a group, a day. */
export function NavItem(props: { label: string; count?: number; current: boolean; dot?: ReactNode; onPick: () => void }) {
  return (
    <button type="button" className="tr-nav-item" aria-current={props.current ? 'page' : undefined} onClick={props.onPick}>
      {props.dot ?? <span className="tr-nav-gap" />}
      <span className="tr-nav-name" title={props.label}>
        {props.label}
      </span>
      {props.count !== undefined && <span className="tr-nav-count">{props.count}</span>}
    </button>
  );
}
