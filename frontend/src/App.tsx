import type { Place } from '@nokro/shared'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import BuildingCard from './components/BuildingCard.tsx'
import IconButton from './components/IconButton.tsx'
import KeyHints from './components/KeyHints.tsx'
import Message from './components/Message.tsx'
import Minimap from './components/Minimap.tsx'
import SearchBar from './components/SearchBar.tsx'
import SettingsPanel from './components/SettingsPanel.tsx'
import SpeedTip from './components/SpeedTip.tsx'
import type { ExportJob } from './components/ExportDialog.tsx'
import { useError } from './context/ErrorContext.tsx'
import { DEFAULT_VIEW, locate } from './location.ts'
import type { PickedBuilding } from './scene/Buildings.ts'
import { formatView, lookedAt, parseView, viewOf, type View } from './scene/view.ts'
import { World, type WorldSettings, type WorldStatus } from './scene/World.ts'
import { dismissSpeedTip, loadSettings, saveSettings, wantsSpeedTip } from './settings.ts'

// Leaflet is only needed once something gets exported.
const ExportDialog = lazy(() => import('./components/ExportDialog.tsx'))

/** How long to wait for an answer to "may this site know your location?". */
const LOCATION_PATIENCE_MS = 5000
const ADDRESS_DELAY_MS = 400

const App = () => {
    const { showError } = useError()
    const sceneRef = useRef<HTMLDivElement>(null)
    const [start, setStart] = useState<View | null>(() => parseView(location.hash))
    const [world, setWorld] = useState<World | null>(null)
    const [settings, setSettings] = useState(loadSettings)
    const [status, setStatus] = useState<WorldStatus>({ loading: false, struggling: false, buildings: 0 })
    const [picked, setPicked] = useState<PickedBuilding | null>(null)
    const [settingsOpen, setSettingsOpen] = useState(false)
    const [tipOpen, setTipOpen] = useState(wantsSpeedTip)
    const [exporting, setExporting] = useState<{ center: { lat: number; lon: number }; minimized: boolean } | null>(null)
    const [job, setJob] = useState<ExportJob | null>(null)

    // Without a position in the address, start where the visitor is.
    const worldRef = useRef<World>(null)
    useEffect(() => {
        if (start) return
        const patience = setTimeout(() => setStart(DEFAULT_VIEW), LOCATION_PATIENCE_MS)
        locate().then(
            (here) => {
                clearTimeout(patience)
                if (!worldRef.current) setStart(here)
                // Answered late: go there, unless they are already exploring.
                else if (!worldRef.current.moved) worldRef.current.jumpTo(here)
            },
            () => {
                clearTimeout(patience)
                setStart((view) => view ?? DEFAULT_VIEW)
            },
        )
        return () => clearTimeout(patience)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only on arrival
    }, [])

    useEffect(() => {
        if (!start) return
        const created = new World(sceneRef.current!, start, loadSettings(), { onStatus: setStatus, onPick: setPicked })
        worldRef.current = created
        setWorld(created)
        return () => created.dispose()
    }, [start])

    // The address always describes the current view, and opening one goes there.
    useEffect(() => {
        if (!world) return
        let timer: ReturnType<typeof setTimeout> | undefined
        const stop = world.onView(() => {
            // Not on every frame: browsers limit how often the address may change.
            timer ??= setTimeout(() => {
                timer = undefined
                const address = formatView(world.view)
                if (address !== location.hash) history.replaceState(null, '', address)
            }, ADDRESS_DELAY_MS)
        })
        const onHashChange = () => {
            const view = parseView(location.hash)
            if (view) world.jumpTo(view)
        }
        window.addEventListener('hashchange', onHashChange)
        return () => {
            stop()
            clearTimeout(timer)
            window.removeEventListener('hashchange', onHashChange)
        }
    }, [world])

    const exportOpen = exporting !== null && !exporting.minimized
    useEffect(() => world?.setEnabled(!exportOpen), [world, exportOpen])

    const changeSettings = (changed: WorldSettings) => {
        setSettings(changed)
        saveSettings(changed)
        world?.applySettings(changed)
    }

    const goToMe = async () => {
        try {
            world?.jumpTo(await locate())
        } catch (error) {
            showError((error as Error).message)
        }
    }

    const share = async () => {
        if (!world) return
        history.replaceState(null, '', formatView(world.view))
        try {
            await navigator.clipboard.writeText(location.href)
            showError('Link to this view copied.')
        } catch {
            showError('Copy the link from the address bar to share this view.')
        }
    }

    const closeCard = useCallback(() => {
        world?.clearPick()
        setPicked(null)
    }, [world])
    const closeExport = () => {
        setExporting(null)
        setJob(null)
    }
    const minimizeExport = (minimized: boolean) => setExporting((current) => current && { ...current, minimized })
    const openExport = () => {
        // There is one export at a time, so this brings back a minimized one.
        if (exporting) minimizeExport(false)
        else if (world) setExporting({ center: lookedAt(world.view), minimized: false })
    }

    const closeTip = () => {
        setTipOpen(false)
        dismissSpeedTip()
    }
    const toggleSettings = () => {
        setSettingsOpen(!settingsOpen)
        closeTip()
    }

    const exportState = job && (job.failed ? 'failed' : 'busy')
    const exportLabel = !job ? 'Export as a 3D file' : `${job.failed ? 'Export failed' : 'Downloading'}: ${job.message} Click to show.`

    return (
        <main ref={sceneRef} className="scene">
            <div className="topbar">
                <div className="panel topbar__tools">
                    <SearchBar onSelect={(place: Place) => world?.jumpTo(viewOf(place.lat, place.lon))} />
                    <IconButton icon="locate" label="Go to my location" onClick={goToMe} />
                    <IconButton icon="share" label="Copy a link to this view" onClick={share} />
                    <IconButton icon="download" label={exportLabel} state={exportState ?? undefined} onClick={openExport} />
                    <IconButton icon="settings" label="Settings and controls" pressed={settingsOpen} onClick={toggleSettings} />
                </div>
                {tipOpen && world && <SpeedTip onOpenSettings={toggleSettings} onDismiss={closeTip} />}
                {settingsOpen && <SettingsPanel settings={settings} onChange={changeSettings} buildings={status.buildings} />}
                <div role="status" className={`status ${!start || status.loading || status.struggling ? '' : 'status--idle'}`}>
                    {!start ? 'Finding your location...' : status.struggling ? 'Part of the map is not loading. Trying again...' : 'Loading buildings...'}
                </div>
                {!exportOpen && <Message />}
            </div>
            {/* The toolbar is behind the export window, but what it has to say should not be. */}
            {exportOpen && (
                <div className="topbar topbar--front">
                    <Message />
                </div>
            )}

            {world && <Minimap world={world} radius={settings.radius} />}
            {world && <KeyHints world={world} />}
            {picked && <BuildingCard building={picked} onClose={closeCard} />}
            <p className="credits">
                © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors ·{' '}
                <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> ©{' '}
                <a href="https://openmaptiles.org" target="_blank" rel="noreferrer">OpenMapTiles</a>
                <span> · Search by Photon · Terrain by Mapzen</span>
            </p>

            {exporting && (
                <Suspense fallback={null}>
                    <ExportDialog
                        {...exporting}
                        job={job}
                        onJob={setJob}
                        onMinimize={() => minimizeExport(true)}
                        onDownloaded={() => setExporting((current) => (current?.minimized ? null : current))}
                        onClose={closeExport}
                    />
                </Suspense>
            )}
        </main>
    )
}

export default App
