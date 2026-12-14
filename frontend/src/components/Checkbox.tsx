interface CheckboxProps {
    label: string
    checked: boolean
    onChange: (checked: boolean) => void
}

const Checkbox = ({ label, checked, onChange }: CheckboxProps) => (
    <label className="ui-checkbox">
        <input
            type="checkbox"
            className="ui-checkbox__box"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
        />
        <span className="ui-checkbox__label">{label}</span>
    </label>
)

export default Checkbox
