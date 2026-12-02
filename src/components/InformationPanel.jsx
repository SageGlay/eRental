import Icon from './Icon.jsx'

export default function InformationPanel({ title, children }) {
  return (
    <aside className="information-panel" aria-label={title}>
      <Icon name="shield" size={18} />
      <div>
        <h2>{title}</h2>
        {children}
      </div>
    </aside>
  )
}
