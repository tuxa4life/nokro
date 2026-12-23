import { areaKey, EXPORT_FORMATS, type ExportFormat, type GeoBounds } from '@atlas/shared'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { MapContainer, TileLayer } from 'react-leaflet'
import { exportArea } from '../api/client.ts'
import { useError } from '../context/ErrorContext.tsx'
import { TILE_URL } from '../scene/tiles.ts'
import AreaSelector from './AreaSelector.tsx'
import Button from './Button.tsx'
import Checkbox from './Checkbox.tsx'
import IconButton from './IconButton.tsx'

const FORMAT_NAMES: Record<ExportFormat, string> = { gltf: 'glTF', stl: 'STL', obj: 'OBJ' }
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

interface ExportDialogProps {
    center: { lat: number; lon: number }
    onClose: () => void
}

const ExportDialog = ({ center, onClose }: ExportDialogProps) => {
    const { showError } = useError()
    const [selecting, setSelecting] = useState(false)
    const [area, setArea] = useState<GeoBounds>(() => areaAround(center))
    const [format, setFormat] = useState<ExportFormat>('gltf')
    const [hills, setHills] = useState(true)
    const [progress, setProgress] = useState('')
    const requestRef = useRef<AbortController>(undefined)

    useEffect(() => () => requestRef.current?.abort(), [])
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [onClose])

    const download = async () => {
        // Leaflet keeps counting past 180° when the map is dragged around the world.
        const turns = Math.floor((area.west + 180) / 360) * 360
        const key = areaKey({ ...area, west: area.west - turns, east: area.east - turns })
        const request = new AbortController()
        requestRef.current = request
        setProgress('Contacting the server...')
        try {
            const { signal } = request
            const { file, notices } = await exportArea({ key, format, elevation: hills, signal, onProgress: setProgress })
            save(file, `buildings.${format}`)
            if (notices.length > 0) showError(notices.join(' '), 6000)
        } catch (error) {
            if (!request.signal.aborted) showError((error as Error).message, 5000)
        } finally {
            if (!request.signal.aborted) setProgress('')
        }
    }

    return (
        <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
            <section className="panel dialog" role="dialog" aria-modal="true" aria-label="Export buildings">
                <header>
                    <h2>Export buildings as a 3D file</h2>
                    <IconButton icon="close" label="Close" onClick={onClose} />
                </header>
                <div className="dialog__map">
                    <MapContainer center={[center.lat, center.lon]} zoom={14} style={{ height: '100%', cursor: selecting ? 'crosshair' : 'grab' }}>
                        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url={TILE_URL} />
                        <AreaSelector
                            isSelecting={selecting}
                            selectedArea={area}
                            onAreaSelected={(selected) => {
                                setArea(selected)
                                setSelecting(false)
                            }}
                        />
                    </MapContainer>
                    <div className="dialog__select">
                        <Button
                            label={selecting ? 'Drag over the map...' : 'Select another area'}
                            type={selecting ? 'basic' : 'primary'}
                            onClick={() => setSelecting(!selecting)}
                        />
                    </div>
                </div>
                <footer>
                    <fieldset className="formats">
                        <legend className="visually-hidden">File format</legend>
                        {EXPORT_FORMATS.map((option) => (
                            <label key={option}>
                                <input type="radio" name="format" checked={format === option} onChange={() => setFormat(option)} />
                                <span>{FORMAT_NAMES[option]}</span>
                            </label>
                        ))}
                    </fieldset>
                    <Checkbox label="Follow the hills" checked={hills} onChange={setHills} />
                    <Button label={progress || 'Download'} type="primary" disabled={progress !== ''} onClick={download} />
                </footer>
            </section>
        </div>
    )
}

export default ExportDialog
