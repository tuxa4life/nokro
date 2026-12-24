import type { Place } from '@nokro/shared'
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { searchPlaces } from '../api/client.ts'
import { useError } from '../context/ErrorContext.tsx'
import { belongsToElement } from '../keyboard.ts'

const LISTBOX_ID = 'search-listbox'
const DEBOUNCE_MS = 300

const SearchBar = ({ onSelect }: { onSelect: (place: Place) => void }) => {
    const { showError } = useError()
    const [inputValue, setInputValue] = useState('')
    const [results, setResults] = useState<Place[]>([])
    const [isOpen, setIsOpen] = useState(false)
    const [isLoading, setIsLoading] = useState(false)
    const [activeIndex, setActiveIndex] = useState(-1)

    const wrapperRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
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

    // "/" starts a search from anywhere.
    useEffect(() => {
        const handleShortcut = (e: globalThis.KeyboardEvent) => {
            if (e.key !== '/' || belongsToElement(e)) return
            e.preventDefault()
            inputRef.current?.focus()
            inputRef.current?.select()
        }
        window.addEventListener('keydown', handleShortcut)
        return () => window.removeEventListener('keydown', handleShortcut)
    }, [])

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
        inputRef.current?.blur() // so that the keys fly again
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
            const place = results[Math.max(0, activeIndex)]
            if (place) handleSelect(place)
        } else if (e.key === 'Escape') {
            setIsOpen(false)
            setActiveIndex(-1)
            inputRef.current?.blur()
        }
    }

    const showResults = isOpen && !isLoading && results.length > 0
    const showEmpty = isOpen && !isLoading && inputValue.trim().length >= 2 && results.length === 0

    return (
        <div ref={wrapperRef} className="search">
            <input
                ref={inputRef}
                type="text"
                className="search__input"
                role="combobox"
                aria-label="Search for a place"
                aria-expanded={showResults}
                aria-controls={LISTBOX_ID}
                aria-autocomplete="list"
                aria-activedescendant={activeIndex >= 0 ? `${LISTBOX_ID}-opt-${activeIndex}` : undefined}
                value={inputValue}
                onChange={handleInputChange}
                onFocus={() => setIsOpen(true)}
                onKeyDown={handleKeyDown}
                placeholder="Fly to a city, street or landmark"
            />
            {isOpen && isLoading && <div className="search__results search__note">Searching...</div>}
            {showResults && (
                <div ref={listRef} id={LISTBOX_ID} role="listbox" className="search__results">
                    {results.map((place, index) => (
                        <div
                            key={place.id}
                            id={`${LISTBOX_ID}-opt-${index}`}
                            role="option"
                            aria-selected={index === activeIndex}
                            className="search__option"
                            onClick={() => handleSelect(place)}
                            onMouseEnter={() => setActiveIndex(index)}
                        >
                            {place.label}
                        </div>
                    ))}
                </div>
            )}
            {showEmpty && <div className="search__results search__note">No results found</div>}
        </div>
    )
}

export default SearchBar
