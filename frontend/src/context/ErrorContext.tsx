import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

const FADE_OUT_MS = 500

interface ErrorContextValue {
    error: boolean
    errorMessage: string
    errorAnimation: boolean
    showError: (text: string, duration?: number) => void
}

const ErrorContext = createContext<ErrorContextValue | null>(null)

export const ErrorProvider = ({ children }: { children: ReactNode }) => {
    const [errorMessage, setErrorMessage] = useState('')
    const [error, setError] = useState(false)
    const [errorAnimation, setErrorAnimation] = useState(false)

    // One timer for both the countdown and the fade-out, so that a new message
    // replaces whatever stage the previous one was in.
    const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

    const showError = useCallback((text: string, duration = 3000) => {
        setErrorMessage(text)
        setError(true)
        setErrorAnimation(true)

        clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
            setErrorAnimation(false)
            timerRef.current = setTimeout(() => setError(false), FADE_OUT_MS)
        }, duration)
    }, [])

    const value = useMemo(
        () => ({ error, errorMessage, errorAnimation, showError }),
        [error, errorMessage, errorAnimation, showError],
    )
    return <ErrorContext.Provider value={value}>{children}</ErrorContext.Provider>
}

export const useError = (): ErrorContextValue => {
    const context = useContext(ErrorContext)
    if (!context) throw new Error('useError must be used within an ErrorProvider')
    return context
}
