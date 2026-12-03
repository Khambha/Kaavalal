import { useEffect, useState } from "react";
import { getToken } from "../services/auth";
import "./responder-shelter-operations.css";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
const keyOf = value => String(value || "").trim().toLocaleLowerCase();

function ShelterRequestPhoto({ requestId }) {
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoError, setPhotoError] = useState("");
  async function togglePhoto() {
    if (photoUrl) { URL.revokeObjectURL(photoUrl); setPhotoUrl(""); return; }
    setPhotoError("");
    try {
      const response = await fetch(`${API_URL}/api/shelters/requests/${requestId}/id-photo`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.detail || "Could not open the ID photo."); }
      setPhotoUrl(URL.createObjectURL(await response.blob()));
    } catch (error) { setPhotoError(error.message); }
  }
  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);
  return <div className="shelter-id-photo"><button type="button" onClick={togglePhoto}>{photoUrl ? "Hide ID photo" : "View ID photo"}</button>{photoError && <small role="alert">{photoError}</small>}{photoUrl && <img src={photoUrl} alt={`Identification photo for shelter request ${requestId}`} />}</div>;
}

export default function ResponderShelterOperations({
  shelters = [], shelterRequests = [], coverageDistricts = [], loading = false, busyId,
  districtFilter = "", onDistrictChange,
  shelterChoices = {}, setShelterChoices, occupancyAmounts = {}, setOccupancyAmounts,
  onDecision, onAssign, onAdjustOccupancy, onRefresh,
}) {
  const [workspace, setWorkspace] = useState("requests");
  const [lacFilter, setLacFilter] = useState("");
  const [selectedRequestId, setSelectedRequestId] = useState(null);
  const [selectedShelterId, setSelectedShelterId] = useState(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const coverageKeys = new Set(coverageDistricts.map(keyOf));
  const districtOptions = [...new Set([...shelters.map(item => item.district), ...shelterRequests.map(item => item.district), districtFilter].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const lacOptions = [...new Set([...shelters, ...shelterRequests]
    .filter(item => !districtFilter || keyOf(item.district) === keyOf(districtFilter))
    .map(item => item.lac).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const matchesArea = item => (!districtFilter || keyOf(item.district) === keyOf(districtFilter)) && (!lacFilter || keyOf(item.lac) === keyOf(lacFilter));
  const requestRows = [...shelterRequests].filter(matchesArea).sort((a, b) =>
    keyOf(a.district).localeCompare(keyOf(b.district))
      || keyOf(a.lac).localeCompare(keyOf(b.lac))
      || (a.status === "Pending" ? -1 : 0) - (b.status === "Pending" ? -1 : 0)
      || new Date(b.created_at || 0) - new Date(a.created_at || 0));
  const shelterRows = [...shelters].filter(matchesArea).sort((a, b) => keyOf(a.district).localeCompare(keyOf(b.district)) || keyOf(a.lac).localeCompare(keyOf(b.lac)) || keyOf(a.name).localeCompare(keyOf(b.name)));
  const coveredRows = shelterRows.filter(item => coverageKeys.has(keyOf(item.district)));
  const selectedRequest = requestRows.find(item => String(item.id) === String(selectedRequestId)) || requestRows[0] || null;
  const selectedShelter = shelterRows.find(item => String(item.id) === String(selectedShelterId)) || coveredRows[0] || shelterRows[0] || null;
  const availablePlaces = coveredRows.reduce((total, item) => total + Number(item.available || 0), 0);
  const activeShelterCount = coveredRows.filter(item => item.is_active).length;
  const pendingRequestCount = requestRows.filter(item => item.status === "Pending").length;

  useEffect(() => {
    setLacFilter("");
    setMobileDetailOpen(false);
  }, [districtFilter]);

  function sheltersForRequest(item) {
    const peopleCount = Number(item.people_count || 0);
    return shelters.filter(shelter => shelter.is_active && shelter.can_assign
      && coverageKeys.has(keyOf(shelter.district))
      && keyOf(shelter.district) === keyOf(item.district)
      && Number(shelter.available || 0) + (shelter.id === item.assigned_shelter?.id ? peopleCount : 0) >= peopleCount);
  }

  function changeDistrict(value) {
    onDistrictChange?.(value);
    setLacFilter("");
    setMobileDetailOpen(false);
  }

  function updateTab(value) {
    setWorkspace(value);
    setMobileDetailOpen(false);
  }

  function capacityPercent(shelter) {
    const capacity = Number(shelter.capacity || 0);
    return capacity ? Math.min(100, Math.max(0, Number(shelter.occupied || 0) / capacity * 100)) : 0;
  }

  const areaFilters = <div className="shelter-ops-filters">
    <label><span>District</span><select value={districtFilter} onChange={event => changeDistrict(event.target.value)}><option value="">All districts</option>{districtOptions.map(district => <option key={district} value={district}>{district}</option>)}</select></label>
    <label><span>Constituency (LAC)</span><select value={lacFilter} onChange={event => { setLacFilter(event.target.value); setMobileDetailOpen(false); }} disabled={!lacOptions.length}><option value="">All constituencies</option>{lacOptions.map(lac => <option key={lac} value={lac}>{lac}</option>)}</select></label>
    {(districtFilter || lacFilter) && <button type="button" className="shelter-filter-reset" onClick={() => { onDistrictChange?.(""); setLacFilter(""); setMobileDetailOpen(false); }}>Clear filters</button>}
  </div>;

  return <div className="shelter-operations-workspace">
    <div className="responder-shelter-tabs" role="tablist" aria-label="Shelter workspace">
      <button type="button" role="tab" aria-selected={workspace === "requests"} className={workspace === "requests" ? "selected" : ""} onClick={() => updateTab("requests")}>Requests <span>{shelterRequests.filter(item => item.status === "Pending").length}</span></button>
      <button type="button" role="tab" aria-selected={workspace === "capacity"} className={workspace === "capacity" ? "selected" : ""} onClick={() => updateTab("capacity")}>Shelter capacity <span>{coveredRows.length || shelters.filter(item => coverageKeys.has(keyOf(item.district))).length}</span></button>
    </div>
    {areaFilters}

    {workspace === "requests" && <section className="shelter-ops shelter-requests-view">
      <div className="responder-feed-heading"><div><h2>Household requests</h2><p>Review the household, check available space, then accept and assign or reject.</p></div><span>{pendingRequestCount} pending review</span><button type="button" onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button></div>
      {loading && !shelterRequests.length ? <p className="responder-empty">Loading shelter requests…</p> : !requestRows.length ? <p className="responder-empty">No shelter requests match these filters.</p> : <div className={`shelter-ops-split${mobileDetailOpen ? " is-mobile-detail" : ""}`}>
        <section className="shelter-ops-list-panel" aria-label="Household request list">
          <div className="shelter-ops-list-heading"><div><h3>Request queue</h3><p>Sorted by district and constituency</p></div><span>{requestRows.length}</span></div>
          <div className="shelter-ops-list">
            {requestRows.map(item => <button type="button" key={item.id} className={`shelter-request-row${String(selectedRequest?.id) === String(item.id) ? " is-selected" : ""}`} aria-pressed={String(selectedRequest?.id) === String(item.id)} onClick={() => { setSelectedRequestId(item.id); setMobileDetailOpen(true); }}>
              <span className={`shelter-request-status status-${String(item.status || "pending").toLowerCase().replace(/\s+/g, "-")}`}>{item.status}</span>
              <b className="shelter-request-household">Household · {item.people_count} {Number(item.people_count) === 1 ? "person" : "people"}</b>
              <span className="shelter-request-area">{item.lac || "Constituency not listed"} · {item.district}</span>
              <small>{item.preferred_shelter?.name ? `Preferred: ${item.preferred_shelter.name}` : "No preferred shelter"}</small>
              {item.special_needs && <span className="shelter-needs-label">Special assistance noted</span>}
            </button>)}
          </div>
        </section>
        <section className="shelter-ops-detail-panel" aria-label="Selected household request">
          <button type="button" className="shelter-ops-back" onClick={() => setMobileDetailOpen(false)}>← Back to requests</button>
          {selectedRequest ? <article className="shelter-selected-detail">
            <header className="shelter-detail-heading"><div><span className="shelter-detail-kicker">REQUEST · {selectedRequest.lac || "LAC unavailable"} · {selectedRequest.district}</span><h3>{selectedRequest.household_name || `Household of ${selectedRequest.people_count}`}</h3><p>{selectedRequest.people_count} {Number(selectedRequest.people_count) === 1 ? "person" : "people"} · {selectedRequest.status}</p></div><span className={`shelter-request-status status-${String(selectedRequest.status || "pending").toLowerCase().replace(/\s+/g, "-")}`}>{selectedRequest.status}</span></header>
            {selectedRequest.acceptance_id && <p className="shelter-detail-copy"><b>Acceptance reference:</b> {selectedRequest.acceptance_id}</p>}
            <div className="shelter-detail-facts">
              <div><span>Preferred shelter</span><b>{selectedRequest.preferred_shelter?.name || "No preference provided"}</b></div>
              <div><span>Contact</span><b>{selectedRequest.phone || "Not provided"}</b></div>
              <div><span>Identity reference</span><b>{selectedRequest.aadhaar_last4 ? `Ending ${selectedRequest.aadhaar_last4}` : "Not provided"}</b></div>
              <div><span>Request received</span><b>{selectedRequest.created_at ? new Date(selectedRequest.created_at).toLocaleString() : "—"}</b></div>
            </div>
            {selectedRequest.citizen_location && <p className="shelter-detail-copy"><b>Request location:</b> {selectedRequest.citizen_location}{selectedRequest.latitude != null && selectedRequest.longitude != null && <> · <a href={`https://www.google.com/maps?q=${selectedRequest.latitude},${selectedRequest.longitude}`} target="_blank" rel="noreferrer">Open location ↗</a></>}</p>}
            {selectedRequest.reason && <p className="shelter-detail-copy"><b>Reason:</b> {selectedRequest.reason}</p>}
            {selectedRequest.special_needs && <p className="shelter-detail-assistance"><b>Special assistance:</b> {selectedRequest.special_needs}</p>}
            {selectedRequest.id_photo_available && <ShelterRequestPhoto requestId={selectedRequest.id} />}
            {selectedRequest.assigned_shelter && <p className="shelter-detail-copy"><b>Assigned shelter:</b> {selectedRequest.assigned_shelter.name} · {selectedRequest.assigned_shelter.occupied}/{selectedRequest.assigned_shelter.capacity} occupied{selectedRequest.assigned_shelter.latitude != null && selectedRequest.assigned_shelter.longitude != null && <> · <a href={`https://www.google.com/maps?q=${selectedRequest.assigned_shelter.latitude},${selectedRequest.assigned_shelter.longitude}`} target="_blank" rel="noreferrer">Map ↗</a></>}</p>}
            {selectedRequest.status === "Pending" && <div className="shelter-detail-decision">
              <label><span>Assign to an in-coverage shelter with enough space</span><select value={shelterChoices[selectedRequest.id] || selectedRequest.preferred_shelter?.id || ""} onChange={event => setShelterChoices(previous => ({ ...previous, [selectedRequest.id]: event.target.value }))}><option value="">Choose an available shelter</option>{sheltersForRequest(selectedRequest).map(shelter => <option key={shelter.id} value={shelter.id}>{shelter.name} · {shelter.lac}, {shelter.district} · {shelter.available} free</option>)}</select></label>
              {!sheltersForRequest(selectedRequest).length && <p className="shelter-capacity-warning">No in-coverage shelter currently has enough free places for this household.</p>}
              <div className="shelter-detail-actions"><button type="button" className="shelter-accept-action" disabled={busyId === `shelter-${selectedRequest.id}` || !sheltersForRequest(selectedRequest).some(shelter => shelter.id === Number(shelterChoices[selectedRequest.id] || selectedRequest.preferred_shelter?.id))} onClick={() => onDecision(selectedRequest, "Approved", shelterChoices[selectedRequest.id] || selectedRequest.preferred_shelter?.id)}>Accept and assign</button><button type="button" className="shelter-reject-action" disabled={busyId === `shelter-${selectedRequest.id}`} onClick={() => onDecision(selectedRequest, "Rejected")}>Reject request</button></div>
            </div>}
            {["Approved", "Assigned"].includes(selectedRequest.status) && <div className="shelter-detail-decision">
              <label><span>Change assigned shelter</span><select value={shelterChoices[selectedRequest.id] || selectedRequest.assigned_shelter?.id || ""} onChange={event => setShelterChoices(previous => ({ ...previous, [selectedRequest.id]: event.target.value }))}><option value="">Choose an in-coverage shelter</option>{sheltersForRequest(selectedRequest).map(shelter => <option key={shelter.id} value={shelter.id}>{shelter.name} · {shelter.lac}, {shelter.district} · {shelter.available} free</option>)}</select></label>
              <div className="shelter-detail-actions"><button type="button" className="shelter-accept-action" disabled={busyId === `shelter-${selectedRequest.id}`} onClick={() => onAssign(selectedRequest, shelterChoices[selectedRequest.id] || selectedRequest.assigned_shelter?.id)}>{selectedRequest.assigned_shelter ? "Update shelter assignment" : "Assign shelter"}</button></div>
            </div>}
          </article> : <p className="responder-empty">Select a household request to review it.</p>}
        </section>
      </div>}
    </section>}

    {workspace === "capacity" && <section className="shelter-ops shelter-capacity-view">
      <div className="responder-feed-heading"><div><h2>Shelter capacity</h2><p>Compare occupancy and update places in your assigned districts.</p></div><button type="button" onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button></div>
      <div className="shelter-capacity-stats"><div><span>Active in coverage</span><b>{activeShelterCount}</b></div><div><span>Places available</span><b>{availablePlaces}</b></div><div><span>Requests pending</span><b>{pendingRequestCount}</b></div></div>
      {loading && !shelters.length ? <p className="responder-empty">Loading shelter capacity…</p> : !shelterRows.length ? <p className="responder-empty">No shelters match these filters.</p> : <div className={`shelter-ops-split${mobileDetailOpen ? " is-mobile-detail" : ""}`}>
        <section className="shelter-ops-list-panel" aria-label="Shelter capacity list">
          <div className="shelter-ops-list-heading"><div><h3>Locations</h3><p>Sorted by district and constituency</p></div><span>{shelterRows.length}</span></div>
          <div className="shelter-ops-list capacity-list">
            {shelterRows.map(shelter => {
              const inCoverage = coverageKeys.has(keyOf(shelter.district));
              const percent = capacityPercent(shelter);
              return <button type="button" key={shelter.id} className={`shelter-capacity-row${String(selectedShelter?.id) === String(shelter.id) ? " is-selected" : ""}${!inCoverage ? " is-readonly" : ""}`} aria-pressed={String(selectedShelter?.id) === String(shelter.id)} onClick={() => { setSelectedShelterId(shelter.id); setMobileDetailOpen(true); }}>
                <span className={`shelter-capacity-state${shelter.is_active ? " is-open" : ""}`}>{!inCoverage ? "View only" : shelter.is_active ? "Accepting requests" : "Inactive"}</span>
                <b>{shelter.name}</b><span>{shelter.lac || "LAC not listed"} · {shelter.district}</span>
                <div className="shelter-capacity-track" role="progressbar" aria-label={`${shelter.name} occupancy`} aria-valuenow={Math.round(percent)} aria-valuemin="0" aria-valuemax="100"><i className={percent >= 85 ? "near-capacity" : ""} style={{ width: `${percent}%` }} /></div>
                <small>{shelter.occupied}/{shelter.capacity} occupied · {shelter.available} free</small>
              </button>;
            })}
          </div>
        </section>
        <section className="shelter-ops-detail-panel" aria-label="Selected shelter details">
          <button type="button" className="shelter-ops-back" onClick={() => setMobileDetailOpen(false)}>← Back to locations</button>
          {selectedShelter ? (() => {
            const inCoverage = coverageKeys.has(keyOf(selectedShelter.district));
            const percent = capacityPercent(selectedShelter);
            return <article className="shelter-selected-detail">
              <header className="shelter-detail-heading"><div><span className="shelter-detail-kicker">{selectedShelter.lac || "LAC not listed"} · {selectedShelter.district}</span><h3>{selectedShelter.name}</h3><p>{selectedShelter.building_type || "Shelter"} · {selectedShelter.address || "Address not listed"}</p></div><span className={`shelter-capacity-state${selectedShelter.is_active ? " is-open" : ""}`}>{selectedShelter.is_active ? "Accepting requests" : "Inactive"}</span></header>
              {selectedShelter.latitude != null && selectedShelter.longitude != null && <p className="shelter-detail-copy"><a href={`https://www.google.com/maps?q=${selectedShelter.latitude},${selectedShelter.longitude}`} target="_blank" rel="noreferrer">Open shelter location in Maps ↗</a></p>}
              <div className="shelter-capacity-detail"><div className="shelter-capacity-detail-values"><span><b>{selectedShelter.occupied}</b> occupied</span><span><b>{selectedShelter.available}</b> places free</span><span><b>{selectedShelter.capacity}</b> total capacity</span></div><div className="shelter-capacity-track large" role="progressbar" aria-label={`${selectedShelter.name} occupancy`} aria-valuenow={Math.round(percent)} aria-valuemin="0" aria-valuemax="100"><i className={percent >= 85 ? "near-capacity" : ""} style={{ width: `${percent}%` }} /></div><small>{Math.round(percent)}% occupied</small></div>
              {inCoverage && selectedShelter.can_assign ? <div className="shelter-occupancy-editor"><h4>Update occupancy</h4><p>Enter the number of people to add or remove. Updates cannot exceed capacity or current occupancy.</p><div className="shelter-counter"><label>People to update<input type="number" min="1" max={selectedShelter.capacity} value={occupancyAmounts[selectedShelter.id] ?? "1"} onChange={event => setOccupancyAmounts(previous => ({ ...previous, [selectedShelter.id]: event.target.value }))} /></label><button type="button" disabled={busyId === `capacity-${selectedShelter.id}` || Number(selectedShelter.occupied) <= 0} onClick={() => onAdjustOccupancy(selectedShelter, -1)}>Remove people</button><button type="button" disabled={busyId === `capacity-${selectedShelter.id}` || !selectedShelter.is_active || Number(selectedShelter.occupied) >= Number(selectedShelter.capacity)} onClick={() => onAdjustOccupancy(selectedShelter, 1)}>Add people</button></div></div> : <p className="shelter-readonly-note">This shelter is outside your assigned response coverage. You can view its capacity but cannot update it.</p>}
            </article>;
          })() : <p className="responder-empty">Select a shelter location to view its capacity.</p>}
        </section>
      </div>}
    </section>}
  </div>;
}
