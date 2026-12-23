import type { BuildingInfo } from '@atlas/shared'
import { useEffect, useState } from 'react'
import { fetchBuildingInfo } from '../api/client.ts'
import type { PickedBuilding } from '../scene/Buildings.ts'
import IconButton from './IconButton.tsx'

/**
 * Whether the details speak of the height that is drawn. They come from another
 * server, whose data may be from another day. The map counts 3.66 m per floor,
 * the details 3 m.
 */
const isSameHeight = (info: BuildingInfo, drawn: number) => info.height > drawn * 0.7 && info.height < drawn * 1.1

const HEIGHT_NOTE: Record<BuildingInfo['heightSource'], string> = {
    measured: '',
    levels: ' (from its floors)',
    assumed: ' (assumed)',
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const BuildingCard = ({ building, onClose }: { building: PickedBuilding; onClose: () => void }) => {
    const [result, setResult] = useState<{ info?: BuildingInfo; error?: string }>({})

    useEffect(() => {
        const request = new AbortController()
        setResult({})
        fetchBuildingInfo(building, request.signal).then(
            (info) => setResult({ info }),
            (error: Error) => {
                if (!request.signal.aborted) setResult({ error: error.message })
            },
        )
        return () => request.abort()
    }, [building])

    const { info, error } = result
    const kind = info?.kind && capitalise(info.kind)
    // Drawn heights are whole metres; a measured one may be known better.
    const height = info?.heightSource === 'measured' ? info.height : Math.round(building.height)
    return (
        <section className="panel card" aria-label="Building">
            <h2>{info ? (info.name ?? kind ?? 'Building') : 'Building'}</h2>
            <IconButton icon="close" label="Close" onClick={onClose} />
            <dl>
                {info?.name && kind && (
                    <div>
                        <dt>Type</dt>
                        <dd>{kind}</dd>
                    </div>
                )}
                {info?.address && (
                    <div>
                        <dt>Address</dt>
                        <dd>{info.address}</dd>
                    </div>
                )}
                <div>
                    <dt>Height</dt>
                    <dd>
                        {height} m{info && isSameHeight(info, building.height) && HEIGHT_NOTE[info.heightSource]}
                    </dd>
                </div>
                {info?.levels && (
                    <div>
                        <dt>Floors</dt>
                        <dd>{info.levels}</dd>
                    </div>
                )}
                {info?.built && (
                    <div>
                        <dt>Built</dt>
                        <dd>{info.built}</dd>
                    </div>
                )}
            </dl>
            {info ? (
                <a href={`https://www.openstreetmap.org/${info.osm}`} target="_blank" rel="noreferrer">
                    View on OpenStreetMap
                </a>
            ) : (
                <p className="card__note">{error ?? 'Looking up details...'}</p>
            )}
        </section>
    )
}

export default BuildingCard
