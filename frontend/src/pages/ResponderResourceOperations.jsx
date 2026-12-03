import { useState } from "react";
import "./responder-resource-operations.css";

const availableCount = resource => resource.inventory_mode === "Tracked Asset"
  ? (resource.available_assets || []).length
  : Number(resource.quantity_available || 0);

export default function ResponderResourceOperations({
  resources = [], resourceRequests = [], incidents = [], coverageDistricts = [], draft, setDraft,
  districtFilter = "", onDistrictChange,
  returnConditions = {}, setReturnConditions, returnAssetSelections = {}, setReturnAssetSelections,
  returnAmounts = {}, setReturnAmounts, resourceBusyId, loading, onRefresh,
  onAddLine, onSubmit, onReturn,
}) {
  const [view, setView] = useState("overview");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [inventoryQuery, setInventoryQuery] = useState("");

  const selectedResource = resources.find(resource => String(resource.id) === draft.item_choice);
  const requestDistrict = draft.district || (draft.item_choice === "custom" ? "" : selectedResource?.district || "");
  const linkedIncidents = incidents.filter(item => item.district?.trim().toLowerCase() === requestDistrict.trim().toLowerCase());
  const districtOptions = [...new Set([...resources.map(resource => resource.district), districtFilter].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const categoryOptions = [...new Set(resources.map(resource => resource.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const filteredResources = resources.filter(resource => {
    const query = inventoryQuery.trim().toLowerCase();
    const searchable = `${resource.name} ${resource.category} ${resource.district}`.toLowerCase();
    return (!districtFilter || resource.district === districtFilter)
      && (!categoryFilter || resource.category === categoryFilter)
      && (!query || searchable.includes(query));
  });
  const lowStock = resources.filter(resource => (!districtFilter || resource.district === districtFilter) && availableCount(resource) <= Number(resource.low_stock_threshold || 0));
  const scopedRequests = resourceRequests.filter(item => !districtFilter || item.district === districtFilter);
  const pending = scopedRequests.filter(item => item.status === "Pending");
  const activeReturns = scopedRequests.filter(item => item.is_returnable && Number(item.quantity_in_use || 0) > 0);
  const recentRequests = [...scopedRequests].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0, 5);

  const changeResource = value => {
    const selected = resources.find(resource => String(resource.id) === value);
    setDraft(previous => ({
      ...previous,
      item_choice: value,
      district: value === "custom" ? (districtFilter || previous.district || coverageDistricts[0] || "") : selected?.district || previous.district,
      help_request_id: "", latitude: "", longitude: "",
    }));
  };

  const requestForm = <section className="resource-request-workflow">
    <header className="resource-section-heading"><div><span className="resource-eyebrow">NEW REQUEST</span><h3>Build a resource request</h3><p>Add items, link them to an active incident, and send the request for district review.</p></div><span className="resource-step-label">{draft.lines.length} {draft.lines.length === 1 ? "item" : "items"} added</span></header>
    <div className="resource-request-grid">
      <section className="resource-builder-panel">
        <div className="resource-panel-heading"><span className="resource-step-number">1</span><div><h4>Items and quantities</h4><p>All items in one request must belong to the same district.</p></div></div>
        <div className="resource-builder-fields">
          <label className="resource-field">Resource<select value={draft.item_choice} onChange={event => changeResource(event.target.value)}><option value="">Choose a resource</option>{resources.filter(resource => (!districtFilter || resource.district === districtFilter) && (!draft.lines.length || resource.district?.toLowerCase() === draft.district?.toLowerCase())).map(resource => <option key={resource.id} value={resource.id}>{resource.name} · {resource.district} · {availableCount(resource)} available</option>)}<option value="custom">Other · request a new item</option></select></label>
          {draft.item_choice === "custom" && <>
            <label className="resource-field">Item name<input maxLength="120" value={draft.custom_item_name} onChange={event => setDraft(value => ({ ...value, custom_item_name: event.target.value }))} placeholder="Describe the resource" /></label>
            <label className="resource-field">District<select value={draft.district} onChange={event => setDraft(value => ({ ...value, district: event.target.value, help_request_id: "", latitude: "", longitude: "" }))}><option value="">Choose district</option>{coverageDistricts.filter(district => !districtFilter || district === districtFilter).map(district => <option key={district} value={district}>{district}</option>)}</select></label>
            <div className="resource-two-fields"><label className="resource-field">Category<input maxLength="60" value={draft.category} onChange={event => setDraft(value => ({ ...value, category: event.target.value }))} /></label><label className="resource-field">Unit<input maxLength="40" value={draft.unit} onChange={event => setDraft(value => ({ ...value, unit: event.target.value }))} placeholder="kits, litres, units" /></label></div>
          </>}
          <label className="resource-field">Quantity requested<div className="resource-quantity"><button type="button" aria-label="Decrease quantity" disabled={Number(draft.quantity) <= 1} onClick={() => setDraft(value => ({ ...value, quantity: String(Math.max(1, Number(value.quantity || 1) - 1)) }))}>−</button><input type="number" min="1" max="100000" value={draft.quantity} onChange={event => setDraft(value => ({ ...value, quantity: event.target.value }))} /><button type="button" aria-label="Increase quantity" disabled={Number(draft.quantity) >= 100000} onClick={() => setDraft(value => ({ ...value, quantity: String(Number(value.quantity || 0) + 1) }))}>+</button></div></label>
          {selectedResource && <p className="resource-availability-note">{availableCount(selectedResource)} available in {selectedResource.district}. You may request more; an administrator will review the quantity.</p>}
          <button type="button" className="resource-outline-action" disabled={!draft.item_choice} onClick={onAddLine}>Add item to request</button>
        </div>
        {!!draft.lines.length && <div className="resource-request-lines resource-lines-clean"><div className="resource-lines-heading"><b>Request items · {draft.district}</b><span>{draft.lines.length} line{draft.lines.length === 1 ? "" : "s"}</span></div>{draft.lines.map((line, index) => <div key={`${line.resource_id || line.label}-${index}`}><span><b>{line.label}</b><small>{line.category} · {line.district}</small></span><b>{line.quantity} {line.unit}</b><button type="button" aria-label={`Remove ${line.label}`} onClick={() => setDraft(value => { const lines = value.lines.filter((_, lineIndex) => lineIndex !== index); return { ...value, lines, district: lines.length ? lines[0].district : "", help_request_id: lines.length ? value.help_request_id : "" }; })}>Remove</button></div>)}</div>}
      </section>
      <section className="resource-context-panel">
        <div className="resource-panel-heading"><span className="resource-step-number">2</span><div><h4>Incident and reason</h4><p>Required to route the request to the correct response.</p></div></div>
        <div className="resource-context-fields">
          <label className="resource-field">Priority<select value={draft.priority} onChange={event => setDraft(value => ({ ...value, priority: event.target.value }))}><option>Standard</option><option>Urgent</option><option>Critical</option></select></label>
          <label className="resource-field">Active incident<select required value={draft.help_request_id} onChange={event => { const linked = linkedIncidents.find(item => String(item.id) === event.target.value); setDraft(value => ({ ...value, help_request_id: event.target.value, latitude: linked?.latitude == null ? "" : String(linked.latitude), longitude: linked?.longitude == null ? "" : String(linked.longitude) })); }}><option value="">Choose an incident assigned to you</option>{linkedIncidents.map(item => <option key={item.id} value={item.id}>HELP-{item.id} · {item.emergency_type} · {item.lac}</option>)}</select></label>
          {!linkedIncidents.length && requestDistrict && <p className="resource-context-hint">No active incident assigned to you in {requestDistrict}. Claim or receive an incident in this district first.</p>}
          <label className="resource-field">Situation and resource need<textarea required minLength="3" maxLength="2000" value={draft.reason} onChange={event => setDraft(value => ({ ...value, reason: event.target.value }))} placeholder="Briefly explain what is happening and why these items are needed." /></label>
          <details className="resource-advanced-fields"><summary>Optional location override</summary><p>Coordinates are copied from the linked incident when available.</p><div className="resource-two-fields"><label className="resource-field">Latitude<input type="number" step="any" min="-90" max="90" value={draft.latitude} onChange={event => setDraft(value => ({ ...value, latitude: event.target.value }))} placeholder="Optional" /></label><label className="resource-field">Longitude<input type="number" step="any" min="-180" max="180" value={draft.longitude} onChange={event => setDraft(value => ({ ...value, longitude: event.target.value }))} placeholder="Optional" /></label></div></details>
        </div>
      </section>
    </div>
    <footer className="resource-submit-row"><p>District admin approval is required. Inventory remains available until a decision is made.</p><button type="button" className="resource-primary-action" disabled={resourceBusyId === "new-resource-request" || !draft.lines.length || !draft.help_request_id || !draft.reason.trim()} onClick={onSubmit}>{resourceBusyId === "new-resource-request" ? "Submitting…" : "Submit resource request"}</button></footer>
  </section>;

  const inventoryView = <section className="resource-inventory-view">
    <div className="resource-section-heading"><div><span className="resource-eyebrow">DISTRICT STOCK</span><h3>Available resources</h3><p>Browse current stock in your assigned districts.</p></div><span className="resource-step-label">{filteredResources.length} of {resources.length} items</span></div>
    <div className="resource-inventory-filters"><label>Search resources<input type="search" value={inventoryQuery} onChange={event => setInventoryQuery(event.target.value)} placeholder="Name, category, or district" /></label><label>District<select value={districtFilter} onChange={event => onDistrictChange?.(event.target.value)}><option value="">All assigned districts</option>{districtOptions.map(district => <option key={district}>{district}</option>)}</select></label><label>Category<select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="">All categories</option>{categoryOptions.map(category => <option key={category}>{category}</option>)}</select></label></div>
    {loading && !resources.length ? <p className="responder-empty">Loading district inventory…</p> : !filteredResources.length ? <p className="responder-empty">No resources match these filters.</p> : <div className="resource-inventory-list">{filteredResources.map(resource => {
      const available = availableCount(resource);
      const low = available <= Number(resource.low_stock_threshold || 0);
      return <article className="resource-inventory-row" key={resource.id}><div className="resource-inventory-main"><span className="resource-inventory-kicker">{resource.district} · {resource.category}</span><h4>{resource.name}</h4><p>{resource.inventory_mode === "Tracked Asset" ? "Tracked equipment" : "Consumable supply"}{resource.is_returnable ? " · return after use" : " · single use"}</p></div><div className="resource-inventory-quantity"><span className={`resource-stock-badge${low ? " is-low" : ""}`}>{available} {resource.unit || "available"}</span><small>{low ? "Low stock" : "Available"}</small></div><button type="button" className="resource-outline-action" onClick={() => { setDraft(value => ({ ...value, item_choice: String(resource.id), district: resource.district, help_request_id: "", latitude: "", longitude: "" })); setView("request"); }}>Request</button></article>;
    })}</div>}
  </section>;

  const allocationsView = <section className="resource-allocations-view">
    <div className="resource-section-heading"><div><span className="resource-eyebrow">REQUEST HISTORY</span><h3>My resource requests</h3><p>Follow review status, issued items, and returns.</p></div><span className="resource-step-label">{resourceRequests.length} records</span></div>
    {!resourceRequests.length ? <p className="responder-empty">You have not requested any resources yet.</p> : <div className="resource-allocation-list">{resourceRequests.map(allocation => <article className="resource-allocation" key={`resource-request-${allocation.id}`}>
      <div className="resource-allocation-heading"><div><span className="resource-inventory-kicker">{allocation.district} · {allocation.priority} priority{allocation.transaction_id ? ` · ${allocation.transaction_id}` : ""}</span><h4>{allocation.resource_name}</h4></div><span className={`resource-status-badge status-${String(allocation.status || "pending").toLowerCase().replace(/\s+/g, "-")}`}>{allocation.status}</span></div>
      {allocation.transaction_id && <p><b>AI review:</b> {allocation.triage_state || "Pending"}{allocation.ai_priority ? ` · ${allocation.ai_priority}` : ""}</p>}
      <p>{allocation.quantity_requested} {allocation.unit} requested{allocation.quantity_granted != null ? ` · ${allocation.quantity_granted} granted` : ""}{allocation.reason ? ` · ${allocation.reason}` : ""}</p>
      {allocation.ai_summary && <p className="resource-ai-summary">{allocation.ai_summary}</p>}
      {allocation.help_request_id && <p>Linked incident: <b>HELP-{allocation.help_request_id}</b></p>}
      {allocation.status === "Pending" && <p className="resource-context-hint">Awaiting admin review. Requested quantities remain available until approved.</p>}
      {allocation.status === "Rejected" && <p className="resource-rejection-note"><b>Reason:</b> {allocation.rejection_reason || "No reason supplied."}</p>}
      {["Granted", "Partially Granted", "Partially Returned", "Consumed"].includes(allocation.status) && <>
        <p>{allocation.is_returnable ? `${allocation.quantity_in_use} ${allocation.unit} assigned · ${allocation.quantity_returned} returned · ${allocation.quantity_quarantined || 0} quarantined` : `${allocation.quantity_granted} ${allocation.unit} issued`}{allocation.quantity_granted < allocation.quantity_requested && " · Remaining quantity was not approved"}</p>
        {allocation.assets?.length > 0 && <p><b>Assigned assets:</b> {allocation.assets.filter(asset => asset.status === "Assigned").map(asset => asset.identifier).join(", ") || "None currently assigned"}</p>}
        {allocation.is_returnable && allocation.quantity_in_use > 0 && <div className="resource-return-panel"><h5>Record a return</h5><div className="resource-return-fields">
          <label className="resource-field">Condition<select value={returnConditions[allocation.id] || "Good"} onChange={event => setReturnConditions(value => ({ ...value, [allocation.id]: event.target.value }))}><option value="Good">Good · return to stock</option><option value="Damaged">Damaged · send to maintenance</option></select></label>
          {allocation.inventory_mode === "Tracked Asset" ? <div className="resource-return-assets"><b>Assets to return</b>{allocation.assets?.filter(asset => asset.status === "Assigned").map(asset => <label key={asset.id}><input type="checkbox" checked={(returnAssetSelections[allocation.id] || []).includes(asset.id)} onChange={event => setReturnAssetSelections(value => { const selected = value[allocation.id] || []; return { ...value, [allocation.id]: event.target.checked ? [...selected, asset.id] : selected.filter(id => id !== asset.id) }; })} />{asset.identifier}</label>)}</div> : <label className="resource-field">Quantity returned<input type="number" min="1" max={allocation.quantity_in_use} value={returnAmounts[allocation.id] ?? "1"} onChange={event => setReturnAmounts(value => ({ ...value, [allocation.id]: event.target.value }))} /></label>}
          {(returnConditions[allocation.id] || "Good") === "Damaged" && <label className="resource-field">Maintenance note<input value={returnAmounts[`note-${allocation.id}`] || ""} onChange={event => setReturnAmounts(value => ({ ...value, [`note-${allocation.id}`]: event.target.value }))} placeholder="Describe the damage" /></label>}
          <button type="button" className="resource-outline-action" disabled={resourceBusyId === `return-${allocation.id}`} onClick={() => onReturn(allocation)}>{resourceBusyId === `return-${allocation.id}` ? "Recording…" : "Record return"}</button>
        </div></div>}
      </>}
      {allocation.quantity_quarantined > 0 && <p>{allocation.quantity_quarantined} {allocation.unit} quarantined for maintenance and unavailable to other teams.</p>}
      {allocation.status === "Returned" && <p>All reusable items have been returned or quarantined.</p>}
    </article>)}</div>}
  </section>;

  const overview = <section className="resource-overview">
    <div className="resource-overview-stats"><div><span>Resources listed</span><b>{resources.length}</b><small>across assigned districts</small></div><div><span>Awaiting review</span><b>{pending.length}</b><small>resource line items</small></div><div><span>Active returns</span><b>{activeReturns.length}</b><small>reusable allocations</small></div></div>
    <div className="resource-overview-grid">
      <section className="resource-overview-panel"><div className="resource-panel-title"><div><h3>Recent requests</h3><p>Current decisions and next steps</p></div><button type="button" className="resource-text-action" onClick={() => setView("my-requests")}>View all</button></div>
        {!recentRequests.length ? <p className="resource-empty-inline">No resource requests yet.</p> : recentRequests.map(item => <div className="resource-overview-row" key={item.id}><div><b>{item.resource_name} · {item.quantity_requested} {item.unit}</b><small>{item.transaction_id || `Request #${item.id}`} · {item.district}</small></div><span className={`resource-status-badge status-${String(item.status || "pending").toLowerCase().replace(/\s+/g, "-")}`}>{item.status}</span></div>)}
      </section>
      <section className="resource-overview-panel"><div className="resource-panel-title"><div><h3>Stock needing attention</h3><p>Low or unavailable items</p></div><button type="button" className="resource-text-action" onClick={() => { setCategoryFilter(""); setInventoryQuery(""); setView("inventory"); }}>Open inventory</button></div>
        {!lowStock.length ? <p className="resource-empty-inline">No low-stock items in your assigned districts.</p> : lowStock.slice(0, 5).map(resource => <div className="resource-overview-row" key={resource.id}><div><b>{resource.name}</b><small>{resource.category} · {resource.district}</small></div><span className="resource-stock-badge is-low">{availableCount(resource)} available</span></div>)}
      </section>
    </div>
  </section>;

  const tabs = [["overview", "Overview"], ["inventory", "Inventory"], ["request", "Request supplies"], ["my-requests", "My requests"]];
  return <section className="responder-resources responder-resource-module resource-operations">
    <header className="resource-module-heading"><div><span className="resource-eyebrow">DISTRICT INVENTORY</span><h2>Relief resources</h2><p>Check district stock, request supplies, and track issued items.</p></div><button type="button" className="resource-refresh" onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button></header>
    <nav className="resource-tabs" aria-label="Relief resources" role="tablist">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={view === key} className={view === key ? "is-active" : ""} onClick={() => setView(key)}>{label}{key === "my-requests" && pending.length > 0 && <span>{pending.length}</span>}</button>)}</nav>
      {view === "overview" && overview}
    {view === "inventory" && inventoryView}
    {view === "request" && requestForm}
    {view === "my-requests" && allocationsView}
  </section>;
}
