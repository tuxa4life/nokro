import { DETAILS } from '../scene/facades.ts'
import { TIMES } from '../scene/moods.ts'
import type { WorldSettings } from '../scene/World.ts'
import { RADIUS } from '../settings.ts'
import Checkbox from './Checkbox.tsx'
import Choice from './Choice.tsx'
import { CONTROLS, isTouch } from './controlsHelp.ts'

const DETAIL_NAMES = { plain: 'Plain', colours: 'Colours', windows: 'Windows' }
const TIME_NAMES = { day: 'Day', sunset: 'Sunset', night: 'Night' }

interface SettingsPanelProps {
    settings: WorldSettings
    onChange: (settings: WorldSettings) => void
    buildings: number
}

const SettingsPanel = ({ settings, onChange, buildings }: SettingsPanelProps) => (
    <section className="panel settings" aria-label="Settings">
        <label className="settings__slider">
            <span>
                Building distance <b>{(settings.radius / 1000).toLocaleString('en', { maximumFractionDigits: 2 })} km</b>
            </span>
            <input
                type="range"
                {...RADIUS}
                value={settings.radius}
                onChange={(e) => onChange({ ...settings, radius: Number(e.target.value) })}
            />
            <small>Now showing {buildings.toLocaleString('en')} buildings. Lower it if moving feels slow.</small>
        </label>
        <div className="settings__choice">
            <span aria-hidden="true">Time of day</span>
            <Choice
                label="Time of day"
                options={TIMES}
                names={TIME_NAMES}
                value={settings.time}
                onChange={(time) => onChange({ ...settings, time })}
            />
        </div>
        <div className="settings__choice">
            <span aria-hidden="true">Building detail</span>
            <Choice
                label="Building detail"
                options={DETAILS}
                names={DETAIL_NAMES}
                value={settings.detail}
                onChange={(detail) => onChange({ ...settings, detail })}
            />
            <small>Windows, pitched roofs and most colours are imagined from each building's size.</small>
        </div>
        <Checkbox
            label="Real building colours"
            checked={settings.realColors}
            onChange={(realColors) => onChange({ ...settings, realColors })}
        />
        <Checkbox
            label="Distant skyline"
            checked={settings.skyline}
            onChange={(skyline) => onChange({ ...settings, skyline })}
        />
        <Checkbox label="Show trees" checked={settings.trees} onChange={(trees) => onChange({ ...settings, trees })} />
        <Checkbox label="Shiny water" checked={settings.water} onChange={(water) => onChange({ ...settings, water })} />
        <Checkbox label="Show hills" checked={!settings.flat} onChange={(on) => onChange({ ...settings, flat: !on })} />
        <Checkbox label="Show map on the ground" checked={settings.showMap} onChange={(showMap) => onChange({ ...settings, showMap })} />
        <dl className="settings__keys">
            {CONTROLS[isTouch ? 'touch' : 'desktop'].map(([keys, action]) => (
                <div key={keys}>
                    <dt>{keys}</dt>
                    <dd>{action}</dd>
                </div>
            ))}
        </dl>
    </section>
)

export default SettingsPanel
