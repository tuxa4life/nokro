import type { RefObject } from 'react'

const Compass = ({ needleRef }: { needleRef: RefObject<SVGPolygonElement | null> }) => (
    <div
        id="three-compass"
        style={{ position: 'absolute', left: '20px', bottom: '20px', width: '110px', height: '110px', borderRadius: '8px', background: 'rgba(255,255,255,0.6)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', boxShadow: '0 2px 8px rgba(0,0,0,0.15)', zIndex: 3 }}
    >
        <svg viewBox="0 0 100 100" width="100" height="100" style={{ display: 'block' }}>
            <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(0,0,0,0.2)" strokeWidth="3" />
            <polygon ref={needleRef} points="50,18 70,75 50,65 30,75" fill="rgba(0,0,0,0.6)" style={{ transformOrigin: '50% 50%' }} />
        </svg>
    </div>
)

export default Compass
