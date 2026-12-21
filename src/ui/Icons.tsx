import type { ReactNode } from 'react';

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const TAB_ICONS = {
  connect: (
    <Icon>
      <path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9" />
    </Icon>
  ),
  tiles: (
    <Icon>
      <path d="M4.5 18a9 9 0 1 1 15 0M12 13l4-4.5" />
    </Icon>
  ),
  all: (
    <Icon>
      <path d="M4 6h10M18 6h2M4 12h10M18 12h2M4 18h10M18 18h2" />
    </Icon>
  ),
  trends: (
    <Icon>
      <path d="M4 4v16h16M8 15l4-5 3 2.5L20 7" />
    </Icon>
  ),
};
