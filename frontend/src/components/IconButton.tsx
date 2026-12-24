import type { ComponentProps } from 'react'
import Icon from './Icon.tsx'

interface IconButtonProps {
    icon: ComponentProps<typeof Icon>['name']
    label: string
    onClick: () => void
    pressed?: boolean
    /** Draws a turning ring around the icon, or marks it with an exclamation mark. */
    state?: 'busy' | 'failed'
}

const IconButton = ({ icon, label, onClick, pressed, state }: IconButtonProps) => (
    <button
        type="button"
        className={`icon-btn ${state ? `icon-btn--${state}` : ''}`}
        aria-label={label}
        title={label}
        aria-pressed={pressed}
        aria-busy={state === 'busy' || undefined}
        onClick={onClick}
    >
        <Icon name={icon} />
    </button>
)

export default IconButton
