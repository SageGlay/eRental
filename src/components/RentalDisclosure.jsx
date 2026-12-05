import Icon from './Icon.jsx'

export default function RentalDisclosure({ label, children, className = '', onToggle }) {
  return (
    <details className={`rental-disclosure ${className}`.trim()} onToggle={onToggle ? event => onToggle(event.currentTarget.open) : undefined}>
      <summary>
        <span>{label}</span>
        <Icon name="chevronDown" size={17} />
      </summary>
      <div className="rental-disclosure__body">{children}</div>
    </details>
  )
}
