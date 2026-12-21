import { useId } from 'react';
import type { ClanCrest } from '../types/world';

const INK = '#3b2f24';
const CREAM = '#FAF4E4';

function getShieldPath(shield: ClanCrest['shield']): string {
  switch (shield) {
    case 'round':
      return 'M18 3.5 A14.5 14.5 0 1 1 17.99 3.5 Z';
    case 'kite':
      return 'M18 3 C26 3 31 7.2 31 13.5 C31 23 24.5 31.8 18 37.2 C11.5 31.8 5 23 5 13.5 C5 7.2 10 3 18 3 Z';
    case 'banner':
      return 'M5.5 3.5 L30.5 3.5 L30.5 35.8 L18 28.8 L5.5 35.8 Z';
    case 'heater':
    default:
      return 'M5.5 4.2 L30.5 4.2 L30.5 19.2 C30.5 27.8 24.6 33.4 18 36.8 C11.4 33.4 5.5 27.8 5.5 19.2 Z';
  }
}

function renderPattern(crest: ClanCrest) {
  const { pattern, secondaryColor } = crest;
  switch (pattern) {
    case 'split':
      return <rect x="18" y="0" width="18" height="40" fill={secondaryColor} fillOpacity="0.82" />;
    case 'chevron':
      return (
        <path
          d="M2 27 L18 15 L34 27 L34 34 L18 22 L2 34 Z"
          fill={secondaryColor}
          fillOpacity="0.86"
        />
      );
    case 'cross':
      return (
        <>
          <rect x="14.5" y="0" width="7" height="40" fill={secondaryColor} fillOpacity="0.84" />
          <rect x="0" y="15.5" width="36" height="7" fill={secondaryColor} fillOpacity="0.84" />
        </>
      );
    case 'band':
      return (
        <path
          d="M-2 30 L28 0 L38 6 L8 36 Z"
          fill={secondaryColor}
          fillOpacity="0.84"
        />
      );
    case 'solid':
    default:
      return (
        <path
          d="M4 4 L32 4 L32 13 C24 10 12 10 4 13 Z"
          fill={secondaryColor}
          fillOpacity="0.28"
        />
      );
  }
}

function renderSymbol(symbol: ClanCrest['symbol']) {
  switch (symbol) {
    case 'oak':
      return (
        <g stroke={INK} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
          <path
            d="M18 9.2 C21.8 9.2 24.6 12 24.2 15.2 C26.2 16.4 26 20 23.4 21.2 C21.8 22 20 21.8 18 21.4 C16 21.8 14.2 22 12.6 21.2 C10 20 9.8 16.4 11.8 15.2 C11.4 12 14.2 9.2 18 9.2 Z"
            fill={CREAM}
          />
          <path d="M18 19.5 L18 27.8 M15.4 27.8 L20.6 27.8" fill="none" strokeWidth="2" />
        </g>
      );
    case 'flame':
      return (
        <path
          d="M18 9 C21.8 13.6 24.4 17 24.4 21.2 C24.4 24.9 21.6 27.6 18 27.6 C14.4 27.6 11.6 24.9 11.6 21.2 C11.6 18.2 13.3 15.6 14.8 13.6 C15.1 15.8 16.2 16.5 16.8 15.6 C17.6 14.4 17.2 11.2 18 9 Z"
          fill={CREAM}
          stroke={INK}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      );
    case 'antler':
      return (
        <g fill="none" stroke={CREAM} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 25.5 C16.5 21 12.5 19.5 11.5 14 M13.5 18.2 L10.2 16.6 M12.2 15.4 L14.8 12.4" stroke={INK} strokeWidth="4.2" />
          <path d="M18 25.5 C19.5 21 23.5 19.5 24.5 14 M22.5 18.2 L25.8 16.6 M23.8 15.4 L21.2 12.4" stroke={INK} strokeWidth="4.2" />
          <path d="M18 25.5 C16.5 21 12.5 19.5 11.5 14 M13.5 18.2 L10.2 16.6 M12.2 15.4 L14.8 12.4" stroke={CREAM} strokeWidth="1.9" />
          <path d="M18 25.5 C19.5 21 23.5 19.5 24.5 14 M22.5 18.2 L25.8 16.6 M23.8 15.4 L21.2 12.4" stroke={CREAM} strokeWidth="1.9" />
        </g>
      );
    case 'wheat':
      return (
        <g stroke={INK} strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 27.6 L18 11.2" fill="none" stroke={INK} strokeWidth="2.2" />
          <ellipse cx="15" cy="14" rx="2.1" ry="3.2" transform="rotate(-28 15 14)" fill={CREAM} />
          <ellipse cx="21" cy="14" rx="2.1" ry="3.2" transform="rotate(28 21 14)" fill={CREAM} />
          <ellipse cx="14.6" cy="19.2" rx="2.1" ry="3.2" transform="rotate(-28 14.6 19.2)" fill={CREAM} />
          <ellipse cx="21.4" cy="19.2" rx="2.1" ry="3.2" transform="rotate(28 21.4 19.2)" fill={CREAM} />
          <ellipse cx="18" cy="10.8" rx="1.9" ry="2.8" fill={CREAM} />
        </g>
      );
    case 'star':
      return (
        <path
          d="M18 8.8 L20.4 15.6 L27.2 18 L20.4 20.4 L18 27.2 L15.6 20.4 L8.8 18 L15.6 15.6 Z"
          fill={CREAM}
          stroke={INK}
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      );
    case 'wave':
      return (
        <g fill="none" strokeLinecap="round">
          <path d="M9.5 15.8 Q13.8 11.8 18 15.8 T26.5 15.8" stroke={INK} strokeWidth="4.2" />
          <path d="M9.5 22.4 Q13.8 18.4 18 22.4 T26.5 22.4" stroke={INK} strokeWidth="4.2" />
          <path d="M9.5 15.8 Q13.8 11.8 18 15.8 T26.5 15.8" stroke={CREAM} strokeWidth="2" />
          <path d="M9.5 22.4 Q13.8 18.4 18 22.4 T26.5 22.4" stroke={CREAM} strokeWidth="2" />
        </g>
      );
    case 'axe':
      return (
        <g stroke={INK} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
          <path d="M12.2 26.8 L23.5 11.6" fill="none" stroke={INK} strokeWidth="3.6" />
          <path d="M12.2 26.8 L23.5 11.6" fill="none" stroke={CREAM} strokeWidth="1.6" />
          <path
            d="M19.5 12.2 C23 11.5 25.8 13.6 26.2 17.2 C23.4 17.8 20.8 17 18.6 15.2 Z"
            fill={CREAM}
          />
        </g>
      );
    case 'bird':
    default:
      return (
        <path
          d="M9 17.5 C12.4 12.6 16 14 18 17.8 C20 14 23.6 12.6 27 17.5 C23.8 17.4 20.8 19.4 18 23.4 C15.2 19.4 12.2 17.4 9 17.5 Z"
          fill={CREAM}
          stroke={INK}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      );
  }
}

export interface ClanCrestSvgProps {
  crest: ClanCrest;
  size?: number;
  title?: string;
  className?: string;
}

/**
 * Brasão procedural em SVG no estilo livro ilustrado (`#3b2f24`), leve e nítido em qualquer DPI.
 */
export function ClanCrestSvg({ crest, size = 28, title, className = '' }: ClanCrestSvgProps) {
  const clipId = useId().replace(/:/g, '');
  const shieldPath = getShieldPath(crest.shield);

  return (
    <svg
      viewBox="0 0 36 40"
      width={size}
      height={Math.round(size * (40 / 36))}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={`shrink-0 ${className}`}
    >
      {title && <title>{title}</title>}
      <defs>
        <clipPath id={clipId}>
          <path d={shieldPath} />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect x="0" y="0" width="36" height="40" fill={crest.primaryColor} />
        {renderPattern(crest)}
        {renderSymbol(crest.symbol)}
      </g>

      <path
        d={shieldPath}
        fill="none"
        stroke={INK}
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}
