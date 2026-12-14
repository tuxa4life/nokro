import type { GeoBounds } from '@atlas/shared'
import { latLngBounds, type LatLng } from 'leaflet'
import { useState } from 'react'
import { Rectangle, useMap, useMapEvents } from 'react-leaflet'

interface AreaSelectorProps {
    isSelecting: boolean
    selectedArea: GeoBounds | null
    onAreaSelected: (area: GeoBounds) => void
}

const AreaSelector = ({ isSelecting, selectedArea, onAreaSelected }: AreaSelectorProps) => {
    const [corners, setCorners] = useState<[LatLng, LatLng] | null>(null)
    const map = useMap()

    useMapEvents({
        mousedown: ({ latlng }) => {
            if (!isSelecting) return
            map.dragging.disable()
            setCorners([latlng, latlng])
        },
        mousemove: ({ latlng }) => {
            if (corners) setCorners([corners[0], latlng])
        },
        mouseup: ({ latlng }) => {
            if (!corners) return
            map.dragging.enable()
            setCorners(null)
            const area = latLngBounds(corners[0], latlng)
            // A click without a drag encloses nothing.
            if (area.getNorth() === area.getSouth() || area.getEast() === area.getWest()) return
            onAreaSelected({
                south: area.getSouth(),
                west: area.getWest(),
                north: area.getNorth(),
                east: area.getEast(),
            })
        },
    })

    const bounds = corners
        ? latLngBounds(...corners)
        : selectedArea &&
          latLngBounds([selectedArea.south, selectedArea.west], [selectedArea.north, selectedArea.east])
    if (!bounds) return null

    return <Rectangle bounds={bounds} pathOptions={{ color: 'black', weight: 2, fillOpacity: 0.2 }} />
}

export default AreaSelector
