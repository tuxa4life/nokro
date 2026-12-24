import { areaKey, EXPORT_FORMATS, type ExportFormat, type GeoBounds } from '@nokro/shared'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { MapContainer, TileLayer } from 'react-leaflet'
import { exportArea } from '../api/client.ts'
import { useError } from '../context/ErrorContext.tsx'
import { TILE_URL } from '../scene/tiles.ts'
import AreaSelector from './AreaSelector.tsx'
import { AREA_SHAPES, fitShape, type AreaShape } from './areaShapes.ts'
import Button from './Button.tsx'
import Checkbox from './Checkbox.tsx'
import Choice from './Choice.tsx'
import IconButton from './IconButton.tsx'

const FORMAT_NAMES: Record<ExportFormat, string> = { gltf: 'glTF', stl: 'STL', obj: 'OBJ' }
const SHAPE_NAMES: Record<AreaShape, string> = { rectangle: 'Rectangle', square: 'Square', circle: 'Circle' }
/** Half the side of the area suggested at first. */
const SUGGESTED_METRES = 500

const areaAround = ({ lat, lon }: { lat: number; lon: number }): GeoBounds => {
    const north = SUGGESTED_METRES / 111_320
    const east = north / Math.cos((lat * Math.PI) / 180)
    return { south: lat - north, west: lon - east, north: lat + north, east: lon + east }
}

const save = (file: Blob, name: string) => {
    const link = document.createElement('a')
    link.download = name
    link.href = URL.createObjectURL(file)
    link.click()
    URL.revokeObjectURL(link.href)
}

export interface ExportJob {
    format: ExportFormat
    /** What is being done, or what went wrong. */
    message: string
    failed: boolean
}

interface ExportDialogProps {
    center: { lat: number; lon: number }
    minimized: boolean
    /** The current download, or the last one if that failed. */
    job: ExportJob | null
    onJob: (job: ExportJob | null) => void
    onMinimize: () => void
    onDownloaded: () => void
    /** Also cancels a download that is still going on. */
    onClose: () => void
}

const ExportDialog = ({ center, minimized, job, onJob, onMinimize, onDownloaded, onClose }: ExportDialogProps) => {
    const { showError } = useError()
    const [selecting, setSelecting] = useState(false)
    const [shape, setShape] = useState<AreaShape>('rectangle')
    const [area, setArea] = useState<GeoBounds>(() => areaAround(center))
    const [format, setFormat] = useState<ExportFormat>('gltf')
    const [terrain, setTerrain] = useState(true)
    const downloading = job !== null && !job.failed
    const [askedToCancel, setAskedToCancel] = useState(false)
    const asking = askedToCancel && downloading // no longer once the file has arrived
    const requestRef = useRef<AbortController>(undefined)

    useEffect(() => () => requestRef.current?.abort(), [])
    const close = () => (downloading ? setAskedToCancel(true) : onClose())
    useEffect(() => {
        if (minimized) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return
            if (asking) setAskedToCancel(false)
            else close()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    })
    useEffect(() => {
        if (!downloading) return
        // Closing the tab cancels as well. Here the browser asks, in its own words.
        const onLeave = (e: BeforeUnloadEvent) => e.preventDefault()
        window.addEventListener('beforeunload', onLeave)
        return () => window.removeEventListener('beforeunload', onLeave)
    }, [downloading])

    const changeShape = (changed: AreaShape) => {
        setShape(changed)
        setArea(fitShape(changed, area))
    }

    const download = async () => {
        // Leaflet keeps counting past 180° when the map is dragged around the world.
        const turns = Math.floor((area.west + 180) / 360) * 360
        const key = areaKey({ ...area, west: area.west - turns, east: area.east - turns }, shape === 'circle')
        const request = new AbortController()
        const { signal } = request
        requestRef.current = request
        const onProgress = (message: string) => {
            if (!signal.aborted) onJob({ format, message, failed: false })
        }
        setAskedToCancel(false)
        onProgress('Contacting the server...')
        try {
            const { file, notices } = await exportArea({ key, format, terrain, signal, onProgress })
            save(file, `buildings.${format}`)
            showError([`Your ${FORMAT_NAMES[format]} file is ready.`, ...notices].join(' '), notices.length > 0 ? 6000 : 3000)
            onJob(null)
            onDownloaded()
        } catch (error) {
            if (signal.aborted) return
            const { message } = error as Error
            showError(message, 5000)
            onJob({ format, message, failed: true })
        }
    }

    return (
        // Hidden rather than removed, which would cancel the download and forget the map.
        <div className={`backdrop ${minimized ? 'backdrop--hidden' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
            <section className="panel dialog" role="dialog" aria-modal="true" aria-label="Export as a 3D file">
                <header>
                    <h2>Export as a 3D file</h2>
                    <div className="dialog__window">
                        {downloading && <IconButton icon="minimize" label="Minimize and keep downloading" onClick={onMinimize} />}
                        <IconButton icon="close" label={downloading ? 'Cancel the download' : 'Close'} onClick={close} />
                    </div>
                </header>
                <div className={`dialog__map ${selecting ? 'dialog__map--selecting' : ''}`}>
                    <MapContainer center={[center.lat, center.lon]} zoom={14} style={{ height: '100%' }}>
                        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url={TILE_URL} />
                        <AreaSelector
                            isSelecting={selecting}
                            shape={shape}
                            selectedArea={area}
                            onAreaSelected={(selected) => {
                                setArea(selected)
                                setSelecting(false)
                            }}
                        />
                    </MapContainer>
                    <div className="dialog__select">
                        <Choice label="Shape of the area" options={AREA_SHAPES} names={SHAPE_NAMES} value={shape} onChange={changeShape} />
                        <Button
                            label={!selecting ? 'Select another area' : shape === 'circle' ? 'Drag from the middle...' : 'Drag over the map...'}
                            type={selecting ? 'basic' : 'primary'}
                            onClick={() => setSelecting(!selecting)}
                        />
                    </div>
                </div>
                <footer>
                    <Choice label="File format" options={EXPORT_FORMATS} names={FORMAT_NAMES} value={format} onChange={setFormat} />
                    <Checkbox label="Include terrain" checked={terrain} onChange={setTerrain} />
                    <Button label={downloading ? job.message : 'Download'} type="primary" disabled={downloading} onClick={download} />
                </footer>
                {asking && (
                    <div className="dialog__question">
                        <section className="panel" role="alertdialog" aria-modal="true" aria-labelledby="cancel-title" aria-describedby="cancel-text">
                            <h3 id="cancel-title">Cancel the download?</h3>
                            <p id="cancel-text">Are you sure you want to cancel the download? The file is still being made.</p>
                            <div className="dialog__answers">
                                <Button label="Keep downloading" autoFocus onClick={() => setAskedToCancel(false)} />
                                <Button label="Yes, cancel it" type="danger" onClick={onClose} />
                            </div>
                        </section>
                    </div>
                )}
            </section>
        </div>
    )
}

export default ExportDialog
