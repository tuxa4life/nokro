import { SAMPLE_KEY, type CityModel } from '@atlas/shared'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { loadModel } from '../api/client.ts'
import { useError } from './ErrorContext.tsx'

interface DataContextValue {
    model: CityModel | null
    modelName: string
    selectModel: (key: string, name: string) => void
    elevated: boolean
    setElevated: (elevated: boolean) => void
    showMap: boolean
    setShowMap: (visible: boolean) => void
}

const DataContext = createContext<DataContextValue | null>(null)

export const DataProvider = ({ children }: { children: ReactNode }) => {
    const { showError, setLoaderState, setLoaderMessage } = useError()
    const [model, setModel] = useState<CityModel | null>(null)
    const [modelName, setModelName] = useState('')
    const [elevated, setElevated] = useState(true)
    const [showMap, setShowMap] = useState(true)

    const requestRef = useRef<AbortController>(undefined)

    const selectModel = useCallback(
        async (key: string, name: string) => {
            // A newer selection cancels the one in progress.
            requestRef.current?.abort()
            const request = new AbortController()
            requestRef.current = request
            const { signal } = request

            setLoaderState(true)
            setLoaderMessage('Contacting the server...')
            try {
                const loaded = await loadModel(key, { signal, onProgress: setLoaderMessage })
                signal.throwIfAborted()
                setModel(loaded)
                setModelName(name)
                if (loaded.notices.length > 0) showError(loaded.notices.join(' '), 5000)
            } catch (error) {
                if (!signal.aborted) showError((error as Error).message, 5000)
            } finally {
                if (!signal.aborted) {
                    setLoaderState(false)
                    setLoaderMessage('')
                }
            }
        },
        [setLoaderMessage, setLoaderState, showError],
    )

    useEffect(() => {
        void selectModel(SAMPLE_KEY, 'sample')
        return () => requestRef.current?.abort()
    }, [selectModel])

    const value = useMemo(
        () => ({ model, modelName, selectModel, elevated, setElevated, showMap, setShowMap }),
        [model, modelName, selectModel, elevated, showMap],
    )
    return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export const useData = (): DataContextValue => {
    const context = useContext(DataContext)
    if (!context) throw new Error('useData must be used within a DataProvider')
    return context
}
