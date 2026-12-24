import { circleWithin, metresPerWorldUnit, worldToLonLat, type GeoBounds } from '@nokro/shared'
import type { LatLng } from 'leaflet'
import { useState } from 'react'
import { Circle, Rectangle, useMap, useMapEvents } from 'react-leaflet'
import { areaBetween, type AreaShape } from './areaShapes.ts'

interface AreaSelectorProps {
    isSelecting: boolean
    shape: AreaShape
    selectedArea: GeoBounds
    onAreaSelected: (area: GeoBounds) => void
}

const STYLE = { color: 'black', weight: 2, fillOpacity: 0.2 }

const AreaSelector = ({ isSelecting, shape, selectedArea, onAreaSelected }: AreaSelectorProps) => {
    const [drag, setDrag] = useState<[from: LatLng, to: LatLng] | null>(null)
    const map = useMap()

    useMapEvents({
        mousedown: ({ latlng }) => {
            if (!isSelecting) return
            map.dragging.disable()
            setDrag([latlng, latlng])
        },
        mousemove: ({ latlng }) => {
            if (drag) setDrag([drag[0], latlng])
        },
        mouseup: ({ latlng }) => {
            if (!drag) return
            map.dragging.enable()
            setDrag(null)
            const area = areaBetween(shape, drag[0], latlng)
            // A click without a drag encloses nothing.
            if (area.north === area.south || area.east === area.west) return
            onAreaSelected(area)
        },
    })

    const area = drag ? areaBetween(shape, ...drag) : selectedArea
    if (shape === 'circle') {
        const { wx, wy, radius } = circleWithin(area)
        const [lng, lat] = worldToLonLat(wx, wy)
        return <Circle center={{ lat, lng }} radius={radius * metresPerWorldUnit(lat)} pathOptions={STYLE} />
    }
    return <Rectangle bounds={[[area.south, area.west], [area.north, area.east]]} pathOptions={STYLE} />
}

export default AreaSelector
