import { lonLatToWorld, metresPerWorldUnit, worldToLonLat } from '@nokro/shared'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { tileUrl } from '../scene/tiles.ts'
import { MAX_LATITUDE } from '../scene/view.ts'
import type { World } from '../scene/World.ts'
import IconButton from './IconButton.tsx'
import { coarser, pixelsPerWorld, pointAt, sameRange, TILE, tileRange, tilesIn, zoomAround, type TileRange, type WorldPoint } from './mapView.ts'

const ZOOM = { min: 3, initial: 11, max: 18 }
/** Trackpads send many small steps where a mouse wheel sends one of about 100. */
const WHEEL_STEP = 50
const PIXELS_PER_LINE = 33
/** Moving less than this is still a click. */
const CLICK_PIXELS = 5

const positionOf = ({ view: { lat, lon } }: World): WorldPoint => lonLatToWorld(lon, lat)

/**
 * Where you are, which way you look and how far buildings reach. A click opens
 * it into a large map to drag around, and a click on that goes there.
 */
const Minimap = ({ world, radius }: { world: World; radius: number }) => {
    const mapRef = useRef<HTMLDivElement>(null)
    const layerRef = useRef<HTMLDivElement>(null)
    const hereRef = useRef<HTMLDivElement>(null)
    const arrowRef = useRef<SVGSVGElement>(null)
    const rangeRef = useRef<HTMLDivElement>(null)
    const needleRef = useRef<SVGSVGElement>(null)
    const heightRef = useRef<HTMLSpanElement>(null)

    const [open, setOpen] = useState(false)
    const sizeRef = useRef({ width: 220, height: 220 })
    /** Where the map was dragged to. Until then it follows the visitor. */
    const centerRef = useRef<WorldPoint | null>(null)
    const dragRef = useRef<{ pointer: number; x: number; y: number; center: WorldPoint; moved: boolean } | null>(null)
    /** What the small map goes back to. */
    const smallZoomRef = useRef(ZOOM.initial)

    const center = useCallback((): WorldPoint => centerRef.current ?? positionOf(world), [world])
    const tilesFor = (zoom: number) => tileRange(center(), zoom, sizeRef.current.width, sizeRef.current.height)
    const [tiles, setTiles] = useState<TileRange>(() => tileRange(positionOf(world), ZOOM.initial, 220, 220))
    const { zoom } = tiles

    // Straight to the DOM: this runs every frame while flying or dragging.
    const draw = useCallback(() => {
        const { lat, heading, height } = world.view
        const scale = pixelsPerWorld(zoom)
        const [middleX, middleY] = center()
        const [hereX, hereY] = positionOf(world)
        const away = hereX - middleX
        layerRef.current!.style.transform = `translate(${tiles.left * TILE - middleX * scale}px, ${tiles.top * TILE - middleY * scale}px)`
        // Around the globe, whichever way is shorter.
        hereRef.current!.style.transform = `translate(${(away - Math.round(away)) * scale}px, ${(hereY - middleY) * scale}px)`
        arrowRef.current!.style.transform = `rotate(${heading}deg)`
        needleRef.current!.style.transform = `rotate(${-heading}deg)`
        rangeRef.current!.style.width = `${((2 * radius) / metresPerWorldUnit(lat)) * scale}px`
        heightRef.current!.textContent = height < 10_000 ? `${Math.round(height)} m up` : `${Math.round(height / 1000)} km up`
        const needed = tileRange([middleX, middleY], zoom, sizeRef.current.width, sizeRef.current.height)
        // Only moves the range. A frame drawn just before a new zoom level applies must not bring back the old one.
        if (!sameRange(needed, tiles)) setTiles((current) => (current.zoom === zoom ? needed : current))
    }, [world, center, tiles, zoom, radius])

    // Layout effects, so that no frame is drawn with what the map showed before.
    useLayoutEffect(() => world.onView(draw), [world, draw])
    useLayoutEffect(() => {
        const observer = new ResizeObserver(([{ contentRect }]) => {
            sizeRef.current = contentRect
            draw()
        })
        observer.observe(mapRef.current!)
        return () => observer.disconnect()
    }, [draw])

    const expand = () => {
        smallZoomRef.current = zoom
        setOpen(true)
    }
    const shrink = () => {
        centerRef.current = null
        setOpen(false)
        setTiles(tilesFor(smallZoomRef.current))
    }

    /** `dx` and `dy` are pixels from the middle to what should stay in place. */
    const changeZoom = (step: number, dx = 0, dy = 0) => {
        const changed = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom + step))
        if (changed === zoom) return
        if (open && (dx !== 0 || dy !== 0)) centerRef.current = zoomAround(center(), zoom, changed, dx, dy)
        // At once: the middle and the zoom level have to change together.
        flushSync(() => setTiles(tilesFor(changed)))
    }

    const fromMiddle = ({ clientX, clientY }: { clientX: number; clientY: number }): [dx: number, dy: number] => {
        const { left, top, width, height } = mapRef.current!.getBoundingClientRect()
        return [clientX - left - width / 2, clientY - top - height / 2]
    }

    const wheelRef = useRef(0)
    useEffect(() => {
        const map = mapRef.current!
        const onWheel = (e: WheelEvent) => {
            e.preventDefault()
            wheelRef.current += e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? PIXELS_PER_LINE : 1)
            if (Math.abs(wheelRef.current) < WHEEL_STEP) return
            changeZoom(-Math.sign(wheelRef.current), ...fromMiddle(e))
            wheelRef.current = 0
        }
        map.addEventListener('wheel', onWheel, { passive: false })
        return () => map.removeEventListener('wheel', onWheel)
    })
    useEffect(() => {
        if (!open) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') shrink()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    })

    const goTo = (point: WorldPoint) => {
        const [lon, lat] = worldToLonLat(point[0] - Math.floor(point[0]), point[1])
        world.jumpTo({ ...world.view, lon, lat: Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, lat)) })
        shrink()
    }

    const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0 || dragRef.current) return
        mapRef.current!.setPointerCapture(e.pointerId)
        dragRef.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, center: center(), moved: false }
    }
    const onPointerMove = (e: PointerEvent) => {
        const drag = dragRef.current
        if (drag?.pointer !== e.pointerId) return
        const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y]
        drag.moved ||= Math.hypot(dx, dy) >= CLICK_PIXELS
        if (!drag.moved || !open) return
        centerRef.current = pointAt(drag.center, zoom, -dx, -dy)
        draw()
    }
    const onPointerUp = (e: PointerEvent) => {
        const drag = dragRef.current
        if (drag?.pointer !== e.pointerId) return
        dragRef.current = null
        if (drag.moved) return
        if (open) goTo(pointAt(center(), zoom, ...fromMiddle(e)))
        else expand()
    }

    const rough = coarser(tiles, 2)
    return (
        <>
            {open && <div className="minimap__outside" onClick={shrink} />}
            <section className={`minimap ${open ? 'minimap--open' : ''}`} aria-label="Map">
                <div
                    ref={mapRef}
                    className="minimap__map"
                    role={open ? undefined : 'button'}
                    aria-label={open ? undefined : 'Open the map'}
                    title={open ? undefined : 'Click to open the map, scroll to zoom'}
                    tabIndex={open ? undefined : 0}
                    onKeyDown={(e) => e.key === 'Enter' && !open && expand()}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={() => (dragRef.current = null)}
                >
                    <div ref={layerRef} className="minimap__layer">
                        {[...(rough ? tilesIn(rough) : []), ...tilesIn(tiles)].map((tile) => {
                            const scale = 2 ** (zoom - tile.z)
                            return (
                                <img
                                    key={`${tile.z}/${tile.x}/${tile.y}`}
                                    src={tileUrl(tile)}
                                    alt=""
                                    draggable={false}
                                    style={{
                                        left: (tile.x * scale - tiles.left) * TILE,
                                        top: (tile.y * scale - tiles.top) * TILE,
                                        width: scale * TILE,
                                        height: scale * TILE,
                                    }}
                                />
                            )
                        })}
                    </div>
                    <div ref={hereRef} className="minimap__here">
                        <div ref={rangeRef} className="minimap__range" />
                        <svg ref={arrowRef} className="minimap__arrow" viewBox="-20 -20 40 40" aria-hidden="true">
                            <path d="M0 0 -13 -19 A23 23 0 0 1 13 -19Z" fill="rgba(0,123,255,.25)" />
                            <path d="M0 -9 6 7 0 4 -6 7Z" fill="#007bff" stroke="#fff" strokeWidth="1.5" />
                        </svg>
                    </div>
                </div>
                <div className="minimap__buttons">
                    {open && <IconButton icon="close" label="Close the map" onClick={shrink} />}
                    <button type="button" className="icon-btn" aria-label="Face north" title="Face north" onClick={() => world.faceNorth()}>
                        <svg ref={needleRef} viewBox="-12 -12 24 24" width="24" height="24" aria-hidden="true">
                            <path d="M0 -10 4 0H-4Z" fill="#e5432d" />
                            <path d="M0 10 4 0H-4Z" fill="#8a94a0" />
                        </svg>
                    </button>
                    {open && <IconButton icon="plus" label="Zoom in" onClick={() => changeZoom(1)} />}
                    {open && <IconButton icon="minus" label="Zoom out" onClick={() => changeZoom(-1)} />}
                </div>
                {open && <p className="minimap__hint">Click a place to go there, drag to look around</p>}
                <span ref={heightRef} className="minimap__height" />
            </section>
        </>
    )
}

export default Minimap
