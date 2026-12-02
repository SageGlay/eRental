import Icon from './Icon.jsx'

export default function RentalDisclosure({ label, children, className = '' }) {
  return (
    <details className={`rental-disclosure ${className}`.trim()}>
      <summary>
        <span>{label}</span>
        <Icon name="chevronDown" size={17} />
      </summary>
      <div className="rental-disclosure__body">{children}</div>
    </details>
  )
}
