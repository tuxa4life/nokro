const PATHS = {
    locate: 'M12 2v3m0 14v3M2 12h3m14 0h3M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
    share: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    download: 'M12 4v11m0 0 4-4m-4 4-4-4M5 20h14',
    settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5',
    close: 'M6 6l12 12M18 6 6 18',
    minimize: 'M6 18h12',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
}

const Icon = ({ name }: { name: keyof typeof PATHS }) => (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={PATHS[name]} />
    </svg>
)

export default Icon
