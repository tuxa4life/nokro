import { useId } from 'react'

interface ChoiceProps<T extends string> {
    label: string
    options: readonly T[]
    names: Record<T, string>
    value: T
    onChange: (value: T) => void
}

/** A few options side by side, one of them chosen. */
const Choice = <T extends string>({ label, options, names, value, onChange }: ChoiceProps<T>) => {
    const group = useId()
    return (
        <fieldset className="choice">
            <legend className="visually-hidden">{label}</legend>
            {options.map((option) => (
                <label key={option}>
                    <input type="radio" name={group} checked={value === option} onChange={() => onChange(option)} />
                    <span>{names[option]}</span>
                </label>
            ))}
        </fieldset>
    )
}

export default Choice
