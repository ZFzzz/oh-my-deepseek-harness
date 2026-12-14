// The composer remains in ConversationRoot so switching out of the blank-draft
// phase does not remount its textarea.

import type { ReactNode, RefObject } from 'react'
import {
  IconChevronDownOutlineRegular, IconFolderCloseRegular, IconFolderOpenRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ConversationContentProps } from '../contract/slots.ts'
import css from './HeroShell.module.css'

/** The owner's locale seat type, passed to hero chrome as a plain prop. */
type HeroTranslate = ConversationContentProps['t']

/**
 * Basename label for the workspace chip (the shared derivation);
 * separator-only paths echo the raw cwd.
 * @param cwd - workspace directory path (non-empty).
 * @returns chip label.
 */
export function workspaceLabel(cwd: string): string {
  const base = workspaceTitleOf(cwd)
  return base !== '' ? base : cwd
}

/**
 * The workspace chip (folder + label + chevron), always interactive: before
 * the first message the workspace stays switchable — picking another one
 * moves the New Session flow to that workspace's blank session. Without a
 * label the chip renders its placeholder state: closed folder + the
 * "Choose workspace" call to action.
 * @param props.label - chip label (see {@link workspaceLabel}); omitted → placeholder.
 * @param props.menuOpen - menu expansion echo.
 * @param props.onClick - menu toggle.
 * @returns the chip button element.
 */
export function WorkspaceChip({ buttonRef, label, menuOpen = false, onClick, t }: {
  buttonRef?: RefObject<HTMLButtonElement>
  label?: string | undefined
  menuOpen?: boolean
  onClick?: () => void
  t: HeroTranslate
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={css.workspace}
      aria-label={t('hero.chooseWorkspace')}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onClick={onClick}
    >
      {label === undefined
        ? <IconFolderCloseRegular className={css.folder} size={16} />
        : <IconFolderOpenRegular className={css.folder} size={16} />}
      <span className={css.workspaceLabel}>{label ?? t('hero.chooseWorkspace')}</span>
      <IconChevronDownOutlineRegular className={css.chevron} size={12} />
    </button>
  )
}

/** Hero chrome props. The workspace row rides the InputBar accessory hole, not here. */
export interface HeroShellProps {
  /** The owner's locale seat, passed down as a plain prop. */
  t: HeroTranslate
  /** Authorized renderer for the hero brand-mark slot. */
  renderSlot: ConversationContentProps['renderSlot']
  /** Overlay content after the stack (modals). */
  children?: ReactNode
}

/**
 * The nousquest brand mark used by the New Session hero. It is decorative
 * and matches the app icon: a midnight tile, ivory orbital arc, and warm gold
 * beacon pointing out of the turn.
 * @returns the brand mark svg element.
 */
function HeroBrandMark() {
  return (
    <svg
      className={css.fish}
      width={48}
      height={48}
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="nq-hero-dawn" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#E8993F" />
          <stop offset="100%" stopColor="#F6CB5C" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="104" fill="#0D1526" />
      <g transform="translate(252 262) scale(1.45) translate(-120 -124)">
        <path
          d="M 186.8 97 A 72 72 0 1 1 147 57.2"
          stroke="#EAE3D2"
          strokeWidth="21"
          strokeLinecap="round"
        />
        <circle cx="120" cy="124" r="12.5" fill="url(#nq-hero-dawn)" />
        <line x1="176.6" y1="67.4" x2="214.8" y2="29.2" stroke="url(#nq-hero-dawn)" strokeWidth="21" strokeLinecap="round" />
        <polyline
          points="191.6,35.5 214.8,29.2 208.6,52.4"
          stroke="url(#nq-hero-dawn)"
          strokeWidth="21"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  )
}

/**
 * Render the hero chrome (headline only; no composer, no workspace row).
 * @param props - see {@link HeroShellProps}.
 * @returns the centered hero element tree.
 */
export function HeroShell({ t, renderSlot, children }: HeroShellProps) {
  return (
    <div className={css.root}>
      <div className={css.stack}>
        <div className={css.headline}>
          <span className={css.brandMark}>
            {renderSlot('conversation.hero.brand.mark', { size: 48, className: css.fish }, {
              fallback: <HeroBrandMark />,
            })}
          </span>
          <span className={css.titleGroup}>
            <span>{t('hero.headline')}</span>
          </span>
        </div>
        <div className={css.body}>
          {/* The composer remains mounted outside this component. */}
        </div>
      </div>
      {children}
    </div>
  )
}
