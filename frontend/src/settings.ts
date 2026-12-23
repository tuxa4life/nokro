import type { WorldSettings } from './scene/World.ts'

const STORAGE_KEY = 'atlas-settings'
export const RADIUS = { min: 500, max: 4000, step: 250 }

const DEFAULTS: WorldSettings = { radius: 1500, flat: false, showMap: true }

export const loadSettings = (): WorldSettings => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<WorldSettings>
        const radius = Math.min(RADIUS.max, Math.max(RADIUS.min, Number(saved.radius) || DEFAULTS.radius))
        return { ...DEFAULTS, ...saved, radius }
    } catch {
        return DEFAULTS // storage is blocked or holds something else
    }
}

export const saveSettings = (settings: WorldSettings): void => {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    } catch {
        // Private windows may refuse. The settings still apply until the page closes.
    }
}
