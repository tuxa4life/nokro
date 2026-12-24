import Button from './Button.tsx'

/** Points at the settings button, which is right above it. */
const SpeedTip = ({ onOpenSettings, onDismiss }: { onOpenSettings: () => void; onDismiss: () => void }) => (
    <section className="tip" role="alert">
        <p>
            <b>Running slowly?</b> Open the settings and move the <b>Building distance</b> slider down.
        </p>
        <div className="tip__buttons">
            <Button label="Open settings" type="primary" onClick={onOpenSettings} />
            <Button label="Got it" onClick={onDismiss} />
        </div>
    </section>
)

export default SpeedTip
