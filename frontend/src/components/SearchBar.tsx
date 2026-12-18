import type { Place } from '@atlas/shared'
import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type KeyboardEvent } from 'react'
import { searchPlaces } from '../api/client.ts'
import { useError } from '../context/ErrorContext.tsx'

const LISTBOX_ID = 'city-search-listbox'
const DEBOUNCE_MS = 300

interface SearchBarProps {
    placeholder?: string
    onSelect: (place: Place) => void
}

const SearchBar = ({ placeholder = 'Search for a city...', onSelect }: SearchBarProps) => {
    const { showError } = useError()
    const [inputValue, setInputValue] = useState('')
    const [results, setResults] = useState<Place[]>([])
    const [isOpen, setIsOpen] = useState(false)
    const [isLoading, setIsLoading] = useState(false)
    const [activeIndex, setActiveIndex] = useState(-1)

    const wrapperRef = useRef<HTMLDivElement>(null)
    const listRef = useRef<HTMLDivElement>(null)
    const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined)
    const requestRef = useRef<AbortController>(undefined)

    // Drops a search that is waiting or running, so it can't reopen the list later.
    const cancelSearch = () => {
        clearTimeout(debounceRef.current)
        requestRef.current?.abort()
        setIsLoading(false)
    }

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (!wrapperRef.current?.contains(e.target as Node)) setIsOpen(false)
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    useEffect(
        () => () => {
            clearTimeout(debounceRef.current)
            requestRef.current?.abort()
        },
        [],
    )

    // Keep the highlighted option scrolled into view.
    useEffect(() => {
        if (activeIndex < 0 || !listRef.current) return
        const el = listRef.current.children[activeIndex]
        if (el) el.scrollIntoView({ block: 'nearest' })
    }, [activeIndex])

    const runSearch = async (query: string) => {
        const request = new AbortController()
        requestRef.current = request
        setIsLoading(true)

        let found: Place[] = []
        try {
            found = await searchPlaces(query, request.signal)
        } catch (error) {
            if (!request.signal.aborted) showError((error as Error).message)
        }
        if (request.signal.aborted) return

        setResults(found)
        setActiveIndex(-1)
        setIsLoading(false)
        setIsOpen(true)
    }

    const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
        const value = e.target.value
        setInputValue(value)
        setIsOpen(true)
        setActiveIndex(-1)

        cancelSearch()

        if (value.trim().length < 2) {
            setResults([])
            return
        }

        debounceRef.current = setTimeout(() => runSearch(value.trim()), DEBOUNCE_MS)
    }

    const handleSelect = (place: Place) => {
        cancelSearch()
        setInputValue(place.label)
        setResults([])
        setActiveIndex(-1)
        setIsOpen(false)
        onSelect(place)
    }

    const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            if (!isOpen) setIsOpen(true)
            if (results.length) setActiveIndex((i) => (i + 1) % results.length)
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            if (results.length) setActiveIndex((i) => (i <= 0 ? results.length - 1 : i - 1))
        } else if (e.key === 'Enter') {
            if (activeIndex >= 0 && results[activeIndex]) {
                e.preventDefault()
                handleSelect(results[activeIndex])
            }
        } else if (e.key === 'Escape') {
            setIsOpen(false)
            setActiveIndex(-1)
        }
    }

    const dropdownBase: CSSProperties = {
        position: 'absolute',
        top: '100%',
        left: 0,
        right: 0,
        marginTop: '4px',
        backgroundColor: 'white',
        border: '1px solid #ddd',
        borderRadius: '6px',
        boxShadow: '0 4px 6px rgba(0, 0, 0, 0.1)',
        zIndex: 1000,
    }

    const showResults = isOpen && !isLoading && results.length > 0
    const showEmpty = isOpen && !isLoading && inputValue.trim().length >= 2 && results.length === 0

    return (
        <div ref={wrapperRef} style={{ position: 'relative', width: '300px', maxWidth: '100%' }}>
            <input
                type="text"
                className="city-search-input"
                role="combobox"
                aria-expanded={showResults}
                aria-controls={LISTBOX_ID}
                aria-autocomplete="list"
                aria-activedescendant={activeIndex >= 0 ? `${LISTBOX_ID}-opt-${activeIndex}` : undefined}
                value={inputValue}
                onChange={handleInputChange}
                onFocus={() => setIsOpen(true)}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                style={{
                    width: '100%',
                    padding: '10px 12px',
                    fontSize: '14px',
                    border: '1px solid rgba(228, 228, 228, 1)',
                    borderRadius: '6px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    transition: 'border-color 0.2s',
                    backgroundColor: 'rgba(255, 255, 255, .75)',
                }}
                onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#999')}
                onMouseLeave={(e) => (e.currentTarget.style.borderColor = '#ddd')}
            />

            {isOpen && isLoading && (
                <div style={{ ...dropdownBase, padding: '10px 12px', fontSize: '14px', color: '#999' }}>
                    Searching...
                </div>
            )}

            {showResults && (
                <div
                    ref={listRef}
                    id={LISTBOX_ID}
                    role="listbox"
                    style={{ ...dropdownBase, maxHeight: '200px', overflowY: 'auto' }}
                >
                    {results.map((place, index) => (
                        <div
                            key={place.key}
                            id={`${LISTBOX_ID}-opt-${index}`}
                            role="option"
                            aria-selected={index === activeIndex}
                            onClick={() => handleSelect(place)}
                            onMouseEnter={() => setActiveIndex(index)}
                            style={{
                                padding: '10px 12px',
                                cursor: 'pointer',
                                fontSize: '14px',
                                backgroundColor: index === activeIndex ? '#f5f5f5' : 'transparent',
                            }}
                        >
                            {place.label}
                        </div>
                    ))}
                </div>
            )}

            {showEmpty && (
                <div style={{ ...dropdownBase, padding: '10px 12px', fontSize: '14px', color: '#999' }}>
                    No results found
                </div>
            )}
        </div>
    )
}

export default SearchBar
