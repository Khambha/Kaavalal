import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./responder.css";
import "./responder-shelters.css";
import "./responder-map.css";
import ChatWidget from "../components/chatbot/ChatWidget";
import { clearToken, getToken } from "../services/auth";
import HelpRequestConversation from "../components/HelpRequestConversation";
import KeralaMap from "../dashboard-ui/KeralaMap";
import "../dashboard-ui/dashboard.css";
import "./responder-console.css";
import ResponderShelterOperations from "./ResponderShelterOperations";
import ResponderResourceOperations from "./ResponderResourceOperations";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${getToken()}`,
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `Request failed (${response.status}).`);
  return data;
}

export default function ResponderFeed() {
  const navigate = useNavigate();
  const [coverage, setCoverage] = useState([]);
  const [items, setItems] = useState([]);
  const [resources, setResources] = useState([]);
  const [resourceRequests, setResourceRequests] = useState([]);
  const [shelters, setShelters] = useState([]);
  const [shelterRequests, setShelterRequests] = useState([]);
  const [shelterChoices, setShelterChoices] = useState({});
  const [occupancyAmounts, setOccupancyAmounts] = useState({});
  const [emergencyShelterChoices, setEmergencyShelterChoices] = useState({});
  const [user, setUser] = useState(null);
  const [notes, setNotes] = useState({});
  const [resourceRequestDraft, setResourceRequestDraft] = useState({ item_choice: "", custom_item_name: "", category: "Additional", unit: "units", district: "", quantity: "1", reason: "", priority: "Standard", help_request_id: "", latitude: "", longitude: "", lines: [] });
  const [returnAmounts, setReturnAmounts] = useState({});
  const [returnConditions, setReturnConditions] = useState({});
  const [returnAssetSelections, setReturnAssetSelections] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [syncIssue, setSyncIssue] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [resourceBusyId, setResourceBusyId] = useState(null);
  const [activeView, setActiveView] = useState("overview");
  const [mapVisibility, setMapVisibility] = useState({ reports: true, shelters: false, boundaries: false });
  const [selectedDistrict, setSelectedDistrict] = useState("");
  const [selectedMapPoint, setSelectedMapPoint] = useState(null);
  const [openConversationId, setOpenConversationId] = useState(null);
  const [incidentQuery, setIncidentQuery] = useState("");
  const [incidentStatus, setIncidentStatus] = useState("");
  const [incidentUrgency, setIncidentUrgency] = useState("");
  const [selectedIncidentId, setSelectedIncidentId] = useState(null);
  const [mobileIncidentOpen, setMobileIncidentOpen] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const [profile, areas, feed, stock, stockRequests, shelterList, shelterQueue] = await Promise.all([
        request("/api/auth/me"),
        request("/api/help-requests/responder/coverage"),
        request("/api/help-requests/responder/feed"),
        request("/api/responder/resources"),
        request("/api/responder/resources/requests"),
        request("/api/shelters/responder/all"),
        request("/api/shelters/responder/requests"),
      ]);
      setUser(profile);
      setCoverage(areas);
      setItems(feed);
      setResources(stock);
      setResourceRequests(stockRequests);
      setShelters(shelterList);
      setShelterRequests(shelterQueue);
      setLastSyncedAt(new Date());
      setSyncIssue("");
    } catch (err) {
      if (/token|credentials|authorized/i.test(err.message)) {
        clearToken();
        navigate("/login", { replace: true });
        return;
      }
      setSyncIssue("Live refresh failed. The information may be out of date.");
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  async function toggleAvailability() {
    if (!user) return;
    setBusyId("availability");
    setError("");
    setNotice("");
    try {
      const result = await request("/api/auth/me/availability", {
        method: "PATCH",
        body: JSON.stringify({ is_available: !user.is_available }),
      });
      setUser(current => ({ ...current, is_available: result.is_available }));
      setNotice(result.is_available ? "You are now marked available to admins." : "You are now marked unavailable to admins.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  useEffect(() => {
    load();
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      Promise.all([request("/api/help-requests/responder/feed"), request("/api/responder/resources"), request("/api/responder/resources/requests"), request("/api/shelters/responder/all"), request("/api/shelters/responder/requests")])
        .then(([feed, stock, stockRequests, shelterList, shelterQueue]) => { setItems(feed); setResources(stock); setResourceRequests(stockRequests); setShelters(shelterList); setShelterRequests(shelterQueue); setLastSyncedAt(new Date()); setSyncIssue(""); })
        .catch(() => setSyncIssue("Live refresh failed. Showing the last available information."));
    }, 15000);
    return () => window.clearInterval(interval);
  }, [load]);

  async function claim(item) {
    setBusyId(item.id);
    try { await request(`/api/help-requests/${item.id}/claim`, { method: "POST" }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusyId(null); }
  }

  async function update(item, status) {
    setBusyId(item.id);
    const params = new URLSearchParams({ status, responder_notes: notes[item.id] ?? item.responder_notes ?? "" });
    try { await request(`/api/help-requests/${item.id}/status?${params}`, { method: "PATCH" }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusyId(null); }
  }

  function addResourceRequestLine() {
    const draft = resourceRequestDraft;
    const custom = draft.item_choice === "custom";
    const item = custom ? null : resources.find(resource => String(resource.id) === draft.item_choice);
    const district = custom ? draft.district : item?.district;
    const quantity = Number(draft.quantity);
    if ((!custom && !item) || (custom && !draft.custom_item_name.trim())) { setError("Choose a catalog item or enter the name of an additional item."); return; }
    if (!district) { setError("Choose the district that needs this resource."); return; }
    if (draft.lines.length && draft.district.toLowerCase() !== district.toLowerCase()) { setError("All items in one transaction must be for the same district."); return; }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) { setError("Enter a valid requested quantity."); return; }
    const line = { resource_id: item?.id || null, custom_item_name: custom ? draft.custom_item_name.trim() : null,
      category: custom ? (draft.category.trim() || "Additional") : item.category,
      unit: custom ? draft.unit.trim() : item.unit, quantity,
      label: item?.name || draft.custom_item_name.trim(), district };
    const existingIndex = draft.lines.findIndex(existing => existing.resource_id ? existing.resource_id === line.resource_id : !line.resource_id && existing.label.trim().toLowerCase() === line.label.trim().toLowerCase());
    if (existingIndex >= 0 && draft.lines[existingIndex].quantity + quantity > 100000) { setError("Combined quantity for one item cannot exceed 100,000."); return; }
    const lines = existingIndex < 0 ? [...draft.lines, line] : draft.lines.map((existing, index) => index === existingIndex ? { ...existing, quantity: existing.quantity + quantity } : existing);
    setResourceRequestDraft(previous => ({ ...previous, district, lines, item_choice: "", custom_item_name: "", category: "Additional", unit: "units", quantity: "1", help_request_id: previous.help_request_id || "" }));
    setError("");
  }

  async function submitResourceRequest() {
    const draft = resourceRequestDraft;
    if (!draft.lines.length) { setError("Add at least one item to the transaction."); return; }
    if (!draft.reason.trim()) { setError("Describe the situation and why the response team needs these resources."); return; }
    if (!draft.help_request_id) { setError("Link this request to an active incident assigned to you."); return; }
    setResourceBusyId("new-resource-request");
    setError("");
    setNotice("");
    try {
      const incident = items.find(candidate => candidate.id === Number(draft.help_request_id));
      const result = await request("/api/responder/resources/request-batches", {
        method: "POST",
        body: JSON.stringify({
          items: draft.lines.map(({ label, district: lineDistrict, ...line }) => line),
          district: draft.district,
          description: draft.reason.trim(),
          latitude: resourceRequestDraft.latitude !== "" ? Number(resourceRequestDraft.latitude) : incident?.latitude ?? null,
          longitude: resourceRequestDraft.longitude !== "" ? Number(resourceRequestDraft.longitude) : incident?.longitude ?? null,
          priority: draft.priority,
          help_request_id: Number(draft.help_request_id),
        }),
      });
      setNotice(`Transaction ${result.transaction_id} submitted for ${draft.district}. District admins can review and approve it in Admin Console → Resources → Incoming resource requests. AI triage runs in the background.`);
      setResourceRequestDraft({ item_choice: "", custom_item_name: "", category: "Additional", unit: "units", district: "", quantity: "1", reason: "", priority: "Standard", help_request_id: "", latitude: "", longitude: "", lines: [] });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setResourceBusyId(null);
    }
  }

  async function returnResource(allocation) {
    const condition = returnConditions[allocation.id] || "Good";
    const assetIds = returnAssetSelections[allocation.id] || [];
    const quantity = Number(returnAmounts[allocation.id] || 1);
    if (allocation.inventory_mode === "Tracked Asset" ? assetIds.length < 1 : (!Number.isInteger(quantity) || quantity < 1 || quantity > allocation.quantity_in_use)) {
      setError(allocation.inventory_mode === "Tracked Asset" ? "Select at least one assigned asset to return." : `Choose a return quantity from 1 to ${allocation.quantity_in_use}.`);
      return;
    }
    if (condition === "Damaged" && !(returnAmounts[`note-${allocation.id}`] || "").trim()) { setError("Describe the damage or maintenance needed."); return; }
    setResourceBusyId(`return-${allocation.id}`);
    setError("");
    setNotice("");
    try {
      const result = await request(`/api/responder/resources/requests/${allocation.id}/return`, {
        method: "POST",
        body: JSON.stringify({ quantity, asset_ids: assetIds, condition, note: returnAmounts[`note-${allocation.id}`] || "" }),
      });
      setNotice(result.message);
      setReturnAmounts(previous => ({ ...previous, [allocation.id]: "1" }));
      setReturnAssetSelections(previous => ({ ...previous, [allocation.id]: [] }));
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setResourceBusyId(null);
    }
  }

  async function shelterDecision(item, status, chosenShelterId) {
    const shelter_id = Number(chosenShelterId || shelterChoices[item.id] || item.preferred_shelter?.id || 0);
    if (status === "Approved" && !shelter_id) { setError("Choose a shelter with enough capacity before accepting this request."); return; }
    setBusyId(`shelter-${item.id}`);
    try { await request(`/api/shelters/requests/${item.id}/decision`, { method: "POST", body: JSON.stringify({ status, ...(status === "Approved" ? { shelter_id } : {}) }) }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusyId(null); }
  }

  async function assignShelter(item, chosenShelterId) {
    const shelter_id = Number(chosenShelterId || shelterChoices[item.id] || item.assigned_shelter?.id || 0);
    if (!shelter_id) { setError("Choose an in-coverage shelter for this household."); return; }
    setBusyId(`shelter-${item.id}`);
    try { await request(`/api/shelters/requests/${item.id}/assign`, { method: "POST", body: JSON.stringify({ shelter_id }) }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusyId(null); }
  }

  async function adjustOccupancy(shelter, direction) {
    const quantity = Number(occupancyAmounts[shelter.id] || 1);
    const change = direction * quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || (direction > 0 && quantity > shelter.available) || (direction < 0 && quantity > shelter.occupied)) { setError("Enter a valid headcount within the shelter's remaining capacity."); return; }
    const busyKey = `capacity-${shelter.id}`;
    setBusyId(busyKey);
    try { await request(`/api/shelters/${shelter.id}/occupancy?change=${change}`, { method: "POST" }); setOccupancyAmounts(v => ({ ...v, [shelter.id]: "1" })); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusyId(null); }
  }

  async function assignEmergencyShelter(item) {
    const shelter_id = Number(emergencyShelterChoices[item.id]);
    if (!shelter_id) { setError("Choose an in-coverage shelter for this emergency."); return; }
    setBusyId(item.id);
    try { await request(`/api/shelters/help-requests/${item.id}/assign`, { method: "POST", body: JSON.stringify({ shelter_id }) }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusyId(null); }
  }

  function signOut() {
    clearToken();
    localStorage.removeItem("role");
    sessionStorage.removeItem("role");
    navigate("/login", { replace: true });
  }

  const coverageDistricts = [...new Map(coverage.map(area => area.district).filter(Boolean).map(district => [district.trim().toLocaleLowerCase(), district.trim()])).values()];
  const districtOptionsSource = [
    ...coverageDistricts,
    ...items.map(item => item.district),
    ...shelters.map(item => item.district),
    ...shelterRequests.map(item => item.district),
    ...resources.map(item => item.district),
    ...resourceRequests.map(item => item.district),
    selectedDistrict,
  ].filter(Boolean).map(district => String(district).trim());
  const operationalDistrictOptions = [...new Map(districtOptionsSource.map(district => [district.toLocaleLowerCase(), district])).values()].sort((a, b) => a.localeCompare(b));
  const normalizeArea = value => String(value || "").trim().toLocaleLowerCase();
  const matchesDistrict = row => !selectedDistrict || normalizeArea(row.district) === normalizeArea(selectedDistrict);
  const scopedItems = items.filter(matchesDistrict);
  const activeRequests = scopedItems.filter(item => !["Resolved", "Rejected"].includes(item.status));
  const mapDistrict = selectedDistrict || "ALL";
  const mapShelters = shelters.filter(matchesDistrict);
  const mapRequests = activeRequests.filter(item => item.latitude != null && item.longitude != null && item.latitude !== "" && item.longitude !== "" && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude)));
  const unpinnedRequestCount = activeRequests.length - mapRequests.length;
  const urgentUnclaimed = scopedItems
    .filter(item => ["Critical", "High"].includes(item.urgency) && !item.assigned_responder_id && !["Resolved", "Rejected"].includes(item.status))
    .sort((a, b) => (a.urgency === b.urgency ? new Date(b.created_at) - new Date(a.created_at) : a.urgency === "Critical" ? -1 : 1));
  const prioritizedItems = [...scopedItems].sort((a, b) => {
    const urgencyRank = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    if (urgencyRank[a.urgency] !== urgencyRank[b.urgency]) return (urgencyRank[a.urgency] ?? 4) - (urgencyRank[b.urgency] ?? 4);
    const assignmentRank = item => !item.assigned_responder_id ? 0 : item.assigned_responder_id === user?.id ? 1 : 2;
    if (assignmentRank(a) !== assignmentRank(b)) return assignmentRank(a) - assignmentRank(b);
    return new Date(b.created_at) - new Date(a.created_at);
  });

  const incidentRows = prioritizedItems.filter(item => {
    const query = incidentQuery.trim().toLowerCase();
    const searchable = `${item.id} ${item.emergency_type} ${item.district} ${item.lac} ${item.situation_description}`.toLowerCase();
    return (!incidentStatus || item.status === incidentStatus)
      && (!incidentUrgency || item.urgency === incidentUrgency)
      && (!query || searchable.includes(query));
  });
  const selectedIncident = incidentRows.find(item => String(item.id) === String(selectedIncidentId)) || incidentRows[0] || null;
  const assignedActive = activeRequests.filter(item => item.assigned_responder_id === user?.id);
  const scopedShelterRequests = shelterRequests.filter(matchesDistrict);
  const pendingShelters = scopedShelterRequests.filter(item => item.status === "Pending").length;
  const lowStockCount = resources.filter(item => {
    const available = item.inventory_mode === "Tracked Asset" ? (item.available_assets || []).length : Number(item.quantity_available || 0);
    return matchesDistrict(item) && available > 0 && available <= Number(item.low_stock_threshold || 0);
  }).length;
  const incidentActionCount = activeRequests.filter(item => !item.assigned_responder_id || item.assigned_responder_id === user?.id).length;
  const resourceReturnCount = resourceRequests.filter(item => matchesDistrict(item) && item.is_returnable && Number(item.quantity_in_use || 0) > 0).length;

  function changeOperationalDistrict(value) {
    setSelectedDistrict(value);
    setSelectedMapPoint(null);
  }

  function toggleMapLayer(layer) {
    setMapVisibility(value => ({ ...value, [layer]: !value[layer] }));
    const selectedKind = layer === "reports" ? "report" : layer === "shelters" ? "shelter" : "constituency";
    if (selectedMapPoint?.kind === selectedKind || (layer === "boundaries" && selectedMapPoint?.kind === "district")) setSelectedMapPoint(null);
  }

  function renderIncidentCard(item) {
    const owned = item.assigned_responder_id === user?.id;
    const closed = ["Resolved", "Rejected"].includes(item.status);
    return <article className="responder-card" id={`responder-request-${item.id}`} key={item.id}>
      <div className="responder-card-top"><div><span className="responder-loc">HELP-{item.id} · {item.lac} · {item.district}</span><h3>{item.emergency_type}</h3></div><span className={`responder-status ${item.urgency.toLowerCase()}`}>{item.urgency} · {item.status}</span></div>
      <p>{item.situation_description}</p>
      <div className="responder-meta"><span>People affected: <b>{item.people_affected}</b></span><span>Location: <b>{item.location_description}</b></span><span>Submitted: <b>{new Date(item.created_at).toLocaleString()}</b></span></div>
      {item.special_assistance&&<p className="responder-assistance"><b>Special assistance:</b> {item.special_assistance}</p>}
      {item.shelter_id&&<p className="responder-assistance"><b>Assigned shelter:</b> {shelters.find(s=>s.id===item.shelter_id)?.name||`Shelter #${item.shelter_id}`}</p>}
      {owned&&!closed&&<div className="responder-card-footer emergency-shelter-assignment"><select aria-label="Assign this emergency to a shelter" value={emergencyShelterChoices[item.id]||item.shelter_id||""} onChange={e=>setEmergencyShelterChoices(v=>({...v,[item.id]:e.target.value}))}><option value="">Assign household to an in-coverage shelter</option>{shelters.filter(s=>s.is_active&&s.can_assign&&s.available+(s.id===item.shelter_id?item.people_affected:0)>=item.people_affected).map(s=><option key={s.id} value={s.id}>{s.name} · {s.lac}, {s.district} · {s.available} spaces</option>)}</select><button disabled={busyId===item.id} onClick={()=>assignEmergencyShelter(item)}>{item.shelter_id?"Change shelter":"Assign shelter"}</button></div>}
      {owned&&!closed&&<div className="responder-actions"><label>Response notes<textarea value={notes[item.id]??item.responder_notes??""} onChange={e=>setNotes(prev=>({...prev,[item.id]:e.target.value}))} placeholder="Share an update with the citizen"/><small className="responder-note-hint">Saved notes appear in the citizen’s request tracker.</small><button className="responder-save-note" disabled={busyId===item.id||(notes[item.id]??item.responder_notes??"")===(item.responder_notes??"")} onClick={()=>update(item,item.status)}>{busyId===item.id?"Saving…":"Save update"}</button></label><label>Update status<select value={item.status} onChange={e=>update(item,e.target.value)} disabled={busyId===item.id}>{["Assigned","In Progress","Resolved","Rejected"].map(status=><option key={status}>{status}</option>)}</select></label></div>}
      {owned&&<><button className="responder-conversation-toggle" type="button" onClick={()=>setOpenConversationId(openConversationId===item.id?null:item.id)}>{openConversationId===item.id?"Close conversation":"Open citizen conversation"}</button>{openConversationId===item.id&&<HelpRequestConversation requestId={item.id} role="responder" closed={closed}/>}</>}
      {!closed&&<div className="responder-card-footer">{item.assigned_responder_id ? <span>{owned?"Assigned to you":"Assigned to another responder"}</span> : <button disabled={busyId===item.id} onClick={()=>claim(item)}>{busyId===item.id?"Claiming…":"Claim report"}</button>}</div>}
    </article>;
  }

  const renderShelterOperations = <ResponderShelterOperations
    shelters={shelters}
    shelterRequests={shelterRequests}
    coverageDistricts={coverageDistricts}
    districtFilter={selectedDistrict}
    onDistrictChange={changeOperationalDistrict}
    loading={loading}
    busyId={busyId}
    shelterChoices={shelterChoices}
    setShelterChoices={setShelterChoices}
    occupancyAmounts={occupancyAmounts}
    setOccupancyAmounts={setOccupancyAmounts}
    onDecision={shelterDecision}
    onAssign={assignShelter}
    onAdjustOccupancy={adjustOccupancy}
    onRefresh={load}
  />;
  const assignedResourceIncidents = items.filter(item => item.assigned_responder_id === user?.id && !["Resolved", "Rejected"].includes(item.status));
  const renderResources = <ResponderResourceOperations
    resources={resources}
    resourceRequests={resourceRequests}
    incidents={assignedResourceIncidents}
    coverageDistricts={coverageDistricts}
    districtFilter={selectedDistrict}
    onDistrictChange={changeOperationalDistrict}
    draft={resourceRequestDraft}
    setDraft={setResourceRequestDraft}
    returnConditions={returnConditions}
    setReturnConditions={setReturnConditions}
    returnAssetSelections={returnAssetSelections}
    setReturnAssetSelections={setReturnAssetSelections}
    returnAmounts={returnAmounts}
    setReturnAmounts={setReturnAmounts}
    resourceBusyId={resourceBusyId}
    loading={loading}
    onRefresh={load}
    onAddLine={addResourceRequestLine}
    onSubmit={submitResourceRequest}
    onReturn={returnResource}
  />;
  const renderMap = <section className="responder-map-panel">
    <div className="responder-feed-heading"><div><h2>Response map</h2><p>Inspect active requests and shelters within your coverage areas.</p></div><button onClick={load}>Refresh</button></div>
    <div className="responder-map-toolbar" role="group" aria-label="Map layers">
      <button type="button" className={mapVisibility.reports ? "active" : ""} aria-pressed={mapVisibility.reports} onClick={() => toggleMapLayer("reports")}>Citizen reports <span className="map-layer-count">{mapRequests.length}</span></button>
      <button type="button" className={mapVisibility.shelters ? "active" : ""} aria-pressed={mapVisibility.shelters} onClick={() => toggleMapLayer("shelters")}>Shelters <span className="map-layer-count">{mapShelters.length}</span></button>
      <button type="button" className={mapVisibility.boundaries ? "active" : ""} aria-pressed={mapVisibility.boundaries} onClick={() => toggleMapLayer("boundaries")}>Constituency pins</button>
      <span>{mapVisibility.reports ? `${mapRequests.length} mapped reports` : "Reports hidden"} · {selectedDistrict || "All districts"}</span>
    </div>
    {mapVisibility.reports && unpinnedRequestCount > 0 && <p className="responder-map-note">{unpinnedRequestCount} active reports don’t have coordinates and can’t be pinned.</p>}
    <div className="responder-map-canvas dashboard-ui"><KeralaMap selectedDistrict={mapDistrict} onSelectDistrict={district => { const selected = typeof district === "string" ? { name: district } : district; changeOperationalDistrict(selected?.name || ""); setSelectedMapPoint({ kind: "district", item: selected || {} }); }} onSelectLac={lac => { if (lac?.district) changeOperationalDistrict(lac.district); setSelectedMapPoint({ kind: "constituency", item: lac || {} }); }} districts={[]} selectedLayer="Overall Risk" showConstituencies={mapVisibility.boundaries} lacs={[]} shelters={mapShelters} showShelters={mapVisibility.shelters} helpRequests={mapRequests} showHelpRequests={mapVisibility.reports} touchFriendlyTargets onSelectShelter={shelter => setSelectedMapPoint({ kind: "shelter", item: shelter })} onSelectHelpRequest={item => setSelectedMapPoint({ kind: "report", item })} onClaimHelpRequest={claim}/></div>
    {selectedMapPoint && <section className="responder-map-selection" aria-live="polite"><div><span className="map-selection-kicker">SELECTED {selectedMapPoint.kind === "report" ? "CITIZEN REPORT" : selectedMapPoint.kind.toUpperCase()}</span><h3>{selectedMapPoint.kind === "report" ? `HELP-${selectedMapPoint.item.id} · ${selectedMapPoint.item.emergency_type}` : selectedMapPoint.kind === "shelter" ? selectedMapPoint.item.name : selectedMapPoint.kind === "constituency" ? selectedMapPoint.item.lac_name || selectedMapPoint.item.name || "Constituency" : selectedMapPoint.item.name || selectedMapPoint.item.district || "District"}</h3><p>{selectedMapPoint.kind === "report" ? `${selectedMapPoint.item.lac} · ${selectedMapPoint.item.district} · ${selectedMapPoint.item.people_affected} people affected` : selectedMapPoint.kind === "shelter" ? `${selectedMapPoint.item.lac} · ${selectedMapPoint.item.district} · ${selectedMapPoint.item.available ?? "Availability not listed"} spaces available` : selectedMapPoint.kind === "constituency" ? `${selectedMapPoint.item.district} · Assembly constituency` : "Map view filtered to this district"}</p></div>{selectedMapPoint.kind === "report" && !selectedMapPoint.item.assigned_responder_id && <button type="button" className="map-selection-primary" onClick={() => claim(selectedMapPoint.item)}>Claim report</button>}{selectedMapPoint.kind === "shelter" && selectedMapPoint.item.latitude != null && <a href={`https://www.google.com/maps?q=${selectedMapPoint.item.latitude},${selectedMapPoint.item.longitude}`} target="_blank" rel="noreferrer">Open location ↗</a>}<button type="button" className="map-selection-close" aria-label="Clear selected map location" onClick={() => setSelectedMapPoint(null)}>×</button></section>}
  </section>;

  const navItems = [
    ["overview", "Overview", "◫", null],
    ["incidents", "Incident reports", "⌖", incidentActionCount],
    ["shelters", "Shelter operations", "⌂", pendingShelters],
    ["resources", "Relief resources", "▤", resourceReturnCount],
    ["map", "Response map", "⌖", null],
  ];

  return <main className="responder-page responder-console">
    <aside className="responder-sidebar">
      <div className="responder-brand"><span className="responder-brand-mark">K</span><div><b>KAAVALAL</b><small>FIELD OPERATIONS</small></div></div>
      <div className="responder-sidebar-label">RESPONSE CONSOLE</div>
      <nav className="responder-console-nav" aria-label="Responder console">
        {navItems.map(([view,label,icon,count])=><button key={view} className={activeView===view?"active":""} aria-current={activeView===view?"page":undefined} onClick={()=>setActiveView(view)}><span className="responder-nav-icon">{icon}</span><span>{label}</span>{count>0&&<small>{count}</small>}</button>)}
      </nav>
      <div className="responder-sidebar-coverage"><span>YOUR COVERAGE</span>{coverageDistricts.length?coverageDistricts.map(district=><b key={district}>{district}</b>):<p>No district assigned</p>}</div>
      <div className="responder-sidebar-user"><span className="responder-user-avatar">{user?.full_name?.slice(0,1)?.toUpperCase()||"R"}</span><div><b>{user?.full_name||"Responder"}</b><small>{user?.role||"Field responder"}</small></div></div>
    </aside>
    <div className="responder-workspace">
      <header className="responder-header">
        <div><span className="responder-kicker">KAAVALAL · FIELD OPERATIONS</span><h1>Responder console</h1><p>Coordinate reports, shelters, and local resources.</p></div>
        <div className="responder-header-actions"><div className={`responder-availability ${user?.is_available?"is-available":""}`}><span className="availability-indicator"/>{user?.is_available?"Available":"Unavailable"}</div><button className="availability-toggle" onClick={toggleAvailability} disabled={!user||busyId==="availability"} aria-pressed={Boolean(user?.is_available)}>{busyId==="availability"?"Updating…":user?.is_available?"Set unavailable":"Set available"}</button><button className="responder-signout" onClick={signOut}>Sign out</button></div>
      </header>
      <section className="responder-content">
        {error&&<div className="responder-error" role="alert">{error}<button onClick={()=>setError("")}>Dismiss</button></div>}
        {notice&&<div className="responder-notice" role="status">{notice}<button onClick={()=>setNotice("")}>Dismiss</button></div>}
        <div className="responder-area-toolbar"><label><span>District filter</span><select value={selectedDistrict} onChange={event => changeOperationalDistrict(event.target.value)}><option value="">All districts</option>{operationalDistrictOptions.map(district => <option key={district} value={district}>{district}</option>)}</select></label><small>Selection stays active across the console and map.</small><span className={`responder-sync-state${syncIssue ? " has-issue" : ""}`} role="status" aria-live="polite"><i/>{syncIssue || (lastSyncedAt ? `Updated ${lastSyncedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Waiting for first update")}</span></div>
        {activeView==="overview"&&<>
          <div className="responder-page-heading"><div><span className="responder-kicker">LIVE OPERATIONS</span><h2>Mission board{user?.full_name?`, ${user.full_name.split(" ")[0]}`:""}</h2><p>Active reports, nearby response needs, and team assignments for your coverage.</p></div><button className="responder-refresh" onClick={load} disabled={loading}>{loading?"Refreshing…":"Refresh console"}</button></div>
          <div className="coverage-strip"><b>Coverage</b>{coverage.length?coverage.map((area,index)=><span key={`${area.district}-${area.lac}-${index}`}>{area.lac} · {area.district}</span>):<span>No coverage assigned. Ask an administrator to set your areas.</span>}</div>
          <div className="responder-stat-grid"><button onClick={()=>setActiveView("incidents")}><span>Open reports</span><b>{activeRequests.length}</b><small>in your covered districts</small></button><button className={urgentUnclaimed.length?"is-alert":""} onClick={()=>setActiveView("incidents")}><span>Urgent unclaimed</span><b>{urgentUnclaimed.length}</b><small>critical or high urgency</small></button><button onClick={()=>setActiveView("incidents")}><span>Assigned to you</span><b>{assignedActive.length}</b><small>active reports</small></button><button onClick={()=>setActiveView("shelters")}><span>Shelter reviews</span><b>{pendingShelters}</b><small>awaiting a decision</small></button><button onClick={()=>setActiveView("resources")}><span>Low-stock items</span><b>{lowStockCount}</b><small>at or below threshold</small></button></div>
          <div className="mission-board-layout">
            <div className="mission-board-map">{renderMap}</div>
            <div className="mission-board-briefings">
              <section className={`responder-urgent-notification ${urgentUnclaimed.length?"has-urgent":"is-clear"}`}><div className="urgent-notification-heading"><span className="urgent-notification-icon">{urgentUnclaimed.length?"!":"✓"}</span><div><strong>{urgentUnclaimed.length?`${urgentUnclaimed.length} urgent report${urgentUnclaimed.length===1?"":"s"} need attention`:"No urgent unclaimed reports"}</strong><p>Critical and high priority reports in your coverage.</p></div><button onClick={()=>setActiveView("incidents")}>Open queue</button></div>{urgentUnclaimed.slice(0,4).map(item=><article className="responder-urgent-row" key={item.id}><span>{item.urgency}</span><div><b>{item.emergency_type}</b><small>HELP-{item.id} · {item.lac}, {item.district}</small></div><button onClick={()=>setActiveView("incidents")}>Review</button></article>)}</section>
              <section className="responder-overview-panel"><div className="responder-panel-heading"><div><h3>My active assignments</h3><p>Reports currently assigned to you</p></div><button onClick={()=>setActiveView("incidents")}>View all</button></div>{assignedActive.slice(0,5).map(item=><button className="responder-assignment-row" key={item.id} onClick={()=>setActiveView("incidents")}><span className={`assignment-dot ${item.urgency.toLowerCase()}`}/><span><b>HELP-{item.id} · {item.emergency_type}</b><small>{item.lac} · {item.district}</small></span><strong>{item.status}</strong></button>)}{!assignedActive.length&&<p className="responder-empty-inline">No active reports assigned to you.</p>}</section>
            </div>
          </div>
        </>}
        {activeView==="incidents"&&<>
          <div className="responder-page-heading"><div><span className="responder-kicker">CITIZEN REPORTS</span><h2>Incident response</h2><p>Urgency first, then assignment. Select a report to review and respond.</p></div><button className="responder-refresh" onClick={load} disabled={loading}>{loading?"Refreshing…":"Refresh reports"}</button></div>
          <div className="responder-list-toolbar incident-triage-toolbar"><label><span>Search reports</span><input value={incidentQuery} onChange={event=>setIncidentQuery(event.target.value)} placeholder="ID, incident, district or LAC"/></label><label><span>Status</span><select value={incidentStatus} onChange={event=>setIncidentStatus(event.target.value)}><option value="">All statuses</option>{["Submitted","Under Review","Assigned","In Progress","Resolved","Rejected"].map(status=><option key={status}>{status}</option>)}</select></label><label><span>Urgency</span><select value={incidentUrgency} onChange={event=>setIncidentUrgency(event.target.value)}><option value="">All urgency</option>{["Critical","High","Medium","Low"].map(value=><option key={value}>{value}</option>)}</select></label><strong>{incidentRows.length} reports</strong></div>
          {loading&&!items.length?<p className="responder-empty">Loading reports…</p>:incidentRows.length?<div className={`incident-triage-layout${mobileIncidentOpen?" is-mobile-detail":""}`}>
            <section className="incident-report-queue" aria-label="Incident report queue">
              <div className="incident-queue-heading"><div><h3>Response queue</h3><p>Sorted by urgency, then assignment</p></div><span>{incidentRows.length}</span></div>
              <div className="incident-queue-list">
                {incidentRows.map(item=>{
                  const assignment = !item.assigned_responder_id ? "Unassigned" : item.assigned_responder_id === user?.id ? "Assigned to you" : "Assigned to another responder";
                  return <button type="button" key={item.id} className={`incident-queue-item severity-${String(item.urgency||"low").toLowerCase()}${String(selectedIncident?.id)===String(item.id)?" is-selected":""}`} aria-pressed={String(selectedIncident?.id)===String(item.id)} onClick={()=>{setSelectedIncidentId(item.id);setMobileIncidentOpen(true);}}>
                    <span className={`incident-queue-urgency ${String(item.urgency||"low").toLowerCase()}`}>{item.urgency||"Unspecified urgency"}</span>
                    <span className={`incident-queue-assignment${!item.assigned_responder_id?" is-unassigned":""}`}>{assignment}</span>
                    <b className="incident-queue-title">HELP-{item.id} · {item.emergency_type}</b>
                    <span className="incident-queue-place">{item.lac} · {item.district}</span>
                    <small>{item.people_affected} people · {new Date(item.created_at).toLocaleString()}</small>
                  </button>;
                })}
              </div>
            </section>
            <section className="incident-report-detail" aria-label="Selected incident report">
              <button type="button" className="incident-detail-back" onClick={()=>setMobileIncidentOpen(false)}>← Back to reports</button>
              {selectedIncident ? renderIncidentCard(selectedIncident) : <p className="responder-empty">Choose a report to see its details.</p>}
            </section>
          </div>:<p className="responder-empty">No reports match these filters.</p>}
        </>}
        {activeView==="shelters"&&<><div className="responder-page-heading"><div><span className="responder-kicker">LOCAL ACCOMMODATION</span><h2>Shelter operations</h2><p>Review household requests and coordinate available capacity.</p></div><button className="responder-refresh" onClick={load}>Refresh shelters</button></div>{renderShelterOperations}</>}
        {activeView==="resources"&&renderResources}
        {activeView==="map"&&<><div className="responder-page-heading"><div><span className="responder-kicker">GEOGRAPHIC OPERATIONS</span><h2>Response map</h2><p>Review requests, shelters, and constituency boundaries.</p></div></div>{renderMap}</>}
      </section>
      <footer className="responder-console-footer"><span>KAAVALAL FIELD OPERATIONS</span><span>Updates automatically while this console is open</span></footer>
    </div>
    <ChatWidget district={coverage[0]?.district||null} page="responder" />
  </main>;
}
