export const isTouch = window.matchMedia('(pointer: coarse)').matches

type Help = [keys: string, action: string][]

export const CONTROLS: Record<'desktop' | 'touch', Help> = {
    desktop: [
        ['W A S D', 'fly'],
        ['Right-drag', 'look around'],
        ['Left-drag', 'move the map'],
        ['Scroll', 'zoom'],
        ['Space / C', 'up / down'],
        ['Shift', 'faster'],
        ['Click', 'about a building'],
        ['/', 'search'],
    ],
    touch: [
        ['One finger', 'move the map'],
        ['Two fingers', 'look around'],
        ['Pinch', 'zoom'],
        ['Tap', 'about a building'],
    ],
}
