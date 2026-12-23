const TEXT_FIELD = 'input[type=text], input[type=search], input:not([type]), textarea'
const CONTROL = 'input, select, button:focus-visible, a:focus-visible'

/** Whether a key press belongs to the focused element, so that no shortcut may take it. */
export const belongsToElement = ({ target, code }: KeyboardEvent): boolean => {
    if (!(target instanceof HTMLElement)) return false
    if (target.isContentEditable || target.matches(TEXT_FIELD)) return true
    // Sliders, checkboxes and buttons only need these. Flying goes on after using them.
    return (code === 'Space' || code.startsWith('Arrow')) && target.matches(CONTROL)
}
