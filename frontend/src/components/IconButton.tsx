import type { ComponentProps } from 'react'
import Icon from './Icon.tsx'

interface IconButtonProps {
    icon: ComponentProps<typeof Icon>['name']
    label: string
    onClick: () => void
    pressed?: boolean
}

const IconButton = ({ icon, label, onClick, pressed }: IconButtonProps) => (
    <button type="button" className="icon-btn" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>
        <Icon name={icon} />
    </button>
)

export default IconButton
