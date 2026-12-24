import { DETAILS } from './scene/facades.ts'
import { TIMES } from './scene/moods.ts'
import type { WorldSettings } from './scene/World.ts'

const STORAGE_KEY = 'nokro-settings'
const TIP_KEY = 'nokro-speed-tip'
export const RADIUS = { min: 500, max: 5000, step: 250 }

const DEFAULTS: WorldSettings = {
    radius: RADIUS.max,
    flat: false,
    showMap: true,
    trees: true,
    water: true,
    realColors: true,
    skyline: true,
    detail: 'windows',
    time: 'day',
}

export const loadSettings = (): WorldSettings => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<WorldSettings>
        const radius = Math.min(RADIUS.max, Math.max(RADIUS.min, Number(saved.radius) || DEFAULTS.radius))
        const detail = DETAILS.find((known) => known === saved.detail) ?? DEFAULTS.detail
        const time = TIMES.find((known) => known === saved.time) ?? DEFAULTS.time
        return { ...DEFAULTS, ...saved, radius, detail, time }
    } catch {
        return DEFAULTS // storage is blocked or holds something else
    }
}

const save = (key: string, value: unknown): void => {
    try {
        localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // Private windows may refuse. The settings still apply until the page closes.
    }
}

export const saveSettings = (settings: WorldSettings): void => save(STORAGE_KEY, settings)

/** Whether to explain what to do when it is slow: until the visitor has seen it once. */
export const wantsSpeedTip = (): boolean => {
    try {
        return localStorage.getItem(TIP_KEY) === null
    } catch {
        return true
    }
}

export const dismissSpeedTip = (): void => save(TIP_KEY, 'seen')
