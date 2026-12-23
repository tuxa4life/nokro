import { lonLatToWorld, metresPerWorldUnit, worldToLonLat } from '@atlas/shared'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { tileUrl } from '../scene/tiles.ts'
import type { World } from '../scene/World.ts'

const SIZE = 180 // pixels, as in the stylesheet
const TILE = 256
const ZOOM = { min: 5, initial: 12, max: 16 }

/** Where you are, which way you look and how far buildings reach. Click to go somewhere else. */
const Minimap = ({ world, radius }: { world: World; radius: number }) => {
    const mapRef = useRef<HTMLDivElement>(null)
    const layerRef = useRef<HTMLDivElement>(null)
    const arrowRef = useRef<SVGSVGElement>(null)
    const rangeRef = useRef<HTMLDivElement>(null)
    const needleRef = useRef<SVGSVGElement>(null)
    const heightRef = useRef<HTMLSpanElement>(null)

    const [zoom, setZoom] = useState(ZOOM.initial)
    /** The tile in the middle. Its neighbours always cover the rest. */
    const [middle, setMiddle] = useState(() => {
        const [wx, wy] = lonLatToWorld(world.view.lon, world.view.lat)
        return { x: Math.floor(wx * 2 ** ZOOM.initial), y: Math.floor(wy * 2 ** ZOOM.initial) }
    })

    // Straight to the DOM: this runs every frame while flying.
    const follow = useCallback(() => {
        const { lat, lon, heading, height } = world.view
        const [px, py] = lonLatToWorld(lon, lat).map((w) => w * 2 ** zoom * TILE)
        layerRef.current!.style.transform = `translate(${SIZE / 2 - px + middle.x * TILE}px, ${SIZE / 2 - py + middle.y * TILE}px)`
        arrowRef.current!.style.transform = `rotate(${heading}deg)`
        needleRef.current!.style.transform = `rotate(${-heading}deg)`
        rangeRef.current!.style.width = `${((2 * radius) / metresPerWorldUnit(lat)) * 2 ** zoom * TILE}px`
        heightRef.current!.textContent = height < 10_000 ? `${Math.round(height)} m up` : `${Math.round(height / 1000)} km up`
        const [x, y] = [Math.floor(px / TILE), Math.floor(py / TILE)]
        if (x !== middle.x || y !== middle.y) setMiddle({ x, y })
    }, [world, zoom, middle, radius])

    useEffect(() => world.onView(follow), [world, follow])
    useLayoutEffect(follow, [follow])

    useEffect(() => {
        const map = mapRef.current!
        const onWheel = (e: WheelEvent) => {
            e.preventDefault()
            setZoom((z) => Math.min(ZOOM.max, Math.max(ZOOM.min, z - Math.sign(e.deltaY))))
        }
        map.addEventListener('wheel', onWheel, { passive: false })
        return () => map.removeEventListener('wheel', onWheel)
    }, [])

    const jump = (e: MouseEvent) => {
        const { left, top } = mapRef.current!.getBoundingClientRect()
        const { view } = world
        const [wx, wy] = lonLatToWorld(view.lon, view.lat)
        const scale = 2 ** zoom * TILE
        const [lon, lat] = worldToLonLat(wx + (e.clientX - left - SIZE / 2) / scale, wy + (e.clientY - top - SIZE / 2) / scale)
        world.jumpTo({ ...view, lat, lon })
    }

    const tiles = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ({ dx, dy, x: middle.x + dx, y: middle.y + dy })))
    return (
        <div className="minimap">
            <div ref={mapRef} className="minimap__map" onClick={jump} title="Click to go there, scroll to zoom">
                <div ref={layerRef} className="minimap__layer">
                    {tiles
                        .filter(({ y }) => y >= 0 && y < 2 ** zoom)
                        .map(({ dx, dy, x, y }) => (
                            <img
                                key={`${zoom}/${x}/${y}`}
                                src={tileUrl({ z: zoom, x, y })}
                                alt=""
                                draggable={false}
                                style={{ left: dx * TILE, top: dy * TILE }}
                            />
                        ))}
                </div>
                <div ref={rangeRef} className="minimap__range" />
                <svg ref={arrowRef} className="minimap__arrow" viewBox="-20 -20 40 40" aria-hidden="true">
                    <path d="M0 0 -13 -19 A23 23 0 0 1 13 -19Z" fill="rgba(0,123,255,.25)" />
                    <path d="M0 -9 6 7 0 4 -6 7Z" fill="#007bff" stroke="#fff" strokeWidth="1.5" />
                </svg>
            </div>
            <button type="button" className="minimap__compass" aria-label="Face north" title="Face north" onClick={() => world.faceNorth()}>
                <svg ref={needleRef} viewBox="-12 -12 24 24" width="24" height="24" aria-hidden="true">
                    <path d="M0 -10 4 0H-4Z" fill="#e5432d" />
                    <path d="M0 10 4 0H-4Z" fill="#8a94a0" />
                </svg>
            </button>
            <span ref={heightRef} className="minimap__height" />
        </div>
    )
}

export default Minimap
