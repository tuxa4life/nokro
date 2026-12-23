import { useEffect, useState } from 'react'
import type { World } from '../scene/World.ts'
import { CONTROLS, isTouch } from './controlsHelp.ts'

const LINGER_MS = 6000

/** Shows the controls until the visitor has got going. The settings keep a copy. */
const KeyHints = ({ world }: { world: World }) => {
    const [visible, setVisible] = useState(true)

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const stop = world.onView(() => {
            if (world.moved) timer ??= setTimeout(() => setVisible(false), LINGER_MS)
        })
        return () => {
            stop()
            clearTimeout(timer)
        }
    }, [world])

    return (
        <div className={`hints ${visible ? '' : 'hints--gone'}`} aria-hidden={!visible}>
            {CONTROLS[isTouch ? 'touch' : 'desktop'].map(([keys, action]) => (
                <span key={keys}>
                    <kbd>{keys}</kbd> {action}
                </span>
            ))}
        </div>
    )
}

export default KeyHints
