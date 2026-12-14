import type { CSSProperties } from 'react'

interface ButtonProps {
    label: string
    onClick?: () => void
    styles?: CSSProperties
    type?: 'basic' | 'primary'
    disabled?: boolean
}

const Button = ({ label, onClick, styles, type = 'basic', disabled = false }: ButtonProps) => (
    <button type="button" onClick={onClick} className={`ui-btn ui-btn--${type}`} style={styles} disabled={disabled}>
        {label}
    </button>
)

export default Button
