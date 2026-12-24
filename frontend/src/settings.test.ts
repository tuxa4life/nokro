import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissSpeedTip, loadSettings, saveSettings, wantsSpeedTip } from './settings.ts'

const stored = new Map<string, string>()
beforeEach(() => {
    stored.clear()
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
    })
})
const store = (settings: object) => stored.set('nokro-settings', JSON.stringify(settings))

describe('settings', () => {
    it('show buildings as far as possible by default', () => {
        expect(loadSettings()).toEqual({
            radius: 5000,
            flat: false,
            showMap: true,
            trees: true,
            water: true,
            realColors: true,
            skyline: true,
            detail: 'windows',
            time: 'day',
        })
    })

    it('remember every choice', () => {
        const chosen = {
            radius: 1500,
            flat: true,
            showMap: false,
            trees: false,
            water: false,
            realColors: false,
            skyline: false,
            detail: 'colours',
            time: 'night',
        } as const
        saveSettings(chosen)
        expect(loadSettings()).toEqual(chosen)
    })

    it('survive nonsense and blocked storage', () => {
        store({ radius: 90_000 })
        expect(loadSettings().radius).toBe(5000)
        store({ detail: 'cartoon', time: 'noon' })
        expect(loadSettings()).toMatchObject({ detail: 'windows', time: 'day' })
        stored.set('nokro-settings', '{')
        expect(loadSettings().radius).toBe(5000)
        vi.stubGlobal('localStorage', undefined)
        expect(loadSettings().radius).toBe(5000)
        expect(() => saveSettings(loadSettings())).not.toThrow()
        expect(wantsSpeedTip()).toBe(true)
    })

    it('give the tip about speed until it is dismissed', () => {
        expect(wantsSpeedTip()).toBe(true)
        dismissSpeedTip()
        expect(wantsSpeedTip()).toBe(false)
    })
})
