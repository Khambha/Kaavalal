import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { MapContainer, Marker, TileLayer, Tooltip, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./seekhelp.css";
import { getToken as getAuthToken } from "./services/auth";
import { t, localeName } from "./services/i18n";
import { queueOfflineRequest } from "./services/offlineQueue";
import HelpRequestConversation from "./components/HelpRequestConversation";
import lacData from "./dashboard-ui/lac_locations.json";

const API_URL = `${import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"}/api/help-requests`;

const EMERGENCY_TYPES = [
  "Flood",
  "Landslide",
  "Medical Emergency",
  "Trapped Person",
  "Fire",
  "Missing Person",
  "Evacuation",
  "Food and Water",
  "Shelter",
  "Other",
];

const URGENCY_LEVELS = ["Critical", "High", "Medium", "Low"];
const incidentPinIcon = L.divIcon({ className: "incident-report-pin", html: '<span aria-hidden="true"></span>', iconSize: [24, 32], iconAnchor: [12, 30] });

function SosPinMap({ latitude, longitude, onPick }) {
  const map = useMapEvents({ click: event => onPick(event.latlng.lat, event.latlng.lng) });
  const hasPin = latitude !== "" && longitude !== "" && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude));

  useEffect(() => {
    if (hasPin) map.setView([Number(latitude), Number(longitude)], Math.max(map.getZoom(), 12), { animate: true });
  }, [hasPin, latitude, longitude, map]);

  return hasPin ? <Marker position={[Number(latitude), Number(longitude)]} icon={incidentPinIcon} draggable eventHandlers={{ dragend: event => { const point = event.target.getLatLng(); onPick(point.lat, point.lng); } }}><Tooltip permanent direction="top" offset={[0, -26]}>Drag pin to adjust</Tooltip></Marker> : null;
}

const INITIAL_FORM = {
  district: "",
  lac: "",
  location_description: "",
  latitude: "",
  longitude: "",
  emergency_type: "",
  people_affected: "1",
  special_assistance: [],
  urgency: "High",
  situation_description: "",
};

function getToken() {
  return getAuthToken();
}

function authConfig() {
  const token = getToken();

  return {
    headers: token
      ? { Authorization: `Bearer ${token}` }
      : {},
  };
}

function initialForm(mode, lac) {
  const form = { ...INITIAL_FORM, district: lac?.district || "", lac: lac?.name || "" };
  return mode === "sos" ? { ...form, emergency_type: "Other", urgency: "Critical", situation_description: "SOS request. Citizen reports an emergency." } : form;
}

function nearestLac(latitude, longitude) {
  const rows = lacData.constituencies || [];
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 8 || lat > 13 || lng < 74 || lng > 78) return null;
  return rows.reduce((nearest, row) => {
    const rowLat = Number(row.latitude);
    const rowLng = Number(row.longitude);
    if (!Number.isFinite(rowLat) || !Number.isFinite(rowLng)) return nearest;
    const distance = (rowLat - lat) ** 2 + (rowLng - lng) ** 2;
    return !nearest || distance < nearest.distance ? { ...row, name: row.lac_name || row.name || "Nearby constituency", distance } : nearest;
  }, null);
}

export default function SeekHelp({ mode = "help", language = "en", defaultLac = null }) {
  const [form, setForm] = useState(() => initialForm(mode, defaultLac));
  const [districts, setDistricts] = useState([]);
  const [lacs, setLacs] = useState([]);
  const [requests, setRequests] = useState([]);
  const [image, setImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [fetchingLacs, setFetchingLacs] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [histories, setHistories] = useState({});
  const [openConversations, setOpenConversations] = useState({});
  const [requestUpdates, setRequestUpdates] = useState([]);
  const [placeResults, setPlaceResults] = useState([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [locationMethod, setLocationMethod] = useState("");
  const [sosStep, setSosStep] = useState(1);
  const requestSnapshots = useRef(null);
  const requestLoadInProgress = useRef(false);
  const locationPickedByUser = useRef(false);
  const [showLocationMap, setShowLocationMap] = useState(false);

  async function toggleHistory(requestId) {
    if (histories[requestId]) { setHistories(v => ({ ...v, [requestId]: null })); return; }
    try {
      const response = await axios.get(`${API_URL}/my/${requestId}/history`, authConfig());
      setHistories(v => ({ ...v, [requestId]: response.data || [] }));
    } catch { setError("Unable to load request history. Please try again."); }
  }

  useEffect(() => {
    setForm(initialForm(mode, defaultLac));
    setError("");
    setSuccess("");
    locationPickedByUser.current = false;
    setShowLocationMap(false);
    setSosStep(1);
    setPlaceResults([]);
    setLocationMethod("");
  }, [mode, defaultLac?.id]);

  useEffect(() => {
    loadDistricts();
    if (defaultLac?.district) loadLacs(defaultLac.district);
    loadRequests({ notifyUpdates: false });
    const refreshUpdates = () => {
      if (document.visibilityState === "visible" && getToken()) loadRequests({ notifyUpdates: true });
    };
    const interval = window.setInterval(refreshUpdates, 20000);
    window.addEventListener("focus", refreshUpdates);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshUpdates);
    };
  }, []);

  async function loadDistricts() {
    try {
      const response = await axios.get(`${API_URL}/districts`);

      setDistricts(response.data.districts || []);
    } catch (err) {
      console.error("Failed to load help-request districts:", err);
      setError("Unable to load districts. Check that the backend is running.");
    }
  }

  async function loadLacs(district) {
    setLacs([]);

    if (!district) {
      return;
    }

    setFetchingLacs(true);

    try {
      const response = await axios.get(
        `${API_URL}/lacs/${encodeURIComponent(district)}`
      );

      setLacs(response.data.lacs || []);
    } catch (err) {
      console.error("Failed to load LACs:", err);
      setError("Unable to load LACs for this district. Please try again.");
    } finally {
      setFetchingLacs(false);
    }
  }

  async function loadRequests({ notifyUpdates = true } = {}) {
    if (requestLoadInProgress.current) return;
    requestLoadInProgress.current = true;
    try {
      const response = await axios.get(
        `${API_URL}/my`,
        authConfig()
      );

      const nextRequests = response.data || [];
      const previousById = requestSnapshots.current;
      if (previousById && notifyUpdates) {
        const changes = nextRequests.flatMap(request => {
          const previous = previousById.get(request.id);
          if (!previous) return [];
          const statusChanged = previous.status !== request.status;
          const noteChanged = (previous.responder_notes || "") !== (request.responder_notes || "");
          if (!statusChanged && !noteChanged) return [];
          return [{
            id: `${request.id}-${request.updated_at || Date.now()}`,
            requestId: request.id,
            statusChanged,
            noteChanged,
            status: request.status,
            note: request.responder_notes || "",
          }];
        });
        if (changes.length) {
          setRequestUpdates(current => [...changes, ...current].slice(0, 6));
          setHistories(current => {
            const next = { ...current };
            changes.forEach(change => { if (next[change.requestId]) next[change.requestId] = null; });
            return next;
          });
        }
      }
      requestSnapshots.current = new Map(nextRequests.map(request => [request.id, {
        status: request.status,
        responder_notes: request.responder_notes,
      }]));
      setRequests(nextRequests);
    } catch {
      // The request history is optional on this page. Do not show a global
      // error when an anonymous visitor opens the SOS form.
    } finally {
      requestLoadInProgress.current = false;
    }
  }

  async function saveIncidentOffline() {
    setError(""); setSuccess("");
    if (!getToken()) { setError("Please sign in before submitting a help request."); return; }
    if (!form.district || !form.lac || (mode !== "sos" && !form.location_description.trim()) || !form.emergency_type || !form.urgency || !form.situation_description.trim() || form.situation_description.trim().length < 10) {
      setError(language === "ml" ? "ഓഫ്‌ലൈൻ ആയി സൂക്ഷിക്കുന്നതിന് മുമ്പ് ആവശ്യമായ വിവരങ്ങൾ പൂരിപ്പിക്കുക." : "Complete the required fields before saving this request offline."); return;
    }
    const requestId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let offlineLatitude = form.latitude;
    let offlineLongitude = form.longitude;
    if (mode === "sos" && !offlineLatitude) {
      try {
        const deviceLocation = await getDeviceCoordinates();
        offlineLatitude = deviceLocation.latitude;
        offlineLongitude = deviceLocation.longitude;
        setForm(previous => ({ ...previous, ...deviceLocation }));
      } catch {
        setShowLocationMap(true);
        setError("SOS needs a location. Pin it on the map or allow device location before saving.");
        return;
      }
    }
    const effectiveLocationDescription = form.location_description.trim() || (mode === "sos" && offlineLatitude ? `SOS location ${offlineLatitude}, ${offlineLongitude}` : "");
    if (!effectiveLocationDescription) { setError("Add a nearby landmark or pin the SOS location on the map."); return; }
    const payload = { request_type: mode === "sos" ? "sos" : "incident", district: form.district, lac: form.lac, location_description: effectiveLocationDescription,
      emergency_type: form.emergency_type, people_affected: form.people_affected,
      special_assistance: form.special_assistance.join(", "), urgency: form.urgency,
      situation_description: form.situation_description, client_request_id: requestId };
    if (offlineLatitude && offlineLongitude) { payload.latitude = offlineLatitude; payload.longitude = offlineLongitude; }
    if (image) payload.image = image;
    setLoading(true);
    try {
      await queueOfflineRequest({ id: requestId, type: "incident", payload, queued_at: new Date().toISOString() });
      setSuccess(language === "ml" ? "അഭ്യർത്ഥന ഈ ഉപകരണത്തിൽ സൂക്ഷിച്ചു. കണക്ഷൻ ലഭിക്കുമ്പോൾ അയയ്ക്കും." : "Request saved on this device. It will sync when the connection returns.");
      setForm(initialForm(mode, defaultLac)); setLacs(defaultLac?.district ? lacs : []); setImage(null);
      setPlaceResults([]); setLocationMethod(""); setShowLocationMap(false); setSosStep(1);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }

  function handleChange(event) {
    const { name, value } = event.target;
    if (["latitude", "longitude"].includes(name)) locationPickedByUser.current = true;

    if (name === "district") {
      setForm((previous) => ({
        ...previous,
        district: value,
        lac: "",
        location_description: previous.latitude && previous.longitude ? "" : previous.location_description,
        latitude: "",
        longitude: "",
      }));
      setPlaceResults([]);
      setLocationMethod("");

      setError("");
      setSuccess("");
      loadLacs(value);

      return;
    }

    setForm((previous) => ({ ...previous, [name]: value,
      ...(name === "location_description" ? { latitude: "", longitude: "" } : {}),
    }));
    if (name === "location_description") { setPlaceResults([]); setLocationMethod(""); }
  }

  function handleAssistanceChange(event) {
    const { value, checked } = event.target;

    setForm((previous) => {
      const current = previous.special_assistance;

      return {
        ...previous,
        special_assistance: checked
          ? [...current, value]
          : current.filter((item) => item !== value),
      };
    });
  }

  function detectLocation() {
    setError("");
    setSuccess("");

    if (!navigator.geolocation) {
      setError("Location detection is not supported by this browser.");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (locationPickedByUser.current) return;
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;
        const area = mode === "sos" ? nearestLac(latitude, longitude) : null;
        if (area) loadLacs(area.district);
        setForm((previous) => ({ ...previous, latitude: latitude.toFixed(6), longitude: longitude.toFixed(6),
          ...(area ? { district: area.district, lac: area.name } : {}),
          location_description: !previous.location_description.trim() ? `Current device location near ${area?.name || previous.lac || previous.district || "your area"}` : previous.location_description,
        }));
        setLocationMethod("GPS location");
        setPlaceResults([]);
        if (mode !== "sos") setSuccess("Location detected successfully.");
      },
      () => {
        if (locationPickedByUser.current) return;
        setError(mode === "sos"
          ? "Unable to detect your device location. Pin the SOS location on the map or allow location access."
          : "Unable to detect location. Please allow location access or enter it manually.");
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0,
      }
    );
  }

  function getDeviceCoordinates() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Device location is not supported by this browser."));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        position => resolve({ latitude: position.coords.latitude.toFixed(6), longitude: position.coords.longitude.toFixed(6) }),
        reject,
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }

  function setPinnedLocation(latitude, longitude) {
    locationPickedByUser.current = true;
    const area = mode === "sos" ? nearestLac(latitude, longitude) : null;
    if (area) loadLacs(area.district);
    setForm(previous => ({ ...previous, latitude: latitude.toFixed(6), longitude: longitude.toFixed(6), ...(area ? { district: area.district, lac: area.name } : {}), location_description: !previous.location_description.trim() ? `${mode === "sos" ? "Pinned SOS location" : "Map pin"} near ${area?.name || previous.lac || previous.district || "your area"}` : previous.location_description }));
    setLocationMethod("Map pin selected");
    setError("");
    if (mode !== "sos") setSuccess("Incident location pinned on the map.");
  }

  async function searchIncidentPlaces() {
    const query = form.location_description.trim();
    if (query.length < 3) { setError("Enter at least 3 characters to search for a place."); return; }
    if (mode !== "sos" && !form.district) { setError("Select the incident district before searching for a place."); return; }
    setSearchingPlaces(true); setPlaceResults([]); setError(""); setSuccess("");
    try {
      const response = await axios.get(`${API_URL}/geocode`, { ...authConfig(), params: { q: query, ...(form.district ? { district: form.district } : {}) } });
      setPlaceResults(response.data?.results || []);
      if (!(response.data?.results || []).length) setError("No matching places found in Kerala. Try a nearby landmark or pin the location on the map.");
    } catch (err) {
      setError(err.response?.data?.detail || "Place search is temporarily unavailable. You can still pin the location on the map.");
    } finally { setSearchingPlaces(false); }
  }

  function selectIncidentPlace(place) {
    locationPickedByUser.current = true;
    const area = mode === "sos" ? nearestLac(place.latitude, place.longitude) : null;
    if (area) loadLacs(area.district);
    setForm(previous => ({ ...previous, ...(area ? { district: area.district, lac: area.name } : {}), location_description: place.display_name || place.name, latitude: Number(place.latitude).toFixed(6), longitude: Number(place.longitude).toFixed(6) }));
    setPlaceResults([]);
    setLocationMethod("Place search result");
    setShowLocationMap(false);
    setError("");
    if (mode !== "sos") setSuccess("Place selected. Please check the map pin before submitting.");
  }

  function continueSos() {
    setError(""); setSuccess("");
    if (sosStep === 1) {
      if (!form.latitude || !form.longitude) { setError("Add a location using GPS, place search, or the map pin."); return; }
      if (!form.district || !form.lac) { setError("Select a Kerala district and constituency for the response team."); return; }
      if (!form.location_description.trim()) { setError("Add a place name or nearby landmark."); return; }
      setSosStep(2); return;
    }
    if (sosStep === 2) {
      if (!form.emergency_type || !form.urgency || !Number(form.people_affected)) { setError("Choose the emergency type and confirm how many people need help."); return; }
      if (!form.situation_description.trim()) { setError("Add a short description, or leave the suggested SOS message in place."); return; }
      setSosStep(3);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    setError("");
    setSuccess("");

    if (!getToken()) {
      setError("Please sign in before submitting a help request.");
      return;
    }

    if (!form.district || !form.lac) {
      setError("Please select your district and LAC.");
      return;
    }

    let latitude = form.latitude;
    let longitude = form.longitude;
    if ((latitude && !longitude) || (!latitude && longitude)) {
      setError("Please provide both GPS coordinates or leave both empty.");
      return;
    }
    if (mode === "sos" && !latitude) {
      try {
        const deviceLocation = await getDeviceCoordinates();
        latitude = deviceLocation.latitude;
        longitude = deviceLocation.longitude;
        setForm(previous => ({ ...previous, ...deviceLocation, location_description: previous.location_description.trim() ? previous.location_description : "Current device location" }));
      } catch {
        setError("SOS needs a location. Pin it on the map or allow device location before sending.");
        setShowLocationMap(true);
        return;
      }
    }

    if (
      latitude &&
      (
        Number(latitude) < -90 ||
        Number(latitude) > 90 ||
        !Number.isFinite(Number(latitude))
      )
    ) {
      setError("Latitude must be between -90 and 90.");
      return;
    }

    if (
      longitude &&
      (
        Number(longitude) < -180 ||
        Number(longitude) > 180 ||
        !Number.isFinite(Number(longitude))
      )
    ) {
      setError("Longitude must be between -180 and 180.");
      return;
    }

    setLoading(true);
    const clientRequestId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let offlinePayload = null;

    try {
      const payload = new FormData();

      payload.append("request_type", mode === "sos" ? "sos" : "incident");
      payload.append("district", form.district);
      payload.append("lac", form.lac);
      const effectiveLocationDescription = form.location_description.trim() || (mode === "sos" && latitude ? `SOS location ${latitude}, ${longitude}` : "");
      if (!effectiveLocationDescription) {
        setError("Add a nearby landmark or pin the SOS location on the map.");
        setLoading(false);
        return;
      }
      payload.append("location_description", effectiveLocationDescription);
      payload.append("emergency_type", form.emergency_type);
      payload.append("people_affected", form.people_affected);
      payload.append("special_assistance", form.special_assistance.join(", "));
      payload.append("urgency", form.urgency);
      payload.append(
        "situation_description",
        form.situation_description
      );
      payload.append("client_request_id", clientRequestId);

      if (latitude && longitude) {
        payload.append("latitude", latitude);
        payload.append("longitude", longitude);
      }

      if (image) {
        payload.append("image", image);
      }

      offlinePayload = Object.fromEntries(payload.entries());
      const response = await axios.post(API_URL + "/", payload, authConfig());

      setSuccess(language === "ml"
        ? `HELP-${response.data.id} ആയി സ്വീകരിച്ചു. ${response.data.lac}, ${response.data.district} പ്രദേശത്തെ രക്ഷാസംഘത്തിന് കൈമാറി.${response.data.eta_estimate_minutes ? ` കണക്കാക്കിയ പ്രതികരണ സമയം ഏകദേശം ${response.data.eta_estimate_minutes} മിനിറ്റ്.` : ""} ഇത് ഏകദേശ കണക്കാണ്; ഉറപ്പല്ല.`
        : `Acknowledged as HELP-${response.data.id}. Routed to the response team for ${response.data.lac}, ${response.data.district}.${response.data.eta_estimate_minutes ? ` Estimated response window: about ${response.data.eta_estimate_minutes} minutes.` : ""} This is an estimate, not a guarantee.`);

      setForm(initialForm(mode, defaultLac));
      setLacs([]);
      setImage(null);
      setPlaceResults([]);
      setLocationMethod("");
      setShowLocationMap(false);
      setSosStep(1);

      const fileInput = document.getElementById("help-image");

      if (fileInput) {
        fileInput.value = "";
      }

      await loadRequests();
    } catch (err) {
      if (!err.response && offlinePayload) {
        try {
          await queueOfflineRequest({ id: clientRequestId, type: "incident", payload: offlinePayload, queued_at: new Date().toISOString() });
          setSuccess("Your request was saved on this device and will sync when the connection returns.");
          setForm(initialForm(mode, defaultLac)); setLacs(defaultLac?.district ? lacs : []); setImage(null); setSosStep(1); setShowLocationMap(false);
          return;
        } catch (queueError) {
          setError(queueError.message || "Could not save this request offline. Keep this page open and try again when connected.");
          return;
        }
      }
      const detail = err.response?.data?.detail;

      setError(
        typeof detail === "string"
          ? detail
          : "Unable to submit the request. Please check your information and try again."
      );
    } finally {
      setLoading(false);
    }
  }

  function getStatusClass(status) {
    return String(status || "Submitted")
      .toLowerCase()
      .replace(/\s+/g, "-");
  }

  const districtMapLacs = (lacData.constituencies || []).filter(lac => lac.district?.toLowerCase() === form.district?.toLowerCase());
  const mapCenter = form.latitude && form.longitude
    ? [Number(form.latitude), Number(form.longitude)]
    : defaultLac?.district?.toLowerCase() === form.district?.toLowerCase() && defaultLac?.latitude != null
      ? [Number(defaultLac.latitude), Number(defaultLac.longitude)]
      : districtMapLacs.length
        ? [districtMapLacs.reduce((sum, lac) => sum + Number(lac.latitude), 0) / districtMapLacs.length, districtMapLacs.reduce((sum, lac) => sum + Number(lac.longitude), 0) / districtMapLacs.length]
        : [10.5, 76.2];
  const mapZoom = form.latitude && form.longitude ? 12 : form.district ? 9 : 7;

  return (
    <div className={`seek-help-page ${mode === "help" ? "is-report" : "is-sos"}`}>
      <header className="seek-help-header">
        <div>
          <p className="seek-help-eyebrow">{mode === "sos" ? "KAAVALAL EMERGENCY SERVICES" : "KAAVALAL · CITIZEN REPORTS"}</p>
          <h1>{t(mode === "sos" ? "Emergency / SOS Response" : "Report an Incident", language)}</h1>
          <p>
            {mode === "sos" ? (language === "ml" ? "നിങ്ങളുടെ പ്രദേശത്തെ രക്ഷാസംഘത്തിന് അടിയന്തര സഹായ അഭ്യർത്ഥന അയയ്ക്കുക." : "Send an urgent request to the rescue team covering your location.") : (language === "ml" ? "സംഭവവും ആവശ്യമായ സഹായവും പ്രാദേശിക രക്ഷാസംഘത്തെ അറിയിക്കുക." : "Describe the incident so the response team can understand what assistance is needed.")}
          </p>
        </div>

        <div className="seek-help-icon" aria-hidden="true">
          {mode === "sos" ? "SOS" : "!"}
        </div>
      </header>

      {mode !== "sos" && <div className="seek-help-notice">
        <strong>{t("Emergency notice",language)}</strong>
        <p>
          If you are in immediate danger, contact local emergency
          services directly. Submitting this form does not guarantee
          immediate assistance.
        </p>
      </div>}

      {error ? (
        <div className="seek-help-message error" role="alert">
          {error}
        </div>
      ) : success ? (
        <div className="seek-help-message success" role="status">
          {success}
        </div>
      ) : null}

      <form className={`seek-help-form ${mode === "sos" ? "guided-sos-form" : ""}`} onSubmit={handleSubmit}>
        {mode === "sos" ? <section className="sos-guided-flow">
          <div className="sos-call-strip"><div><strong>Need emergency services immediately?</strong><small>Call directly. This is separate from sending an SOS in the app.</small></div><a href="tel:112">Call 112</a></div>
          <ol className="sos-step-progress" aria-label="SOS request steps">
            {["Location", "Situation", "Review & send"].map((label, index) => <li key={label} className={sosStep === index + 1 ? "active" : sosStep > index + 1 ? "complete" : ""} aria-current={sosStep === index + 1 ? "step" : undefined}><span>{sosStep > index + 1 ? "✓" : index + 1}</span>{label}</li>)}
          </ol>

          {sosStep === 1 && <section className="sos-guided-panel">
            <span className="sos-guided-kicker">STEP 1 OF 3</span><h2>Where is help needed?</h2><p>Use GPS if you are there. Otherwise, search for the place or choose it on the map.</p>
            <div className="sos-location-actions">
              <button type="button" className="sos-gps-action" onClick={() => { locationPickedByUser.current = false; detectLocation(); }}>◎ <span><b>Use my current location</b><small>{locationMethod === "GPS location" ? "GPS location added" : "Allow location access on your device"}</small></span></button>
              <button type="button" className="sos-map-action" onClick={() => setShowLocationMap(value => !value)}>{showLocationMap ? "Hide map" : "Pin manually on map"}</button>
            </div>
            <label className="sos-field-label">Search for a place or add a landmark
              <div className="incident-place-search"><input name="location_description" value={form.location_description} onChange={handleChange} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); searchIncidentPlaces(); } }} placeholder="Street, village, building, or landmark" maxLength={500}/><button type="button" className="secondary-button" onClick={searchIncidentPlaces} disabled={searchingPlaces}>{searchingPlaces ? "Searching…" : "Search"}</button></div>
            </label>
            <small className="sos-search-note">Search results use OpenStreetMap. Don’t enter personal or sensitive details.</small>
            {placeResults.length > 0 && <div className="incident-place-results" role="listbox" aria-label="Matching places">{placeResults.map((place, index) => <button type="button" role="option" aria-selected="false" key={`${place.latitude}-${place.longitude}-${index}`} onClick={() => selectIncidentPlace(place)}><strong>{place.name || place.display_name}</strong><span>{place.name ? place.display_name : "Kerala, India"}</span></button>)}<small>Map data © OpenStreetMap contributors</small></div>}
            <div className="sos-area-fields">
              <label className="sos-field-label">District<select name="district" value={form.district} onChange={handleChange}><option value="">Choose district</option>{districts.map(district => <option key={district} value={district}>{district}</option>)}</select></label>
              <label className="sos-field-label">Constituency<select name="lac" value={form.lac} onChange={handleChange} disabled={!form.district || fetchingLacs}><option value="">{!form.district ? "Select district first" : fetchingLacs ? "Loading…" : "Choose constituency"}</option>{lacs.map(lac => <option key={lac} value={lac}>{lac}</option>)}</select></label>
            </div>
            {form.latitude && form.longitude && <div className="sos-location-confirmed" role="status"><span>✓</span><div><b>{locationMethod || "Location selected"}</b><small>{form.location_description || "Map point added"} · {form.lac}, {form.district}</small></div><button type="button" onClick={() => setShowLocationMap(true)}>Review pin</button></div>}
            {showLocationMap && <div className="sos-location-map"><p>Tap or click near the incident. Drag the pin to adjust its position.</p><MapContainer key={form.district || defaultLac?.district || "kerala"} center={mapCenter} zoom={mapZoom} scrollWheelZoom className="sos-pin-map"><TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; Esri' url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}" maxZoom={16}/><SosPinMap latitude={form.latitude} longitude={form.longitude} onPick={setPinnedLocation}/></MapContainer></div>}
          </section>}

          {sosStep === 2 && <section className="sos-guided-panel">
            <span className="sos-guided-kicker">STEP 2 OF 3</span><h2>What is happening?</h2><p>Choose the closest match. You can add a short note if it helps.</p>
            <fieldset className="sos-choice-field"><legend>Emergency type</legend><div className="sos-type-choices">{["Flood", "Trapped Person", "Medical Emergency", "Landslide", "Fire", "Other"].map(type => <button type="button" key={type} className={form.emergency_type === type ? "selected" : ""} aria-pressed={form.emergency_type === type} onClick={() => setForm(previous => ({ ...previous, emergency_type: type, situation_description: previous.situation_description === "SOS request. Citizen reports an emergency." ? `SOS request for ${type}.` : previous.situation_description }))}>{type}</button>)}</div></fieldset>
            <div className="sos-area-fields"><label className="sos-field-label">People needing help<input type="number" name="people_affected" min="1" max="10000" value={form.people_affected} onChange={handleChange}/></label><label className="sos-field-label">Urgency<select name="urgency" value={form.urgency} onChange={handleChange}>{URGENCY_LEVELS.map(level => <option key={level} value={level}>{level}</option>)}</select></label></div>
            <fieldset className="sos-choice-field"><legend>Any special assistance? <small>Optional</small></legend><div className="sos-type-choices assistance">{["Children", "Elderly people", "People with disabilities", "Medical assistance", "Pregnant people"].map(item => <label key={item} className={form.special_assistance.includes(item) ? "selected" : ""}><input type="checkbox" value={item} checked={form.special_assistance.includes(item)} onChange={handleAssistanceChange}/>{item}</label>)}</div></fieldset>
            <label className="sos-field-label">Short note <small>Optional</small><textarea name="situation_description" value={form.situation_description} onChange={handleChange} maxLength={1000} rows={3} placeholder="Anything the response team should know?"/></label>
            <label className="sos-attachment"><span><b>Add a photo</b><small>Optional · JPEG, PNG, or WebP up to 5 MB</small></span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { const selected = event.target.files?.[0] || null; if (selected && selected.size > 5 * 1024 * 1024) { setImage(null); event.target.value = ""; setError("Image size must not exceed 5 MB."); return; } setError(""); setImage(selected); }}/>{image && <small>{image.name}</small>}</label>
          </section>}

          {sosStep === 3 && <section className="sos-guided-panel">
            <span className="sos-guided-kicker">STEP 3 OF 3</span><h2>Review before sending</h2><p>Check the location and details. Your request will go to the response team for this area.</p>
            <div className="sos-review-list"><div><span>Location</span><strong>{form.location_description}</strong><small>{form.lac}, {form.district} · {Number(form.latitude).toFixed(5)}, {Number(form.longitude).toFixed(5)}</small><button type="button" onClick={() => setSosStep(1)}>Edit location</button></div><div><span>Emergency</span><strong>{form.emergency_type} · {form.urgency}</strong><small>{form.people_affected} {Number(form.people_affected) === 1 ? "person" : "people"} affected</small><button type="button" onClick={() => setSosStep(2)}>Edit details</button></div>{form.special_assistance.length > 0 && <div><span>Additional support</span><strong>{form.special_assistance.join(", ")}</strong></div>}{form.situation_description.trim() && <div><span>Note</span><strong>{form.situation_description}</strong></div>}{image && <div><span>Attachment</span><strong>{image.name}</strong></div>}</div>
            <div className="sos-review-privacy"><span>i</span><p>Only authorized response staff can view this request. An official public alert requires separate administrator review.</p></div>
          </section>}

          <div className="sos-wizard-footer">
            {sosStep > 1 ? <button type="button" className="sos-back-button" onClick={() => setSosStep(value => value - 1)}>← Back</button> : <button type="button" className="sos-offline-button" onClick={saveIncidentOffline} disabled={loading}>Save on this device</button>}
            {sosStep < 3 ? <button type="button" className="sos-continue-button" onClick={continueSos}>{sosStep === 1 ? "Continue to situation" : "Review request"} <span>→</span></button> : <button type="submit" className="sos-continue-button" disabled={loading}>{loading ? "Sending SOS…" : "Send SOS request"}</button>}
            {sosStep > 1 && <button type="button" className="sos-offline-button" onClick={saveIncidentOffline} disabled={loading}>Save on this device</button>}
          </div>
          <p className="sos-team-note">Sending an in-app SOS does not place a call to 112.</p>
        </section> : <>
        <section className="seek-help-section location-section">
          <h2>{mode === "sos" ? t("01. Emergency Location",language) : (language === "ml" ? "സ്ഥലം" : "Location")}</h2>
          <p>{t("Tell us where assistance is needed.",language)}</p>

          <div className="seek-help-grid">
            <label>
              {t("District",language)} <span>*</span>

              <select
                name="district"
                value={form.district}
                onChange={handleChange}
                required
              >
                <option value="">{t("Select district",language)}</option>

                {districts.map((district) => (
                  <option key={district} value={district}>
                    {district}
                  </option>
                ))}
              </select>
            </label>

            <label>
              {t("Legislative Assembly Constituency (LAC)",language)} <span>*</span>

              <select
                name="lac"
                value={form.lac}
                onChange={handleChange}
                required
                disabled={!form.district || fetchingLacs}
              >
                <option value="">
                  {!form.district
                    ? (language === "ml" ? "ആദ്യം ജില്ല തിരഞ്ഞെടുക്കുക" : "Select a district first")
                    : fetchingLacs
                    ? (language === "ml" ? "മണ്ഡലങ്ങൾ ലോഡ് ചെയ്യുന്നു…" : "Loading LACs...")
                    : t("Select LAC",language)}
                </option>

                {lacs.map((lac) => (
                  <option key={lac} value={lac}>
                    {lac}
                  </option>
                ))}
              </select>
            </label>

            <label className="full-width">
              {mode === "sos" ? "Nearby landmark or address" : "Search for a place or enter a nearby landmark"} <span>*</span>
              <div className="incident-place-search">
                <input name="location_description" value={form.location_description} onChange={handleChange}
                  onKeyDown={event => { if (event.key === "Enter" && mode === "help") { event.preventDefault(); searchIncidentPlaces(); } }}
                  placeholder="Example: Edappally toll, Kochi" maxLength={500} required={mode !== "sos"} />
                {mode === "help" && <button type="button" className="secondary-button" onClick={searchIncidentPlaces} disabled={searchingPlaces || !form.district}>
                  {searchingPlaces ? "Searching…" : "Search places"}
                </button>}
              </div>
              {mode === "help" && <small className="incident-location-hint">Search results use OpenStreetMap. Avoid entering personal or sensitive details here.</small>}
              {placeResults.length > 0 && <div className="incident-place-results" role="listbox" aria-label="Matching places">
                {placeResults.map((place, index) => <button type="button" role="option" aria-selected="false" key={`${place.latitude}-${place.longitude}-${index}`} onClick={() => selectIncidentPlace(place)}>
                  <strong>{place.name || place.display_name}</strong><span>{place.name ? place.display_name : `${form.district}, Kerala`}</span>
                </button>)}
                <small>Map data © OpenStreetMap contributors</small>
              </div>}
            </label>
          </div>

          <div className="seek-help-gps">
            <div>
              <strong>{mode === "sos" ? "SOS location" : t("Share your current location",language)}</strong>
              <p>{mode === "sos" ? "Pin the emergency on the map. If you do not pin it, SOS uses your device location." : "Optional. Allow your browser to access your location."}</p>
            </div>

            <button
              type="button"
              className="secondary-button"
              onClick={() => { locationPickedByUser.current = false; detectLocation(); }}
            >
              {mode === "sos" ? "Use device location" : "Use my current location (GPS)"}
            </button>
            <button type="button" className="secondary-button" onClick={() => setShowLocationMap(value => !value)}>{showLocationMap ? "Hide map" : mode === "sos" ? "Pin on map" : "Choose on map"}</button>
          </div>

          {mode === "help" && form.latitude && form.longitude && <div className="incident-location-selected" role="status">
            <span aria-hidden="true">✓</span><p><strong>{locationMethod || "Location selected"}</strong><small>Map pin added. Review it if needed before sending.</small></p>
            <button type="button" onClick={() => setShowLocationMap(true)}>Review pin</button>
          </div>}

          {showLocationMap && <div className={`sos-location-picker ${mode === "help" ? "incident-location-map" : ""}`}>
            <p>{mode === "sos" ? "Tap or click to place the SOS pin. Drag it to adjust." : "Tap or click near the incident, then drag the pin to refine its position."}</p>
            <MapContainer key={form.district || defaultLac?.district || "kerala"} center={mapCenter} zoom={mapZoom} scrollWheelZoom className="sos-pin-map">
              <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; Esri' url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}" maxZoom={16} />
              <SosPinMap latitude={form.latitude} longitude={form.longitude} onPick={setPinnedLocation} />
            </MapContainer>
            {mode === "help" && <div className="incident-location-privacy"><span aria-hidden="true">i</span><p>{locationMethod ? `${locationMethod} selected. ` : "Choose a location on the map. "}Your location is shared with authorized responders and reviewed by an administrator before it can appear in an official alert.</p></div>}
          </div>}

          {mode === "sos" && <div className="seek-help-grid">
            <label>
              {t("Latitude",language)}
              <input
                type="number"
                step="any"
                name="latitude"
                value={form.latitude}
                onChange={handleChange}
                placeholder="Optional"
                min="-90"
                max="90"
              />
            </label>

            <label>
              {t("Longitude",language)}
              <input
                type="number"
                step="any"
                name="longitude"
                value={form.longitude}
                onChange={handleChange}
                placeholder="Optional"
                min="-180"
                max="180"
              />
            </label>
          </div>}
        </section>

        <section className="seek-help-section incident-details-section">
          <h2>{mode === "sos" ? `02. ${t("Emergency Details",language)}` : (language === "ml" ? "സംഭവ വിവരങ്ങൾ" : "Incident details")}</h2>
          <p>{t("Tell us what kind of help is required.",language)}</p>

          <div className="seek-help-grid">
            <label>
              {mode === "sos" ? t("Emergency type",language) : (language === "ml" ? "സംഭവ തരം" : "Incident type")} <span>*</span>

              <select
                name="emergency_type"
                value={form.emergency_type}
                onChange={handleChange}
                required
              >
                <option value="">{mode === "sos" ? "Select emergency" : "Select incident type"}</option>

                {EMERGENCY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(type,language)}
                  </option>
                ))}
              </select>
            </label>

            <label>
              {t("Urgency level",language)} <span>*</span>

              <select
                name="urgency"
                value={form.urgency}
                onChange={handleChange}
                required
              >
                {URGENCY_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {t(level,language)}
                  </option>
                ))}
              </select>
            </label>

            <label>
              {t("Number of people affected",language)} <span>*</span>

              <input
                type="number"
                name="people_affected"
                min="1"
                max="10000"
                value={form.people_affected}
                onChange={handleChange}
                required
              />
            </label>
          </div>

          <fieldset className="seek-help-assistance">
            <legend>{t("Does anyone need special assistance?",language)}</legend>

            {[
              "Children",
              "Elderly people",
              "People with disabilities",
              "Medical assistance",
              "Pregnant people",
            ].map((item) => (
              <label key={item} className="checkbox-option">
                <input
                  type="checkbox"
                  value={item}
                  checked={form.special_assistance.includes(item)}
                  onChange={handleAssistanceChange}
                />

                {t(item,language)}
              </label>
            ))}
          </fieldset>

          <label className="description-label">
            {t("Describe your situation",language)} <span>*</span>

            <textarea
              name="situation_description"
              value={form.situation_description}
              onChange={handleChange}
              minLength={10}
              maxLength={5000}
              rows={6}
              placeholder="Explain what happened, who needs help, and what assistance is required."
              required
            />

            <small>
              {form.situation_description.length}/5000 characters
            </small>
          </label>

          <label className="upload-area" htmlFor="help-image">
            <strong>{t("Upload an image (optional)",language)}</strong>
            <span>JPEG, PNG, or WebP. Maximum size: 5 MB.</span>

            <input
              id="help-image"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => {
                const selected = event.target.files?.[0] || null;

                if (selected && selected.size > 5 * 1024 * 1024) {
                  setImage(null);
                  event.target.value = "";
                  setError("Image size must not exceed 5 MB.");
                  return;
                }

                setError("");
                setImage(selected);
              }}
            />

            {image && <span>Selected: {image.name}</span>}
          </label>
        </section>

        <div className="seek-help-submit">
          <p>
            Your report will be visible to authorized personnel
            responsible for handling emergency requests.
          </p>

          <p className="offline-storage-note">{language === "ml" ? "ഇന്റർനെറ്റ് കുറവാണെങ്കിൽ അഭ്യർത്ഥന ഉപകരണത്തിൽ സൂക്ഷിക്കാം. പങ്കിടുന്ന ഉപകരണത്തിൽ വ്യക്തിഗത വിവരങ്ങൾ സൂക്ഷിക്കുമ്പോൾ ശ്രദ്ധിക്കുക." : "On a weak connection, save the request on this device and sync it later. Avoid storing personal details on a shared device."}</p>

          <button type="submit" disabled={loading}>
            {loading ? (language === "ml" ? "അയയ്ക്കുന്നു..." : "Submitting...") : mode === "sos" ? t("Submit Help Request",language) : (language === "ml" ? "സംഭവ റിപ്പോർട്ട് അയയ്ക്കുക" : "Submit incident report")}
          </button>
          <button type="button" className="secondary-button" onClick={saveIncidentOffline} disabled={loading}>{language === "ml" ? "ഉപകരണത്തിൽ സൂക്ഷിക്കുക" : "Save on this device"}</button>
        </div>
        </>}
      </form>

      <section className="my-help-requests">
        <div className="my-help-heading">
          <div>
            <h2>{t("My Help Requests",language)}</h2>
            <p>{t("Review the requests submitted through your account.",language)}</p>
          </div>

          <button
            type="button"
            className="secondary-button"
            onClick={loadRequests}
          >
            {t("Refresh",language)}
          </button>
        </div>

        {requestUpdates.length > 0 && <aside className="citizen-request-updates" role="status" aria-live="polite">
          <div className="citizen-updates-heading"><div><strong>{language === "ml" ? "പുതിയ അഭ്യർത്ഥന അപ്‌ഡേറ്റുകൾ" : "New request updates"}</strong><span>{language === "ml" ? "രക്ഷാപ്രവർത്തകന്റെ സ്ഥിതിയും കുറിപ്പുകളും" : "Responder status and notes"}</span></div><button type="button" onClick={() => setRequestUpdates([])}>{language === "ml" ? "നീക്കുക" : "Clear"}</button></div>
          <ul>{requestUpdates.map(update => <li key={update.id}><div><b>HELP-{update.requestId}</b>{update.statusChanged && <span>{language === "ml" ? "സ്ഥിതി:" : "Status:"} {t(update.status, language)}</span>}{update.noteChanged && <p><strong>{t("Response team update:", language)}</strong> {update.note || (language === "ml" ? "രക്ഷാപ്രവർത്തകന്റെ കുറിപ്പ് നീക്കി." : "The responder cleared the previous note.")}</p>}</div><button type="button" onClick={() => document.getElementById(`citizen-request-${update.requestId}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}>{language === "ml" ? "കാണുക" : "View request"}</button></li>)}</ul>
        </aside>}

        {requests.length === 0 ? (
          <div className="empty-requests">
            No help requests found.
          </div>
        ) : (
          <div className="help-request-list">
            {requests.map((request) => (
              <article className="help-request-card" id={`citizen-request-${request.id}`} key={request.id}>
                <div className="request-card-heading">
                  <div>
                    <span className="request-id">
                      HELP-{request.id}
                    </span>

                    <h3>{request.emergency_type}</h3>
                  </div>

                  <span
                    className={`request-status ${getStatusClass(
                      request.status
                    )}`}
                  >
                    {t(request.status,language)}
                  </span>
                </div>

                <p>
                    <strong>{t("Location:",language)}</strong>{" "}
                  {request.location_description}
                </p>

                <p><strong>{language === "ml" ? "സ്ഥിതി:" : "Status:"}</strong> {t(request.status,language)}{request.eta_estimate_minutes ? ` · ${language === "ml" ? "കണക്കാക്കിയ പ്രതികരണ സമയം" : "Estimated response window"}: ${request.eta_estimate_minutes} ${language === "ml" ? "മിനിറ്റ്" : "minutes"}` : ""}</p>

                {request.review_status && request.review_status !== "Pending" && <div className={`incident-review-message ${request.review_status === "Rejected" ? "rejected" : "verified"}`} role="status"><strong>{request.review_status === "Rejected" ? (language === "ml" ? "റിപ്പോർട്ട് നിരസിച്ചു" : "Report not accepted") : (language === "ml" ? "റിപ്പോർട്ട് പരിശോധിച്ചു" : "Report verified")}</strong><p>{request.review_message}</p></div>}

                <p>
                  <strong>{t("District",language)}:</strong> {request.district}
                  {" · "}
                  <strong>LAC:</strong> {request.lac}
                </p>

                <p>
                  <strong>{t("Urgency:",language)}</strong> {t(request.urgency,language)}
                </p>

                <p>{request.situation_description}</p>

                {request.responder_notes && (
                  <p>
                    <strong>{t("Response team update:",language)}</strong>{" "}
                    {request.responder_notes}
                  </p>
                )}

                <small>
                  Submitted:{" "}
                  {request.created_at
                    ? new Date(request.created_at).toLocaleString(localeName(language))
                    : "Date unavailable"}
                </small>
                <button type="button" className="secondary-button" onClick={() => toggleHistory(request.id)}>{histories[request.id] ? t("Hide status history",language) : t("View status history",language)}</button>
                {histories[request.id] && <ol className="request-status-history">{histories[request.id].map(item=><li key={item.id}><b>{t(item.status,language)}</b><span>{t(item.note,language)}</span><small>{new Date(item.created_at).toLocaleString(localeName(language))}</small></li>)}</ol>}
                <button type="button" className="secondary-button" onClick={() => setOpenConversations(previous => ({ ...previous, [request.id]: !previous[request.id] }))}>{openConversations[request.id] ? (language === "ml" ? "സംഭാഷണം അടയ്ക്കുക" : "Close conversation") : (language === "ml" ? "രക്ഷാപ്രവർത്തക സംഘവുമായി സംസാരിക്കുക" : "Message the response team")}</button>
                {openConversations[request.id] && <HelpRequestConversation requestId={request.id} role="citizen" language={language} closed={["Resolved", "Rejected"].includes(request.status)} />}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
