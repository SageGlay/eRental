import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { NavLink } from 'react-router-dom'
import Icon from './Icon.jsx'

export default function AdminNavigation() {
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
  return (
    <nav lang={locale} className="admin-section-nav" aria-label={tr("Administration")}>
      <p className="admin-section-nav__title">
        <Icon name="shield" />{tr("Administration")}</p>
      <div className="admin-section-nav__links">
        <NavLink to="/admin/workspace">
          <Icon name="grid" size={18} />{tr("Management workspace")}</NavLink>
        <NavLink to="/admin" end>
          <Icon name="grid" size={18} />{tr("Listing reports")}</NavLink>
        <NavLink to="/admin/verification">
          <Icon name="user" size={18} />{tr("Account verification")}</NavLink>
        <NavLink to="/admin/conversation-reports">
          <Icon name="message" size={18} />{tr("Conversation reports")}</NavLink>
        <NavLink to="/admin/transactions/disputes">
          <Icon name="shield" size={18} />{tr("Transaction disputes")}</NavLink>
        <NavLink to="/admin/settlements">
          <Icon name="check" size={18} />{tr("Return and refund review")}</NavLink>
        <NavLink to="/admin/handovers">
          <Icon name="check" size={18} />{tr("Handover verification")}</NavLink>
        <NavLink to="/admin/review-disputes">
          <Icon name="star" size={18} />{tr("Review disputes")}</NavLink>
      </div>
    </nav>
  )
}
