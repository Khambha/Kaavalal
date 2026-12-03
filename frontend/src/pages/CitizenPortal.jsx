import { useEffect, useState } from "react";
import "./citizen-portal.css";
import { t, localeName } from "../services/i18n";

const API = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
const services = [
  ["sos", "Emergency / SOS response", "Urgent help from your local response team.", "SOS"],
  ["dashboard", "Risk and weather map", "Check local weather and district risk information.", "⌖"],
  ["shelter", "Find nearby shelter", "View shelters and request a place for your household.", "⌂"],
  ["help", "Report an incident", "Send a report to your local response team.", "!"],
];

export default function CitizenPortal({ onNavigate, selectedLac, selectedDistrict, language = "en" }) {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => {
    let active = true;
    const loadAlerts = () => fetch(`${API}/api/alerts/published`).then(r => r.ok ? r.json() : []).then(data => { if (active) setAlerts(Array.isArray(data) ? data : []); }).catch(() => { if (active) setAlerts([]); });
    loadAlerts();
    const refresh = window.setInterval(loadAlerts, 60_000);
    return () => { active = false; window.clearInterval(refresh); };
  }, []);
  const areaDistrict = selectedLac?.district || selectedDistrict?.name || "";
  const areaLac = selectedLac?.name || "";
  const publishedAt = alert => alert.published_at ? new Date(alert.published_at).toLocaleString(localeName(language), { dateStyle: "medium", timeStyle: "short" }) : t("Recently published", language);

  return <main className="citizen-portal citizen-portal-alert-first">
    <header className="citizen-welcome">
      <div><span className="citizen-kicker">KAAVALAL · {t("Citizen Services", language)}</span><h1>{t("A safer Kerala starts here", language)}</h1><p>{t("Official updates, weather risk, and emergency services for your area.", language)}</p></div>
      <div className="citizen-location"><span>{t("Your area", language)}</span><b>{areaLac || t("All Kerala", language)}</b><small>{areaDistrict || "Kerala"}</small></div>
    </header>

    <section className="citizen-broadcast" aria-label={t("Official alert broadcast", language)}>
      <div className="citizen-broadcast-heading">
        <span className="citizen-live-indicator"><i aria-hidden="true" />{t("LIVE ALERTS", language)}</span>
        <div><h2>{t("Official alert broadcast", language)}</h2><p>{t("Updates issued by the response administration", language)}</p></div>
        <button type="button" className="citizen-outline-action" onClick={() => onNavigate("alerts")}>{t("All alerts", language)} <span aria-hidden="true">→</span></button>
      </div>
      {alerts.length ? <div className="citizen-broadcast-window" aria-live="polite">
        <div className="citizen-broadcast-track">
          {[0, 1].map(group => <div className="citizen-broadcast-group" key={group} aria-hidden={group === 1}>
          {alerts.map(alert => <article className="citizen-broadcast-item" key={`${group}-${alert.id}`}>
            <div className="citizen-broadcast-meta"><span className={`citizen-severity ${String(alert.severity || alert.alert_type || "normal").toLowerCase()}`}>{t(alert.alert_type || alert.severity || "NORMAL", language)}</span><span>{alert.disaster_type || t("General", language)}</span><b>{alert.district || "Kerala-wide"}</b></div>
            <h3>{alert.title}</h3><p>{alert.message}</p><time dateTime={alert.published_at || undefined}>{publishedAt(alert)}</time>
          </article>)}
          </div>)}
        </div>
      </div> : <div className="citizen-broadcast-empty"><span className="citizen-incident-symbol" aria-hidden="true">✓</span><div><b>{t("No active official alerts", language)}</b><p>{t("There are no current alerts published for Kerala. Check back here for official updates.", language)}</p></div></div>}
    </section>

    <section className="citizen-service-section" aria-label={t("Citizen Services", language)}>
      <div className="citizen-section-heading"><div><span className="citizen-kicker">{t("QUICK ACCESS", language)}</span><h2>{t("Choose a service", language)}</h2></div></div>
      <div className="citizen-service-grid">{services.map(([key, title, description, icon]) => <button type="button" className={`citizen-service-card ${key === "sos" ? "citizen-sos-card" : ""}`} key={key} onClick={() => onNavigate(key)}><span className="citizen-service-icon" aria-hidden="true">{icon}</span><span className="citizen-service-copy"><b>{t(title, language)}</b><small>{t(description, language)}</small></span><span className="citizen-arrow" aria-hidden="true">→</span></button>)}</div>
    </section>
  </main>;
}

export function CitizenAlerts({ language = "en" }) {
  const [alerts,setAlerts]=useState([]); const [error,setError]=useState("");
  useEffect(()=>{fetch(`${API}/api/alerts/published`).then(async r=>{if(!r.ok)throw new Error("Unable to load published alerts.");return r.json();}).then(setAlerts).catch(e=>setError(e.message));},[]);
  return <main className="citizen-portal"><header className="citizen-welcome"><div><span className="citizen-kicker">{language === "ml" ? "അഡ്മിൻ പ്രസിദ്ധീകരിച്ചത്" : "OFFICIAL UPDATES"}</span><h1>{t("Disaster alerts",language)}</h1><p>{language === "ml" ? "കേരള ജില്ലകൾക്കായി നിലവിലുള്ള മുന്നറിയിപ്പുകൾ." : "Current alerts published for Kerala districts."}</p></div></header>{error&&<p role="alert">{error}</p>}<section className="citizen-alert-list">{alerts.map(a=><article className="citizen-panel" key={a.id}><span className={`citizen-severity ${a.severity}`}>{(a.alert_type||a.severity).toUpperCase()}</span><h2>{a.title}</h2><p>{a.message}</p><small>{a.published_at?new Date(a.published_at).toLocaleString(localeName(language)):"recently"} · {a.district||"Kerala-wide"} · {a.disaster_type||"General"}{a.expires_at?` · ${language === "ml" ? "കാലാവധി" : "Expires"} ${new Date(a.expires_at).toLocaleString(localeName(language))}`:""}</small></article>)}{!error&&!alerts.length&&<div className="citizen-panel citizen-muted">{t("No active alerts are published right now.",language)}</div>}</section></main>;
}
