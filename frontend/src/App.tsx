import { SAMPLE_KEY } from '@atlas/shared'
import { lazy, Suspense, useState } from 'react'
import CitySelector from './components/CitySelector.tsx'
import Loading from './components/Loading.tsx'
import Message from './components/Message.tsx'
import ThreeScene from './components/ThreeScene.tsx'
import Welcome from './components/Welcome.tsx'
import { useData } from './context/DataContext.tsx'
import { useError } from './context/ErrorContext.tsx'

// Leaflet is only needed once the map picker is opened.
const OSMap = lazy(() => import('./components/OSMap.tsx'))

const App = () => {
    const [welcomeOpen, setWelcomeOpen] = useState(true)
    const [mapOpen, setMapOpen] = useState(false)
    const { model } = useData()
    const { error, loaderState } = useError()
    const cityLoaded = model !== null && model.key !== SAMPLE_KEY

    return (
        <div>
            {welcomeOpen && !cityLoaded && <Welcome close={() => setWelcomeOpen(false)} />}
            {error && <Message />}
            {loaderState && <Loading />}

            <CitySelector setMapOpen={setMapOpen} />
            <ThreeScene />

            {mapOpen && (
                <Suspense fallback={null}>
                    <OSMap setMapOpen={setMapOpen} />
                </Suspense>
            )}
        </div>
    )
}

export default App
