import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./shelter-requests.css";
import "./shelter-qr-modal.css";
import "./shelter-directory.css";
import { t, localeName } from "../services/i18n";
import { queueOfflineRequest } from "../services/offlineQueue";
import QRCode from "qrcode";
import { getToken } from "../services/auth";
import { CircleMarker, MapContainer, Popup, TileLayer } from "react-leaflet";

const API = `${import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"}/api/shelters`;
// `token` is the canonical key written by signin.jsx. Prefer it over the legacy
// access_token key so an old session cannot override the account just signed in.
const token = getToken;
const blankForm = () => ({ shelter_id: "", household_name: "", aadhaar_last4: "", phone: "", people_count: "1", citizen_location: "", latitude: "", longitude: "", reason: "", special_needs: "" });
function distanceKm(aLat, aLng, bLat, bLng) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(bLat - aLat); const dLng = radians(bLng - aLng);
  const part = Math.sin(dLat / 2) ** 2 + Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(part), Math.sqrt(1 - part));
}

function ShelterCheckinQr({ acceptanceId, name, peopleCount, shelterName }) {
  const [qrCode, setQrCode] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const record = JSON.stringify({ acceptance_id: acceptanceId, name, people: peopleCount });
    QRCode.toDataURL(record, { width: 220, margin: 2, errorCorrectionLevel: "M" })
      .then(image => { if (active) setQrCode(image); })
      .catch(() => { if (active) setQrCode(""); });
    return () => { active = false; };
  }, [acceptanceId, name, peopleCount]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = event => { if (event.key === "Escape") setOpen(false); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return <>
    <button type="button" className="shelter-qr-trigger" onClick={() => setOpen(true)}>Ticketed QR</button>
    {open && createPortal(<div className="shelter-qr-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="shelter-qr-dialog" role="dialog" aria-modal="true" aria-labelledby={`shelter-qr-title-${acceptanceId}`}>
        <button type="button" className="shelter-qr-close" onClick={() => setOpen(false)} aria-label="Close ticketed QR">×</button>
        <span className="shelter-qr-eyebrow">SHELTER CHECK-IN</span>
        <h2 id={`shelter-qr-title-${acceptanceId}`}>Ticketed QR</h2>
        <p>Show this QR to the team at <b>{shelterName}</b>. Keep it private.</p>
        {qrCode ? <img className="shelter-qr-image" src={qrCode} alt={`Ticketed QR for acceptance ${acceptanceId}`} /> : <span className="shelter-qr-loading">Preparing QR code…</span>}
        <dl className="shelter-qr-details"><div><dt>Acceptance ID</dt><dd>{acceptanceId}</dd></div><div><dt>Name</dt><dd>{name}</dd></div><div><dt>People</dt><dd>{peopleCount}</dd></div></dl>
        <a className={`shelter-qr-download ${qrCode ? "" : "disabled"}`} href={qrCode || undefined} download={`${acceptanceId}.png`} aria-disabled={!qrCode}>Download QR code</a>
      </section>
    </div>, document.body)}
  </>;
}

export default function ShelterRequests({ shelters = [], language = "en" }) {
  const [requests, setRequests] = useState([]);
  const [referenceCamps, setReferenceCamps] = useState({ items: [], total: 0, page_size: 30 });
  const [campFilterOptions, setCampFilterOptions] = useState({ districts: [], lacs_by_district: {} });
  const [referenceSearch, setReferenceSearch] = useState("");
  const [referenceQuery, setReferenceQuery] = useState("");
  const [referencePage, setReferencePage] = useState(1);
  const [referenceLoading, setReferenceLoading] = useState(false);
  const [referenceError, setReferenceError] = useState("");
  const [selectedReferenceCamp, setSelectedReferenceCamp] = useState(null);
  const [form, setForm] = useState(blankForm);
  const [idPhoto, setIdPhoto] = useState(null);
  const [districtFilter, setDistrictFilter] = useState("");
  const [lacFilter, setLacFilter] = useState("");
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const [histories, setHistories] = useState({});
  const [directoryCategory, setDirectoryCategory] = useState("all");
  const [directoryView, setDirectoryView] = useState("list");
  const [requestFormOpen, setRequestFormOpen] = useState(false);
  const [citizenShelterView, setCitizenShelterView] = useState("find");
  const [requestStep, setRequestStep] = useState("details");
  const requestFormRef = useRef(null);
  const districts = [...new Set([...shelters.map(s => s.district), ...(campFilterOptions.districts || [])].filter(Boolean))].sort();
  const visibleShelters = shelters.filter(s => (!districtFilter || s.district === districtFilter) && (!lacFilter || s.lac === lacFilter));
  const sheltersInDistrict = shelters.filter(s => !districtFilter || s.district === districtFilter);
  const referenceLacs = districtFilter
    ? (campFilterOptions.lacs_by_district?.[districtFilter] || [])
    : Object.values(campFilterOptions.lacs_by_district || {}).flat();
  const availableLacs = [...new Set([...sheltersInDistrict.map(s => s.lac), ...referenceLacs].filter(Boolean))].sort();
  const selectedShelter = shelters.find(s => Number(s.id) === Number(form.shelter_id));
  const managedCampKeys = new Set(shelters.map(s => s.source_key).filter(Boolean));
  const searchNeedle = referenceQuery.trim().toLocaleLowerCase();
  const directoryRows = [
    ...visibleShelters
      .filter(s => !searchNeedle || `${s.name} ${s.district} ${s.lac} ${s.address} ${s.building_type}`.toLocaleLowerCase().includes(searchNeedle))
      .filter(s => directoryCategory !== "camps" || s.source_name === "KSDMA" || s.building_type === "Relief camp")
      .filter(s => directoryCategory !== "available" || (s.is_active && s.available > 0))
      .map(s => ({ ...s, rowType: "managed", rowKey: `shelter-${s.id}` })),
    ...(referenceCamps.items || [])
      .filter(camp => !managedCampKeys.has(camp.source_key || `ksdma-camp:${camp.id}`))
      .filter(camp => !districtFilter || camp.district === districtFilter)
      .filter(camp => !lacFilter || camp.lac === lacFilter)
      .filter(camp => directoryCategory !== "available")
      .map(camp => ({
        ...camp,
        rowType: "camp",
        rowKey: `camp-${camp.id}`,
        address: [camp.village, camp.local_body, camp.district].filter(Boolean).join(", "),
        latitude: camp.latitude,
        longitude: camp.longitude,
        map_url: camp.map_url,
      })),
  ];
  const groupedDirectoryRows = directoryRows.reduce((groups, row) => {
    (groups[row.district || "Kerala"] ||= []).push(row);
    return groups;
  }, {});
  const mappableDirectoryRows = directoryRows.filter(row => Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude)) && Number(row.latitude) >= 8 && Number(row.latitude) <= 13 && Number(row.longitude) >= 74 && Number(row.longitude) <= 78);
  const shelterMapCenter = mappableDirectoryRows.length ? [mappableDirectoryRows.reduce((sum, row) => sum + Number(row.latitude), 0) / mappableDirectoryRows.length, mappableDirectoryRows.reduce((sum, row) => sum + Number(row.longitude), 0) / mappableDirectoryRows.length] : [10.5, 76.2];

  async function load() {
    if (!token()) return;
    const response = await fetch(`${API}/requests/my`, { headers: { Authorization: `Bearer ${token()}` } });
    if (response.ok) setRequests(await response.json());
  }
  useEffect(() => {
    load().catch(() => {});
    const interval = window.setInterval(() => load().catch(() => {}), 15000);
    window.addEventListener("focus", load);
    return () => { window.clearInterval(interval); window.removeEventListener("focus", load); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API}/reference-camps/filters`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || "Camp district filters are unavailable.");
        setCampFilterOptions(data);
      })
      .catch(error => { if (error.name !== "AbortError") console.warn("Unable to load complete camp filter options:", error.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(referencePage), page_size: "30" });
    if (districtFilter) params.set("district", districtFilter);
    if (lacFilter) params.set("lac", lacFilter);
    if (referenceQuery) params.set("search", referenceQuery);
    setReferenceLoading(true);
    setReferenceError("");
    fetch(`${API}/reference-camps?${params}`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || "KSDMA camp locations are unavailable.");
        setReferenceCamps(data);
      })
      .catch(error => { if (error.name !== "AbortError") setReferenceError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setReferenceLoading(false); });
    return () => controller.abort();
  }, [districtFilter, lacFilter, referencePage, referenceQuery]);
  useEffect(() => {
    if (requestFormOpen && citizenShelterView === "find") requestFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [requestFormOpen, requestStep, citizenShelterView]);
  async function toggleHistory(id) {
    if (histories[id]) { setHistories(v => ({ ...v, [id]: null })); return; }
    try { const r = await fetch(`${API}/requests/my/${id}/history`, { headers: { Authorization: `Bearer ${token()}` } }); const data = await r.json(); if (!r.ok) throw new Error(data.detail || "Could not load status history."); setHistories(v => ({ ...v, [id]: data })); }
    catch (e) { setError(e.message); }
  }
  function useLocation() {
    if (!navigator.geolocation) { setError("Location access is unavailable in this browser."); return; }
    navigator.geolocation.getCurrentPosition(p => { setForm(v => ({ ...v, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })); setNotice("Your current location was added to the request."); }, () => setError("Could not read your location. Enter your area below."), { enableHighAccuracy: true, timeout: 10000 });
  }
  function findNearbyShelters() {
    setError(""); setNotice("");
    if (!navigator.geolocation) { setError("Location access is unavailable in this browser."); return; }
    navigator.geolocation.getCurrentPosition(position => {
      const latitude = position.coords.latitude; const longitude = position.coords.longitude;
      const candidates = [...shelters, ...(referenceCamps.items || [])].filter(item => item.district && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude)) && Number(item.latitude) >= 8 && Number(item.latitude) <= 13 && Number(item.longitude) >= 74 && Number(item.longitude) <= 78);
      if (!candidates.length) { setError("No shelter locations with map pins are available to compare yet."); return; }
      const nearest = candidates.reduce((best, item) => {
        const distance = distanceKm(latitude, longitude, Number(item.latitude), Number(item.longitude));
        return !best || distance < best.distance ? { ...item, distance } : best;
      }, null);
      setDistrictFilter(nearest.district); setLacFilter(nearest.lac || ""); setReferencePage(1); setDirectoryView("list"); setRequestFormOpen(false); setForm(blankForm());
      setNotice(`Showing ${nearest.lac ? `${nearest.lac}, ` : ""}${nearest.district} based on your device location. Location stays on this device.`);
    }, () => setError("Could not read your location. Choose a district and constituency instead."), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  function chooseShelter(shelter) {
    setSelectedReferenceCamp(null);
    setForm(value => ({ ...value, shelter_id: String(shelter.id) }));
    setRequestFormOpen(false);
    setRequestStep("details");
    setError("");
    setNotice("");
  }
  function chooseReferenceCamp(camp) {
    setSelectedReferenceCamp(camp);
    setForm(blankForm());
    setRequestFormOpen(false);
    setError("");
    setNotice("");
  }
  function validate() {
    if (!form.shelter_id || form.household_name.trim().length < 2 || !/^\d{4}$/.test(form.aadhaar_last4) || form.phone.trim().length < 7 || Number(form.people_count) < 1 || form.citizen_location.trim().length < 3 || form.reason.trim().length < 5) {
      setError("Complete the required fields, including your location and reason."); return false;
    }
    if (selectedShelter && Number(form.people_count) > selectedShelter.available) { setError(`This shelter currently lists ${selectedShelter.available} available places. Reduce the household size or choose another shelter.`); return false; }
    return true;
  }
  function continueToReview() {
    setError(""); setNotice("");
    if (!token()) { setError("Sign in before saving a shelter request."); return; }
    if (!validate()) return;
    setRequestStep("review");
  }
  async function saveOffline() {
    setError(""); setNotice("");
    if (!token()) { setError("Sign in before saving a shelter request."); return; }
    if (idPhoto) { setError("Identification photos need an internet connection. Submit the request when you are online."); return; }
    if (!validate()) return;
    const id = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const payload = { ...form, shelter_id: Number(form.shelter_id), people_count: Number(form.people_count), client_request_id: id };
    setBusy(true);
    try { await queueOfflineRequest({ id, type: "shelter", payload, queued_at: new Date().toISOString() }); setNotice("Saved on this device. It will sync when the connection returns."); setForm(blankForm()); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function submit(event) {
    event.preventDefault(); setError(""); setNotice("");
    if (requestStep === "details") { continueToReview(); return; }
    setBusy(true);
    if (!token()) { setError("Sign in to submit a shelter request."); setBusy(false); return; }
    if (!validate()) { setBusy(false); return; }
    if (idPhoto && !navigator.onLine) { setError("Identification photos need an internet connection. Submit the request when you are online."); setBusy(false); return; }
    const clientRequestId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const payload = { ...form, shelter_id: Number(form.shelter_id), people_count: Number(form.people_count), client_request_id: clientRequestId };
    try {
      const response = await fetch(`${API}/requests`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Could not submit shelter request.");
      let photoMessage = "";
      if (idPhoto) {
        const image = new FormData(); image.append("image", idPhoto);
        const upload = await fetch(`${API}/requests/${data.id}/id-photo`, { method: "POST", headers: { Authorization: `Bearer ${token()}` }, body: image });
        if (!upload.ok) { const details = await upload.json().catch(() => ({})); photoMessage = ` The request was received, but the ID photo could not be saved: ${details.detail || "upload failed"}.`; }
      }
      setNotice(`Shelter request #${data.id} sent to the local rescue team.${data.eta_estimate_minutes ? ` Estimated review window: about ${data.eta_estimate_minutes} minutes (estimate only).` : ""}${photoMessage}`);
      setForm(blankForm()); setIdPhoto(null); setRequestFormOpen(false); setRequestStep("details"); setCitizenShelterView("requests"); await load();
    } catch (err) {
      if ((err instanceof TypeError || !navigator.onLine) && !idPhoto) {
        try { await queueOfflineRequest({ id: clientRequestId, type: "shelter", payload, queued_at: new Date().toISOString() }); setNotice("Saved on this device. It will sync when the connection returns."); setForm(blankForm()); }
        catch (queueError) { setError(queueError.message); }
      } else setError(err.message);
    } finally { setBusy(false); }
  }
  return <main className="shelter-request-page"><header><div><span className="shelter-eyebrow">KAAVALAL · {language === "ml" ? "പൗര സേവനങ്ങൾ" : "CITIZEN SERVICES"}</span><h1>{citizenShelterView === "find" ? "Shelter support" : "My shelter requests"}</h1><p>{citizenShelterView === "find" ? "Find a shelter or relief camp, check its source and availability, then request a place at an active shelter." : "Follow the status of your household shelter requests."}</p></div></header>
    <nav className="shelter-page-tabs" aria-label="Shelter services"><button type="button" className={citizenShelterView === "find" ? "selected" : ""} aria-current={citizenShelterView === "find" ? "page" : undefined} onClick={() => setCitizenShelterView("find")}>Find a shelter</button><button type="button" className={citizenShelterView === "requests" ? "selected" : ""} aria-current={citizenShelterView === "requests" ? "page" : undefined} onClick={() => { setCitizenShelterView("requests"); setRequestFormOpen(false); }}>My requests <span>{requests.length}</span></button></nav>
    {(error || notice) && <div className={`shelter-feedback ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>{error || notice}</div>}
    {citizenShelterView === "find" && <>
    <section className="citizen-shelter-directory shelter-directory-workspace" aria-labelledby="shelter-directory-title">
      <div className="shelter-directory-heading"><div><h2 id="shelter-directory-title">Shelters and relief camps</h2><p>Select a verified shelter to request a place, or select a KSDMA camp to check its location and reference details.</p></div><span className="camp-directory-count">{referenceCamps.total.toLocaleString()} camp locations</span></div>
      <form className="shelter-directory-controls" onSubmit={event => { event.preventDefault(); setReferencePage(1); setReferenceQuery(referenceSearch.trim()); }}>
        <label className="shelter-search-field"><span>Search by name, village, or area</span><input value={referenceSearch} onChange={event => setReferenceSearch(event.target.value)} maxLength={160} placeholder="e.g. camp, panchayat, or district" aria-label="Search shelters and camps"/><button type="submit">Search</button></label>
        <label><span>District</span><select value={districtFilter} onChange={event => { setDistrictFilter(event.target.value); setLacFilter(""); setReferencePage(1); setForm(blankForm()); setSelectedReferenceCamp(null); setRequestFormOpen(false); }}><option value="">All districts</option>{districts.map(district => <option key={district}>{district}</option>)}</select></label>
        <label><span>Constituency</span><select value={lacFilter} onChange={event => { setLacFilter(event.target.value); setReferencePage(1); setSelectedReferenceCamp(null); setRequestFormOpen(false); }} disabled={!availableLacs.length}><option value="">All constituencies</option>{availableLacs.map(lac => <option key={lac}>{lac}</option>)}</select></label>
      </form>
      <div className="shelter-directory-toolbar">
        <div className="shelter-filter-tabs" role="group" aria-label="Filter shelter locations">
          {[['all', 'All locations'], ['available', 'Accepting requests'], ['camps', 'Relief camps']].map(([value, label]) => <button type="button" key={value} className={directoryCategory === value ? 'selected' : ''} aria-pressed={directoryCategory === value} onClick={() => setDirectoryCategory(value)}>{label}</button>)}
        </div>
        <div className="shelter-view-toggle" role="group" aria-label="Directory view">
          <button type="button" className={directoryView === 'list' ? 'selected' : ''} aria-pressed={directoryView === 'list'} onClick={() => setDirectoryView('list')}>List</button>
          <button type="button" className={directoryView === 'map' ? 'selected' : ''} aria-pressed={directoryView === 'map'} onClick={() => setDirectoryView('map')}>Map</button>
        </div>
        <button type="button" className="shelter-nearby-action" onClick={findNearbyShelters}>◎ Use my location</button>
      </div>
      <p className="shelter-directory-note"><b>Demo assumption:</b> KSDMA camps with valid map locations and listed capacity are treated as accepted shelters. Their displayed capacity is source data, not live availability; ask the district control room at <b>1077</b> before travelling.</p>
      <div className="shelter-results-layout"><div className="shelter-results-column">
      {referenceError && <p className="shelter-empty" role="alert">{referenceError}</p>}
      {referenceLoading ? <p className="shelter-empty" role="status">Loading shelter locations…</p> : directoryView === 'map' ? <><div className="shelter-map-legend"><span><i className="managed"/>Active directory shelter</span><span><i className="reference"/>KSDMA reference camp</span></div><div className="shelter-directory-map" aria-label="Map of listed shelters and camps">
        <MapContainer key={`${districtFilter}-${lacFilter}`} center={shelterMapCenter} zoom={lacFilter ? 10 : districtFilter ? 8 : 7} scrollWheelZoom={false}>
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          {mappableDirectoryRows.map(row => <CircleMarker key={row.rowKey} center={[Number(row.latitude), Number(row.longitude)]} radius={row.rowType === 'managed' ? 8 : 6} pathOptions={{ color: row.rowType === 'managed' ? '#c71f35' : '#171719', fillColor: row.rowType === 'managed' ? '#c71f35' : '#171719', fillOpacity: .85 }} eventHandlers={{ click: () => row.rowType === 'managed' ? chooseShelter(row) : chooseReferenceCamp(row) }}><Popup><b>{row.name}</b><br/>{row.district}{row.lac ? ` · ${row.lac}` : ''}<br/>{row.rowType === 'managed' ? `${row.available} spaces available` : 'KSDMA reference camp · status unverified'}<br/><a href={row.rowType === 'managed' ? `https://www.google.com/maps?q=${row.latitude},${row.longitude}` : row.map_url} target="_blank" rel="noreferrer">Open directions</a></Popup></CircleMarker>)}
        </MapContainer>
      </div></> : !Object.keys(groupedDirectoryRows).length ? <p className="shelter-empty">No matching shelters or camps. Try another district or search term.</p> : <div className="shelter-district-groups">
          {Object.entries(groupedDirectoryRows).sort(([a], [b]) => a.localeCompare(b)).map(([district, rows]) => <section className="shelter-district-group" key={district}>
          <h3>{district}<span>{rows.length} location{rows.length === 1 ? '' : 's'}</span></h3>
          <div className="shelter-directory-rows">{rows.map(row => <article className={`shelter-directory-row ${row.rowType === 'camp' && selectedReferenceCamp?.id === row.id ? 'selected-reference' : ''}`} key={row.rowKey}>
            <div className="shelter-row-main"><span className={`shelter-kind ${row.rowType}`}>{row.rowType === 'managed' ? row.building_type : 'KSDMA relief camp'}</span><h4>{row.name}</h4><p>{row.address || row.local_body || row.district}{row.lac ? ` · ${row.lac}` : ''}</p></div>
            <div className="shelter-row-capacity">{row.rowType === 'managed' ? <><b>{row.available}</b><span>{row.source_name === 'KSDMA' ? 'demo spaces' : 'spaces available'}</span><small>{row.source_name === 'KSDMA' ? 'Source-listed capacity · not live' : 'Availability recorded by the response team'}</small></> : <><b>{row.listed_capacity ?? '—'}</b><span>{row.listed_capacity == null ? 'capacity not listed' : 'source-listed capacity'}</span></>}</div>
            <div className="shelter-row-actions"><a href={row.rowType === 'managed' ? `https://www.google.com/maps?q=${row.latitude},${row.longitude}` : row.map_url} target="_blank" rel="noreferrer">Directions ↗</a>{row.rowType === 'managed' ? <button type="button" className={Number(form.shelter_id) === row.id ? "chosen" : ""} disabled={!row.is_active || row.available <= 0} onClick={() => chooseShelter(row)}>{Number(form.shelter_id) === row.id ? 'Selected' : row.available > 0 ? 'Select shelter' : 'Full'}</button> : <button type="button" className={selectedReferenceCamp?.id === row.id ? "chosen" : ""} onClick={() => chooseReferenceCamp(row)}>{selectedReferenceCamp?.id === row.id ? 'Selected camp' : 'View camp'}</button>}</div>
          </article>)}</div>
        </section>)}
      </div>}
      {!referenceError && referenceCamps.total > referenceCamps.page_size && <div className="camp-directory-pagination"><span>Camp locations · page {referenceCamps.page} of {Math.ceil(referenceCamps.total / referenceCamps.page_size)}</span><div><button type="button" disabled={referencePage <= 1 || referenceLoading} onClick={() => setReferencePage(page => Math.max(1, page - 1))}>Previous</button><button type="button" disabled={referencePage >= Math.ceil(referenceCamps.total / referenceCamps.page_size) || referenceLoading} onClick={() => setReferencePage(page => page + 1)}>Next</button></div></div>}
      </div><aside className="shelter-selection-panel" aria-live="polite">{selectedShelter ? <><span className="shelter-panel-kicker">SELECTED SHELTER</span><h3>{selectedShelter.name}</h3><p>{selectedShelter.address || selectedShelter.lac} · {selectedShelter.district}</p><dl><div><dt>{selectedShelter.source_name === "KSDMA" ? "Demo capacity" : "Availability"}</dt><dd>{selectedShelter.available} places</dd></div><div><dt>Site type</dt><dd>{selectedShelter.building_type || "District shelter"}</dd></div><div><dt>Directory status</dt><dd>{selectedShelter.source_name === "KSDMA" ? "Demo-approved" : selectedShelter.is_active ? "Accepting requests" : "Not accepting requests"}</dd></div></dl><a href={`https://www.google.com/maps?q=${selectedShelter.latitude},${selectedShelter.longitude}`} target="_blank" rel="noreferrer">Get directions ↗</a><button type="button" className="shelter-primary-action" disabled={!selectedShelter.is_active || selectedShelter.available <= 0} onClick={() => { setRequestFormOpen(true); setRequestStep("details"); setError(""); setNotice(""); }}>{selectedShelter.available > 0 ? "Request a place" : "No space available"}</button><small>{selectedShelter.source_name === "KSDMA" ? "Demo only: this uses source-listed capacity, not live occupancy." : "A request is not a confirmed reservation."}</small></> : selectedReferenceCamp ? <><span className="shelter-panel-kicker">KSDMA REFERENCE CAMP</span><h3>{selectedReferenceCamp.name}</h3><p>{[selectedReferenceCamp.village, selectedReferenceCamp.local_body, selectedReferenceCamp.district].filter(Boolean).join(" · ")}</p><dl><div><dt>Source-listed capacity</dt><dd>{selectedReferenceCamp.listed_capacity ?? "Not listed"}</dd></div><div><dt>Current status</dt><dd>Not in request directory</dd></div><div><dt>Demo availability</dt><dd>{selectedReferenceCamp.listed_capacity > 0 ? "Import to enable requests" : "Capacity unavailable"}</dd></div></dl><a href={selectedReferenceCamp.map_url} target="_blank" rel="noreferrer">Check directions ↗</a><p className="shelter-camp-verification-note">Use the admin shelter page’s “Import all as demo-approved” action. Camps with usable coordinates and source-listed capacity will then appear as requestable demo shelters.</p><small>Demo capacities come from KSDMA reference data and are not live availability.</small></> : <><span className="shelter-panel-kicker">NEXT STEP</span><h3>Select a shelter or camp</h3><p>Choose an active shelter to request a place, or select a KSDMA camp to review its location and reference information.</p></>}</aside></div>
    </section>
    {requestFormOpen && selectedShelter && <section ref={requestFormRef} className="shelter-request-workspace" aria-labelledby="shelter-request-title"><div className="shelter-request-form-heading"><div><span className="shelter-panel-kicker">{requestStep === "details" ? "SHELTER REQUEST · STEP 2 OF 3" : "SHELTER REQUEST · STEP 3 OF 3"}</span><h2 id="shelter-request-title">{selectedShelter.name}</h2><p>{selectedShelter.lac} · {selectedShelter.district} · {selectedShelter.available} places currently listed</p></div><button type="button" className="shelter-close-form" onClick={() => { setRequestFormOpen(false); setRequestStep("details"); setError(""); }}>Back to shelters</button></div><div className="shelter-request-progress"><span className="complete"><i>✓</i><b>Shelter</b></span><em/><span className={requestStep === "details" ? "active" : "complete"}><i>2</i><b>Your household</b></span><em/><span className={requestStep === "review" ? "active" : ""}><i>3</i><b>Review</b></span></div><form onSubmit={submit} className="shelter-request-form">
      {requestStep === "details" ? <><div className="shelter-form-grid"><label>{t("Household contact name", language)}<input required minLength="2" maxLength="150" value={form.household_name} onChange={e => setForm(v => ({ ...v, household_name: e.target.value }))}/></label><label>{t("People in household", language)}<input type="number" min="1" max={Math.min(1000, selectedShelter.available)} required value={form.people_count} onChange={e => setForm(v => ({ ...v, people_count: e.target.value }))}/></label><label>{t("Phone number", language)}<input required type="tel" minLength="7" maxLength="20" value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))}/></label><label>{t("Aadhaar last 4 digits", language)}<input required inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={form.aadhaar_last4} onChange={e => setForm(v => ({ ...v, aadhaar_last4: e.target.value.replace(/\D/g, "").slice(0, 4) }))}/><small>Only the last four digits are requested.</small></label></div>
      <label className="shelter-form-label">Your current location / area<input required maxLength="500" value={form.citizen_location} onChange={e => setForm(v => ({ ...v, citizen_location: e.target.value }))} placeholder="House, street, landmark, locality"/></label><button type="button" className="shelter-secondary-action" onClick={useLocation}>Use my current location</button>{(form.latitude || form.longitude) && <p className="shelter-selected-capacity">GPS location added: {form.latitude}, {form.longitude}</p>}
      <label className="shelter-form-label">Why does your household need shelter?<textarea required minLength="5" maxLength="2000" rows="3" value={form.reason} onChange={e => setForm(v => ({ ...v, reason: e.target.value }))} placeholder="Briefly describe what support is needed"/></label><label className="shelter-form-label">Medical or accessibility needs <small>Optional</small><textarea maxLength="2000" rows="2" value={form.special_needs} onChange={e => setForm(v => ({ ...v, special_needs: e.target.value }))} placeholder="For example, wheelchair access or medication support"/></label>
      <details className="shelter-optional-id"><summary>Optional identity document</summary><label>Photo of identification card<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e => setIdPhoto(e.target.files?.[0] || null)}/><small>Only share if needed for verification · JPEG, PNG, or WebP · up to 5 MB</small></label></details><p className="shelter-privacy">Your request is shared with the response team covering this shelter. A request does not reserve a place until it is confirmed.</p><div className="shelter-request-actions"><button type="button" className="shelter-history-toggle" onClick={saveOffline} disabled={busy}>Save on this device</button><button type="button" className="shelter-primary-action" onClick={continueToReview}>Review request →</button></div></> : <><div className="shelter-request-review"><div><span>Shelter</span><b>{selectedShelter.name}</b><small>{selectedShelter.lac} · {selectedShelter.district}</small></div><div><span>Household contact</span><b>{form.household_name}</b><small>{form.phone} · Aadhaar ending {form.aadhaar_last4}</small></div><div><span>People needing a place</span><b>{form.people_count}</b><small>{selectedShelter.available} spaces currently listed</small></div><div><span>Your area</span><b>{form.citizen_location}</b><small>{form.latitude && form.longitude ? `GPS ${form.latitude}, ${form.longitude}` : "Location entered by you"}</small></div><div><span>Reason for request</span><b>{form.reason}</b></div>{form.special_needs && <div><span>Additional support</span><b>{form.special_needs}</b></div>}{idPhoto && <div><span>Optional document</span><b>{idPhoto.name}</b></div>}</div><p className="shelter-privacy">Review the details before sending. The rescue team will confirm whether a place can be provided.</p><div className="shelter-request-actions"><button type="button" className="shelter-history-toggle" onClick={() => setRequestStep("details")}>← Edit details</button><button type="submit" className="shelter-primary-action" disabled={busy || Number(form.people_count) > selectedShelter.available}>{busy ? "Sending request…" : "Send shelter request"}</button></div></>}
      </form></section>}
    </>}
    {citizenShelterView === "requests" && <section className="shelter-my-requests shelter-requests-list"><h2>My shelter requests</h2>{requests.length ? requests.map(r => <article key={r.id}><div className="shelter-request-card-heading"><div><b>{r.preferred_shelter?.name || `Shelter request #${r.id}`}</b><span>{r.lac} · {r.district} · {r.people_count} people</span></div><strong className={`shelter-status ${r.status.toLowerCase()}`}>{t(r.status, language)}</strong></div><p>Submitted {new Date(r.created_at).toLocaleString(localeName(language))}{r.eta_estimate_minutes ? ` · Estimated review: about ${r.eta_estimate_minutes} minutes (estimate only)` : ""}</p>{r.assigned_shelter && <div className="shelter-assignment-result"><b>Response team assigned {r.assigned_shelter.name}</b><span>{r.assigned_shelter.address} · {r.assigned_shelter.lac}, {r.assigned_shelter.district}</span><span>Capacity: {r.assigned_shelter.occupied}/{r.assigned_shelter.capacity}</span><a href={`https://www.google.com/maps?q=${r.assigned_shelter.latitude},${r.assigned_shelter.longitude}`} target="_blank" rel="noreferrer">Open assigned shelter map ↗</a></div>}{r.acceptance_id && r.assigned_shelter && <ShelterCheckinQr acceptanceId={r.acceptance_id} name={r.household_name} peopleCount={r.people_count} shelterName={r.assigned_shelter.name}/ >}{r.status === "Rejected" && <p className="shelter-rejected-note">The response team could not accept this request. You can submit another request for a different active shelter.</p>}<button type="button" className="shelter-history-toggle" onClick={() => toggleHistory(r.id)}>{histories[r.id] ? "Hide update history" : "View update history"}</button>{histories[r.id] && <ol className="request-status-history">{histories[r.id].map(e => <li key={e.id}><b>{t(e.status, language)}</b><span>{e.note}</span><small>{new Date(e.created_at).toLocaleString(localeName(language))}</small></li>)}</ol>}</article>) : <p>Your submitted shelter requests and their review updates will appear here.</p>}</section>}
  </main>;
}
