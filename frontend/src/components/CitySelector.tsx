import type { ExportFormat, Place } from '@atlas/shared'
import { useEffect, useState } from 'react'
import { exportModel, nearestPlace } from '../api/client.ts'
import { useData } from '../context/DataContext.tsx'
import { useError } from '../context/ErrorContext.tsx'
import Tab from '../icons/tab.svg?react'
import Button from './Button.tsx'
import Checkbox from './Checkbox.tsx'
import SearchBar from './SearchBar.tsx'

const isTypingTarget = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)

const download = (file: Blob, name: string) => {
    const link = document.createElement('a')
    link.download = name
    link.href = URL.createObjectURL(file)
    link.click()
    URL.revokeObjectURL(link.href)
}

const toFileName = (name: string) => name.trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').toLowerCase() || 'model'

const CitySelector = ({ setMapOpen }: { setMapOpen: (open: boolean) => void }) => {
    const { selectModel, model, modelName, elevated, setElevated, showMap, setShowMap } = useData()
    const { showError, setLoaderMessage, setLoaderState } = useError()
    const [open, setOpen] = useState(true)

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Only toggle the panel when the user isn't typing, so Tab keeps
            // moving focus normally inside the search box and other fields.
            if (e.key !== 'Tab' || isTypingTarget(e.target)) return
            e.preventDefault()
            setOpen((prev) => !prev)
        }

        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [])

    const selectPlace = (place: Place) => selectModel(place.key, place.name)

    const showLoader = (message: string) => {
        setLoaderState(true)
        setLoaderMessage(message)
    }
    const hideLoader = () => {
        setLoaderState(false)
        setLoaderMessage('')
    }

    const useMyLocation = () => {
        if (!navigator.geolocation) {
            showError('Geolocation is not supported by your browser.')
            return
        }

        showLoader('Locating you...')
        navigator.geolocation.getCurrentPosition(
            async ({ coords }) => {
                try {
                    const place = await nearestPlace(coords.latitude, coords.longitude)
                    hideLoader()
                    selectPlace(place)
                } catch (error) {
                    hideLoader()
                    showError((error as Error).message)
                }
            },
            (error) => {
                hideLoader()
                showError(`Location error: ${error.message}`)
            },
            { timeout: 10000 },
        )
    }

    const handleExport = async (format: ExportFormat) => {
        if (!model) {
            showError('Generate a model first.')
            return
        }

        showLoader('Exporting model...')
        try {
            download(await exportModel(model.key, format, elevated), `${toFileName(modelName)}.${format}`)
        } catch (error) {
            showError(`Export failed: ${(error as Error).message}`)
        } finally {
            hideLoader()
        }
    }

    return (
        <div style={{ zIndex: 1, position: 'fixed', top: '10px', right: '10px', padding: '20px 20px', backgroundColor: 'rgba(255, 255, 255, 0.6)', backdropFilter: 'blur(5px)', borderRadius: '3px', maxWidth: '80vw', transform: `translateX(${open ? '0px' : '101%'})`, transition: '.3s all', boxShadow: '0 2px 6px rgba(0,0,0,0.2)' }}>
            <button
                type="button"
                onClick={() => setOpen((prev) => !prev)}
                aria-label={open ? 'Collapse panel' : 'Expand panel'}
                aria-expanded={open}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.8)')}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.6)')}
                style={{ boxShadow: '0 2px 3px rgba(0,0,0,0.2)', transition: '.5s all', width: '30px', height: '30px', left: '-35px', position: 'absolute', top: '0', backgroundColor: 'rgba(255, 255, 255, 0.6)', backdropFilter: 'blur(5px)', border: 'none', borderRadius: '3px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
            >
                <Tab style={{ width: '20px', height: '20px', scale: open ? '1' : '-1' }} />
            </button>

            <div style={{ margin: '0 0 8px 0' }}>
                <h4>Search for a city</h4>
                <SearchBar placeholder="Search for a city..." onSelect={selectPlace} />
                <p style={{ margin: '6px 0 0 0', fontSize: '11px', color: '#666' }}>
                    Map tiles &amp; data &copy; OpenStreetMap contributors &middot; Search by Photon
                    <br />
                    Terrain by Mapzen / AWS Terrain Tiles
                </p>
            </div>

            <Button label="Use my location" onClick={useMyLocation} />

            <div style={{ margin: '16px 0 0 0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <Checkbox label="Ignore elevation" checked={!elevated} onChange={(checked) => setElevated(!checked)} />
                <Checkbox label="Show map ground" checked={showMap} onChange={setShowMap} />
            </div>

            <Button type="primary" label="Select from the map" onClick={() => setMapOpen(true)} />

            <div style={{ marginTop: '10px' }}>
                <h4 style={{ margin: '10px 0 0 0', fontSize: '13px', color: '#444' }}>Export model</h4>
                <div style={{ display: 'flex', gap: '8px' }}>
                    <Button label=".glTF" onClick={() => handleExport('gltf')} />
                    <Button label=".STL" onClick={() => handleExport('stl')} />
                    <Button label=".OBJ" onClick={() => handleExport('obj')} />
                </div>
            </div>
        </div>
    )
}

export default CitySelector
