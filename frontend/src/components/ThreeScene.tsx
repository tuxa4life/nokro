import { useEffect, useRef } from 'react'
import { useData } from '../context/DataContext.tsx'
import { useError } from '../context/ErrorContext.tsx'
import { CityScene } from '../scene/CityScene.ts'
import Compass from './Compass.tsx'

const ThreeScene = () => {
    const mountRef = useRef<HTMLDivElement>(null)
    const needleRef = useRef<SVGPolygonElement>(null)
    const sceneRef = useRef<CityScene>(null)
    const { model, elevated, showMap } = useData()
    const { showError } = useError()

    useEffect(() => {
        const scene = new CityScene(mountRef.current!, {
            // Straight to the DOM: this fires every frame while the view turns.
            onHeading: (degrees) => {
                if (needleRef.current) needleRef.current.style.transform = `rotate(${degrees}deg)`
            },
            onGroundError: showError,
        })
        sceneRef.current = scene
        return () => scene.dispose()
    }, [showError])

    useEffect(() => sceneRef.current?.setElevated(elevated), [elevated])
    useEffect(() => sceneRef.current?.setGroundVisible(showMap), [showMap])
    useEffect(() => {
        if (model) sceneRef.current?.setModel(model)
    }, [model])

    return (
        <div ref={mountRef} style={{ position: 'relative', width: '100%', height: '100vh', overflow: 'hidden', zIndex: 0 }}>
            <Compass needleRef={needleRef} />
        </div>
    )
}

export default ThreeScene
