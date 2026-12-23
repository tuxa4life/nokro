import { viewOf, type View } from './scene/view.ts'

const LOCATE_TIMEOUT_MS = 10_000

/** Liberty Square, where a visit starts unless there is a better place. */
export const DEFAULT_VIEW = viewOf(41.6934, 44.8015)

export const locate = (): Promise<View> =>
    new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('Your browser cannot tell where you are.'))
            return
        }
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => resolve(viewOf(coords.latitude, coords.longitude)),
            ({ code, PERMISSION_DENIED }) =>
                reject(
                    new Error(
                        code === PERMISSION_DENIED
                            ? 'Location access is blocked for this site in your browser.'
                            : 'Your location could not be determined.',
                    ),
                ),
            { timeout: LOCATE_TIMEOUT_MS, maximumAge: 300_000 },
        )
    })
