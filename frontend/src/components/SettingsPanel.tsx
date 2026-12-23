import type { WorldSettings } from '../scene/World.ts'
import { RADIUS } from '../settings.ts'
import Checkbox from './Checkbox.tsx'
import { CONTROLS, isTouch } from './controlsHelp.ts'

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
