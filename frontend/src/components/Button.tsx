import type { CSSProperties } from 'react'

interface ButtonProps {
    label: string
    onClick?: () => void
    styles?: CSSProperties
    type?: 'basic' | 'primary' | 'danger'
    disabled?: boolean
    autoFocus?: boolean
}

const Button = ({ label, onClick, styles, type = 'basic', disabled = false, autoFocus }: ButtonProps) => (
    <button type="button" onClick={onClick} className={`ui-btn ui-btn--${type}`} style={styles} disabled={disabled} autoFocus={autoFocus}>
        {label}
    </button>
)

export default Button
