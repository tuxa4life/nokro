import { useError } from '../context/ErrorContext.tsx'

const Message = () => {
    const { error, errorMessage, errorAnimation } = useError()
    if (!error) return null
    return (
        <div role="alert" className={`panel message ${errorAnimation ? '' : 'message--leaving'}`}>
            {errorMessage}
        </div>
    )
}

export default Message
