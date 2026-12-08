import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { useLocation, useNavigate } from "react-router-dom";
import "./index.css";
import "./dashboard-ui/dashboard.css";
import "./dashboard-ui/integration.css";
import KeralaMap from "./dashboard-ui/KeralaMap";
import Icon from "./dashboard-ui/Icons";
import RiskMeter from "./dashboard-ui/RiskMeter";
import { normalizeDistrictName, getDistrictLayerScore, getRiskBand } from "./dashboard-ui/riskScale";
import { clearToken, getToken } from "./services/auth";
import lacData from "./dashboard-ui/lac_locations.json";
import SeekHelp from "./seekhelp";
import ShelterRequests from "./pages/ShelterRequests";
import CitizenPortal, { CitizenAlerts } from "./pages/CitizenPortal";
import ChatWidget from "./components/chatbot/ChatWidget";
import { t } from "./services/i18n";
import { flushOfflineRequests, listOfflineRequests } from "./services/offlineQueue";
import "./pages/citizen-portal.css";
import "./pages/request-tracking.css";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

const hazardLayers = [
  { name: "Overall Risk", description: "Highest available experimental preparedness index; not a disaster probability." },
  { name: "Flood", description: "Updated model proxy index based on live weather and district reference profiles; not a disaster probability." },
  { name: "Landslide", description: "Modelled susceptibility index using live rainfall and district screening profiles; not a landslide probability." },
  { name: "Drought", description: "Updated model proxy index using live weather and historical district context; not a drought probability." },
];

const initialDistricts = [
  { id: 14, name: "Kasaragod" },
  { id: 13, name: "Kannur" },
  { id: 12, name: "Wayanad" },
  { id: 11, name: "Kozhikode" },
  { id: 10, name: "Malappuram" },
  { id: 9, name: "Palakkad" },
  { id: 8, name: "Thrissur" },
  { id: 7, name: "Ernakulam" },
  { id: 6, name: "Idukki" },
  { id: 5, name: "Kottayam" },
  { id: 4, name: "Alappuzha" },
  { id: 3, name: "Pathanamthitta" },
  { id: 2, name: "Kollam" },
  { id: 1, name: "Thiruvananthapuram" },
];

function formatObservationTime(value) {
  if (!value) return null;
  const numeric = typeof value === "number" || /^\d+$/.test(String(value));
  const timestamp = numeric
    ? Number(value) * (Number(value) < 1_000_000_000_000 ? 1000 : 1)
    : value;
  const localOpenMeteoTime = typeof timestamp === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(timestamp)
    ? `${timestamp}+05:30`
    : timestamp;
  const date = new Date(localOpenMeteoTime);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function weatherGlyph(code) {
  const value = Number(code);
  if ([0, 1].includes(value)) return "☀️";
  if ([2, 3].includes(value)) return "☁️";
  if ([45, 48].includes(value)) return "🌫️";
  if ((value >= 51 && value <= 67) || (value >= 80 && value <= 82)) return "🌧️";
  if ((value >= 71 && value <= 77) || (value >= 85 && value <= 86)) return "❄️";
  if (value >= 95 && value <= 99) return "⛈️";
  return "🌤️";
}

function formatWeatherValue(value, digits = 1) {
  return typeof value === "number" ? value.toFixed(digits) : value;
}

// Census 2011 district totals from Kerala Ecostat, Statistical Handbook tables.
// Elevation and area are district profile values, not Census indicators.
// Source: https://ecostat.kerala.gov.in/storage/publications/109.pdf
const DISTRICT_DEFAULTS = {
  thiruvananthapuram: {
    id: 1,
    name: "Thiruvananthapuram",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 3301427,
    male_population: 1581678,
    female_population: 1719749,
    population_density: 1509,
    sex_ratio: 1087,
    literacy_rate: 92.66,
    elevation_m: 12,
    area_sq_km: 2189,
    hazard_levels: { flood_level: "MODERATE", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 45, landslide_risk: 25, drought_risk: 30, overall_risk: 33 },
  },
  kollam: {
    id: 2,
    name: "Kollam",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 2635375,
    male_population: 1246968,
    female_population: 1388407,
    population_density: 1061,
    sex_ratio: 1113,
    literacy_rate: 93.77,
    elevation_m: 15,
    area_sq_km: 2483,
    hazard_levels: { flood_level: "MODERATE", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 50, landslide_risk: 20, drought_risk: 25, overall_risk: 32 },
  },
  pathanamthitta: {
    id: 3,
    name: "Pathanamthitta",
    location_type: "DISTRICT",
    coastal_status: "INLAND",
    population: 1197412,
    male_population: 561716,
    female_population: 635696,
    population_density: 453,
    sex_ratio: 1132,
    literacy_rate: 96.93,
    elevation_m: 19,
    area_sq_km: 2642,
    hazard_levels: { flood_level: "HIGH", landslide_level: "MODERATE", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "INLAND" },
    risk: { flood_risk: 75, landslide_risk: 60, drought_risk: 15, overall_risk: 50 },
  },
  alappuzha: {
    id: 4,
    name: "Alappuzha",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 2127789,
    male_population: 1013142,
    female_population: 1114647,
    population_density: 1504,
    sex_ratio: 1100,
    literacy_rate: 96.26,
    elevation_m: 2,
    area_sq_km: 1414,
    hazard_levels: { flood_level: "VERY HIGH", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 88, landslide_risk: 5, drought_risk: 10, overall_risk: 45 },
  },
  kottayam: {
    id: 5,
    name: "Kottayam",
    location_type: "DISTRICT",
    coastal_status: "INLAND",
    population: 1974551,
    male_population: 968289,
    female_population: 1006262,
    population_density: 896,
    sex_ratio: 1039,
    literacy_rate: 96.40,
    elevation_m: 3,
    area_sq_km: 2206,
    hazard_levels: { flood_level: "HIGH", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "INLAND" },
    risk: { flood_risk: 70, landslide_risk: 30, drought_risk: 15, overall_risk: 38 },
  },
  idukki: {
    id: 6,
    name: "Idukki",
    location_type: "DISTRICT",
    coastal_status: "INLAND",
    population: 1108974,
    male_population: 552808,
    female_population: 556166,
    population_density: 254,
    sex_ratio: 1006,
    literacy_rate: 92.20,
    elevation_m: 1200,
    area_sq_km: 4358,
    hazard_levels: { flood_level: "HIGH", landslide_level: "VERY HIGH", drought_level: "LOW", earthquake_level: "MODERATE", coastal_level: "INLAND" },
    risk: { flood_risk: 65, landslide_risk: 92, drought_risk: 20, overall_risk: 68 },
  },
  ernakulam: {
    id: 7,
    name: "Ernakulam",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 3282388,
    male_population: 1619557,
    female_population: 1662831,
    population_density: 1069,
    sex_ratio: 1027,
    literacy_rate: 95.68,
    elevation_m: 4,
    area_sq_km: 3068,
    hazard_levels: { flood_level: "HIGH", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 72, landslide_risk: 15, drought_risk: 15, overall_risk: 42 },
  },
  thrissur: {
    id: 8,
    name: "Thrissur",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 3121200,
    male_population: 1480763,
    female_population: 1640437,
    population_density: 1026,
    sex_ratio: 1108,
    literacy_rate: 95.32,
    elevation_m: 10,
    area_sq_km: 3032,
    hazard_levels: { flood_level: "HIGH", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 68, landslide_risk: 25, drought_risk: 20, overall_risk: 38 },
  },
  palakkad: {
    id: 9,
    name: "Palakkad",
    location_type: "DISTRICT",
    coastal_status: "INLAND",
    population: 2809934,
    male_population: 1359478,
    female_population: 1450456,
    population_density: 627,
    sex_ratio: 1067,
    literacy_rate: 88.49,
    elevation_m: 84,
    area_sq_km: 4480,
    hazard_levels: { flood_level: "LOW", landslide_level: "LOW", drought_level: "MODERATE", earthquake_level: "LOW", coastal_level: "INLAND" },
    risk: { flood_risk: 35, landslide_risk: 20, drought_risk: 75, overall_risk: 43 },
  },
  malappuram: {
    id: 10,
    name: "Malappuram",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 4112920,
    male_population: 1960328,
    female_population: 2152592,
    population_density: 1157,
    sex_ratio: 1098,
    literacy_rate: 93.55,
    elevation_m: 40,
    area_sq_km: 3554,
    hazard_levels: { flood_level: "MODERATE", landslide_level: "MODERATE", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 58, landslide_risk: 52, drought_risk: 25, overall_risk: 45 },
  },
  kozhikode: {
    id: 11,
    name: "Kozhikode",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 3086293,
    male_population: 1470942,
    female_population: 1615351,
    population_density: 1316,
    sex_ratio: 1098,
    literacy_rate: 95.24,
    elevation_m: 1,
    area_sq_km: 2344,
    hazard_levels: { flood_level: "MODERATE", landslide_level: "MODERATE", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 60, landslide_risk: 55, drought_risk: 20, overall_risk: 45 },
  },
  wayanad: {
    id: 12,
    name: "Wayanad",
    location_type: "DISTRICT",
    coastal_status: "INLAND",
    population: 817420,
    male_population: 401684,
    female_population: 415736,
    population_density: 383,
    sex_ratio: 1035,
    literacy_rate: 89.32,
    elevation_m: 700,
    area_sq_km: 2131,
    hazard_levels: { flood_level: "HIGH", landslide_level: "VERY HIGH", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "INLAND" },
    risk: { flood_risk: 65, landslide_risk: 95, drought_risk: 15, overall_risk: 70 },
  },
  kannur: {
    id: 13,
    name: "Kannur",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 2523003,
    male_population: 1181446,
    female_population: 1341557,
    population_density: 852,
    sex_ratio: 1136,
    literacy_rate: 95.41,
    elevation_m: 15,
    area_sq_km: 2966,
    hazard_levels: { flood_level: "MODERATE", landslide_level: "LOW", drought_level: "LOW", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 50, landslide_risk: 35, drought_risk: 20, overall_risk: 35 },
  },
  kasaragod: {
    id: 14,
    name: "Kasaragod",
    location_type: "DISTRICT",
    coastal_status: "COASTAL",
    population: 1307375,
    male_population: 628613,
    female_population: 678762,
    population_density: 657,
    sex_ratio: 1080,
    literacy_rate: 89.85,
    elevation_m: 19,
    area_sq_km: 1992,
    hazard_levels: { flood_level: "MODERATE", landslide_level: "LOW", drought_level: "MODERATE", earthquake_level: "LOW", coastal_level: "ACTIVE" },
    risk: { flood_risk: 45, landslide_risk: 30, drought_risk: 40, overall_risk: 38 },
  },
};

function DashboardAlertBroadcast({ language, onViewAlerts }) {
  const [alert, setAlert] = useState(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () => fetch(`${API_URL}/api/alerts/published`)
      .then((response) => response.ok ? response.json() : [])
      .then((rows) => { if (active) { setAlert(Array.isArray(rows) ? rows[0] || null : null); setLoaded(true); } })
      .catch(() => { if (active) { setAlert(null); setLoaded(true); } });
    load();
    const refresh = window.setInterval(load, 60_000);
    return () => { active = false; window.clearInterval(refresh); };
  }, []);
  const severity = String(alert?.severity || alert?.alert_type || "normal").toLowerCase();
  const publishedAt = alert?.published_at
    ? new Date(alert.published_at).toLocaleString(language === "ml" ? "ml-IN" : "en-IN", { dateStyle: "medium", timeStyle: "short" })
    : null;

  return <section className={`dashboard-alert-broadcast ${alert ? `has-alert severity-${severity}` : "is-clear"}`} aria-label="Official alert broadcast" aria-live="polite">
    <span className="dashboard-broadcast-live"><i aria-hidden="true" />{language === "ml" ? "തത്സമയം" : "LIVE"}</span>
    {alert ? <>
      <span className={`dashboard-broadcast-severity severity-${severity}`}>{alert.alert_type || alert.severity || "Alert"}</span>
      <div className="dashboard-broadcast-copy">
        <b>{alert.district || "Kerala-wide"} · {alert.disaster_type || "General"}</b>
        <strong>{alert.title}</strong>
        <span>{alert.message}</span>
      </div>
      {publishedAt && <time dateTime={alert.published_at}>{publishedAt}</time>}
    </> : <div className="dashboard-broadcast-copy">
      <strong>{!loaded ? (language === "ml" ? "അറിയിപ്പുകൾ പരിശോധിക്കുന്നു…" : "Checking official alerts…") : language === "ml" ? "സജീവ ഔദ്യോഗിക മുന്നറിയിപ്പുകളില്ല" : "No active official alerts"}</strong>
      <span>{!loaded ? (language === "ml" ? "ദയവായി കാത്തിരിക്കുക." : "Please wait a moment.") : language === "ml" ? "പുതിയ അറിയിപ്പുകൾ പ്രസിദ്ധീകരിക്കുമ്പോൾ ഇവിടെ കാണിക്കും." : "Newly published official alerts will appear here."}</span>
    </div>}
    <button type="button" onClick={onViewAlerts}>{language === "ml" ? "എല്ലാ മുന്നറിയിപ്പുകളും" : "All alerts"} <span aria-hidden="true">→</span></button>
  </section>;
}

function App() {
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const [districts, setDistricts] = useState(initialDistricts);
  // Default to Palakkad as shown in Image 1
  const [selectedDistrict, setSelectedDistrict] = useState(
    initialDistricts.find((d) => d.name === "Palakkad") || initialDistricts[5]
  );
  const [selectedLac, setSelectedLac] = useState(null);
  const [selectedLayer, setSelectedLayer] = useState("Overall Risk");
  const [showConstituencies, setShowConstituencies] = useState(true);
  const [showShelters, setShowShelters] = useState(true);

  const [dashboard, setDashboard] = useState(null);
  const [riskByDistrict, setRiskByDistrict] = useState({});
  const [riskMapLoading, setRiskMapLoading] = useState(true);
  const [liveWeather, setLiveWeather] = useState(null);
  const [lacWeatherLoading, setLacWeatherLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  // null = still connecting, true = reachable, false = unreachable
  const [apiOnline, setApiOnline] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [lacs, setLacs] = useState([]);
  const [shelters, setShelters] = useState([]);
  const [activeView, setActiveView] = useState("citizen");
  const [language, setLanguage] = useState(localStorage.getItem("kaavalal_language") === "ml" ? "ml" : "en");

  useEffect(() => {
    const nextView = routeLocation.state?.citizenView;
    setActiveView(["citizen", "dashboard", "alerts", "help", "sos", "shelter"].includes(nextView) ? nextView : "citizen");
  }, [routeLocation.key, routeLocation.state]);

  function navigateToView(view, replace = false) {
    if (view === activeView) return;
    setActiveView(view);
    navigate(routeLocation.pathname, {
      replace,
      state: { ...routeLocation.state, citizenView: view },
    });
  }

  useEffect(() => {
    let active = true;
    const loadShelters = () => axios.get(`${API_URL}/api/shelters`, { headers: { "Cache-Control": "no-cache" } })
      .then(response => { if (active) setShelters(response.data || []); })
      .catch(() => { /* Keep the last public shelter list during brief API outages. */ });
    loadShelters();
    const interval = window.setInterval(loadShelters, 15000);
    window.addEventListener("focus", loadShelters);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", loadShelters);
    };
  }, []);

  useEffect(() => {
    if (sessionStorage.getItem("kaavalal_startup_location_resolved")) return;
    sessionStorage.setItem("kaavalal_startup_location_resolved", "1");
    const records = (lacData.constituencies || []).filter(l => Number.isFinite(Number(l.latitude)) && Number.isFinite(Number(l.longitude)));
    function applyLac(lac) {
      if (!lac) return false;
      const district = initialDistricts.find(d => normalizeDistrictName(d.name) === normalizeDistrictName(lac.district));
      if (!district) return false;
      setSelectedDistrict(district);
      setSelectedLac({ id: Number(lac.lac_code), name: lac.lac_name, administrative_code: lac.lac_code, district: lac.district, latitude: Number(lac.latitude), longitude: Number(lac.longitude), location_type: "LAC" });
      return true;
    }
    function nearest(lat, lng) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !records.length) return null;
      const radians = value => value * Math.PI / 180;
      return records.reduce((best, lac) => {
        const dLat = radians(Number(lac.latitude) - lat); const dLng = radians(Number(lac.longitude) - lng);
        const a = Math.sin(dLat/2)**2 + Math.cos(radians(lat))*Math.cos(radians(Number(lac.latitude)))*Math.sin(dLng/2)**2;
        const distance = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
        return !best || distance < best.distance ? { lac, distance } : best;
      }, null)?.lac;
    }
    async function savedArea() {
      const token = getToken();
      if (!token) return false;
      try {
        const response = await fetch(`${API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) return false;
        const profile = await response.json();
        return applyLac(records.find(l => normalizeDistrictName(l.district) === normalizeDistrictName(profile.district) && normalizeDistrictName(l.lac_name) === normalizeDistrictName(profile.nearest_lac)));
      } catch { return false; /* Keep the dashboard's default location if the profile cannot be loaded. */ }
    }
    async function resolveStartupArea() {
      // The account's saved constituency is the user's chosen dashboard area.
      // Use device location only when no saved constituency is available.
      if (await savedArea()) return;
      if (!navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        position => applyLac(nearest(position.coords.latitude, position.coords.longitude)),
        () => {},
        { enableHighAccuracy: false, timeout: 7000, maximumAge: 300000 }
      );
    }
    resolveStartupArea();
  }, []);

  // Load district directory from FastAPI
  useEffect(() => {
    let cancelled = false;

    async function loadDistricts() {
      try {
        const response = await axios.get(`${API_URL}/api/districts`);
        if (!cancelled && Array.isArray(response.data) && response.data.length > 0) {
          setDistricts(response.data);
          setApiOnline(true);
        }
      } catch {
        setApiOnline(false);
      }
    }

    loadDistricts();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRiskMapLoading(true);
    axios.get(`${API_URL}/api/dashboard/risk-map`)
      .then((response) => {
        if (!cancelled && Array.isArray(response.data)) {
          const next = {};
          response.data.forEach((entry) => {
            if (!entry?.district || !entry?.risk || !["OK", "EXPERIMENTAL_INDEX"].includes(entry.status)) return;
            next[normalizeDistrictName(entry.district)] = { ...entry.risk, source: entry.source, metadata: entry.metadata, status: entry.status };
          });
          setRiskByDistrict(next);
        }
      })
      .catch(() => { if (!cancelled) setRiskByDistrict({}); })
      .finally(() => { if (!cancelled) setRiskMapLoading(false); });
    return () => { cancelled = true; };
  }, [refreshKey]);

  // Load dashboard data for selected district
  useEffect(() => {
    if (!selectedDistrict || selectedDistrict === "ALL") {
      setDashboard(null);
      return;
    }

    const locationId = selectedDistrict.id;
    if (!locationId) return;

    let cancelled = false;

    async function loadDashboard() {
      setLoading(true);

      try {
        const dashboardLocationId = selectedLac?.location_id || locationId;
        const response = await axios.get(`${API_URL}/api/dashboard/${dashboardLocationId}`);
        if (!cancelled) {
          setDashboard(response.data);
          setApiOnline(true);
        }
      } catch {
        if (!cancelled) {
          setDashboard(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadDashboard();

    return () => {
      cancelled = true;
    };
  }, [selectedDistrict, selectedLac, refreshKey]);

  // Load live weather for the selected LAC centroid, or the district when no
  // constituency is selected. LACs use the same Open-Meteo backend provider.
  useEffect(() => {
    if (!selectedDistrict || selectedDistrict === "ALL" || !selectedDistrict.id) {
      setLiveWeather(null);
      setLacWeatherLoading(false);
      return;
    }

    let cancelled = false;
    setLiveWeather(null);
    setLacWeatherLoading(Boolean(selectedLac));

    async function fetchLiveWeather() {
      try {
        const lacCode = selectedLac?.administrative_code || selectedLac?.code || selectedLac?.id;
        const endpoint = selectedLac
          ? `${API_URL}/api/districts/${selectedDistrict.id}/lacs/${encodeURIComponent(lacCode)}/weather`
          : `${API_URL}/api/districts/${selectedDistrict.id}/weather`;
        const params = selectedLac ? {
          latitude: selectedLac.latitude,
          longitude: selectedLac.longitude,
        } : undefined;
        const response = await axios.get(endpoint, { params });
        if (!cancelled && response.data) {
          setLiveWeather(response.data);
          setApiOnline(true);
        }
      } catch {
        if (!cancelled) {
          setLiveWeather(null);
        }
      } finally {
        if (!cancelled) setLacWeatherLoading(false);
      }
    }

    fetchLiveWeather();

    return () => {
      cancelled = true;
    };
  }, [selectedDistrict, selectedLac, refreshKey]);

  // Load Assembly Constituencies (LACs) for selected district
  useEffect(() => {
    if (!selectedDistrict || selectedDistrict === "ALL") {
      setLacs([]);
      return;
    }

    let cancelled = false;
    const distName = typeof selectedDistrict === "string" ? selectedDistrict : selectedDistrict.name;
    const targetNorm = normalizeDistrictName(distName);

    // Pre-match from lac_locations.json
    const localMatches = (lacData.constituencies || [])
      .filter((item) => normalizeDistrictName(item.district) === targetNorm)
      .map((item) => ({
        id: Number(item.lac_code),
        location_id: null,
        name: item.lac_name,
        administrative_code: item.lac_code,
        district: item.district,
        latitude: item.latitude,
        longitude: item.longitude,
        location_type: "LAC",
      }));

    async function loadLacs() {
      try {
        const response = await axios.get(
          `${API_URL}/api/districts/${selectedDistrict.id}/lacs`
        );

        if (!cancelled) {
          if (Array.isArray(response.data) && response.data.length > 0) {
            const merged = response.data.map((bLac) => {
              const matchedLocal = localMatches.find(
                (l) =>
                  l.administrative_code === bLac.administrative_code ||
                  l.name.toLowerCase() === bLac.name.toLowerCase()
              );
              return {
                ...bLac,
                location_id: bLac.id,
                district: distName,
                latitude: bLac.latitude ?? matchedLocal?.latitude,
                longitude: bLac.longitude ?? matchedLocal?.longitude,
              };
            });
            setLacs(merged);
          } else {
            setLacs(localMatches);
          }
        }
      } catch {
        if (!cancelled) {
          setLacs(localMatches);
        }
      }
    }

    loadLacs();

    return () => {
      cancelled = true;
    };
  }, [selectedDistrict]);

  useEffect(() => {
    if (!selectedLac || selectedLac.location_id || !lacs.length) return;
    const match = lacs.find((lac) =>
      String(lac.administrative_code || "") === String(selectedLac.administrative_code || "") ||
      lac.name?.toLowerCase() === selectedLac.name?.toLowerCase()
    );
    if (match?.location_id) setSelectedLac({ ...match, location_id: match.location_id });
  }, [selectedLac, lacs]);

  // Filter district directory
  const filteredDistricts = useMemo(() => {
    return districts.filter((district) =>
      district.name.toLowerCase().includes(search.toLowerCase())
    );
  }, [districts, search]);

  // Selected district baseline fallback info
  const districtKey = normalizeDistrictName(
    selectedDistrict && typeof selectedDistrict === "object"
      ? selectedDistrict.name
      : selectedDistrict || "palakkad"
  );
  const defaultInfo = DISTRICT_DEFAULTS[districtKey] || DISTRICT_DEFAULTS.palakkad;

  // Resolve telemetry values
  const location = {
    ...(dashboard?.location || {}),
    name: selectedLac?.name || dashboard?.location?.name || selectedDistrict?.name || defaultInfo.name,
    location_type: dashboard?.location?.location_type || "DISTRICT",
    coastal_status: dashboard?.location?.coastal_status ?? defaultInfo.coastal_status,
    population: defaultInfo.population,
    male_population: defaultInfo.male_population,
    female_population: defaultInfo.female_population,
    population_density: defaultInfo.population_density,
    sex_ratio: defaultInfo.sex_ratio,
    literacy_rate: defaultInfo.literacy_rate,
    elevation_m: selectedLac ? (liveWeather?.elevation_m ?? null) : defaultInfo.elevation_m,
    area_sq_km: defaultInfo.area_sq_km,
  };

  const weather = selectedLac ? liveWeather : (liveWeather || dashboard?.weather);
  const rainfall = liveWeather ? { rainfall_24h: liveWeather.rainfall } : dashboard?.rainfall;
  const districtName = selectedDistrict?.name || location?.name || "Palakkad";
  const selectedDistrictRisk = riskByDistrict[districtKey] || null;
  const hasValidatedModelRisk = selectedDistrictRisk?.status === "OK" &&
    ["VERIFIED_HISTORICAL", "PROXY_CALIBRATED"].includes(selectedDistrictRisk?.model_provenance);
  const hasExperimentalRisk = selectedDistrictRisk?.status === "EXPERIMENTAL_INDEX";
  const risk = hasValidatedModelRisk || hasExperimentalRisk ? selectedDistrictRisk : null;
  const isExperimentalRisk = hasExperimentalRisk;
  const riskSuffix = hasValidatedModelRisk ? "%" : "/100";

  const isStateView = selectedDistrict === "ALL";
  const panelLabel = selectedLac
    ? "Assembly constituency"
    : isStateView
      ? "Statewide view"
      : "Selected district";
  const panelTitle = selectedLac ? selectedLac.name : isStateView ? "Kerala" : districtName;

  const lacValue = selectedLac?.administrative_code || selectedLac?.code || selectedLac?.id || "";
  function handleLacChange(e) {
    const val = e.target.value;
    if (!val) {
      setSelectedLac(null);
      return;
    }
    const matched = lacs.find(
      (l) =>
        String(l.administrative_code) === val ||
        String(l.code) === val ||
        String(l.id) === val ||
        l.name === val
    );
    setSelectedLac(matched || null);
  }

  const readings = [
    { label: "Temperature", icon: "thermometer", value: weather?.temperature, unit: " °C", digits: 1 },
    { label: "Humidity", icon: "droplet", value: weather?.humidity, unit: " %", digits: 0 },
    { label: "Feels Like", icon: "thermometer", value: weather?.feels_like, unit: " °C", digits: 1 },
    { label: "Pressure", icon: "pressure", value: weather?.pressure, unit: " hPa", digits: 0 },
    { label: "Cloud Cover", icon: "cloud", value: weather?.cloudiness, unit: " %", digits: 0 },
    { label: "Visibility", icon: "eye", value: weather?.visibility == null ? null : weather.visibility / 1000, unit: " km", digits: 1 },
    { label: "Wind Speed", icon: "wind", value: weather?.wind_speed, unit: " km/h", digits: 1 },
    { label: "Rainfall (1h)", icon: "rain", value: liveWeather?.rainfall_1h ?? liveWeather?.rainfall ?? rainfall?.rainfall_24h, unit: " mm", digits: 2 },
  ];
  const hasReadings = readings.some((r) => r.value !== null && r.value !== undefined && r.value !== "");

  const apiClass = apiOnline === null ? "is-pending" : apiOnline ? "is-online" : "is-offline";
  const apiLabel = apiOnline === null ? "Connecting…" : apiOnline ? "API connected" : "API offline";
  const moduleTitle = ({
    citizen: t("Citizen Portal", language),
    dashboard: t("Disaster map", language),
    alerts: t("Disaster alerts", language),
    help: t("Report an incident", language),
    sos: "SOS",
    shelter: t("Shelters", language),
  })[activeView] || t("Citizen Services", language);
  const citizenNavItems = [
    { view: "citizen", icon: "⌂", label: t("Citizen Portal", language), short: language === "ml" ? "വീട്" : "Home" },
    { view: "dashboard", icon: "⌖", label: t("Map", language), short: language === "ml" ? "മാപ്പ്" : "Map" },
    { view: "shelter", icon: "⌂", label: t("Shelters", language), short: language === "ml" ? "ക്യാമ്പ്" : "Shelters" },
    { view: "alerts", icon: "≋", label: t("Alerts", language), short: language === "ml" ? "അറിയിപ്പുകൾ" : "Alerts" },
    { view: "help", icon: "!", label: t("Report incident", language), short: language === "ml" ? "റിപ്പോർട്ട്" : "Report" },
    { view: "sos", icon: "SOS", label: "SOS", short: "SOS", urgent: true },
  ];

  return (
    <div className="app dashboard-ui command-rail-app">
      <aside className="service-rail" aria-label="Kaavalal services">
        <button className="rail-home" type="button" onClick={() => navigateToView("citizen")} aria-label="Kaavalal home" title="Kaavalal home">
          <span className="rail-mark" aria-hidden="true">K</span>
          <span className="rail-home-label">Kaavalal</span>
        </button>
        <nav className="rail-nav" aria-label="Citizen navigation">
          {citizenNavItems.map((item) => (
            <button key={item.view} type="button"
              className={`rail-item${activeView === item.view ? " is-active" : ""}${item.urgent ? " is-urgent" : ""}`}
              aria-current={activeView === item.view ? "page" : undefined}
              onClick={() => navigateToView(item.view)} title={item.label}>
              <span className="rail-icon" aria-hidden="true">{item.icon}</span>
              <span className="rail-label">{item.short}</span>
            </button>
          ))}
        </nav>
        <div className="rail-bottom">
          <button className="rail-utility" type="button" onClick={() => { const next = language === "en" ? "ml" : "en"; setLanguage(next); localStorage.setItem("kaavalal_language", next); }} aria-label="Change language" title="Change language">
            <span aria-hidden="true">文</span><span className="rail-label">{language === "en" ? "മലയാളം" : "English"}</span>
          </button>
          {isSignedIn && <button className="rail-utility" type="button" onClick={signOut} aria-label="Sign out" title="Sign out"><span aria-hidden="true">↪</span><span className="rail-label">{language === "ml" ? "പുറത്തുകടക്കുക" : "Sign out"}</span></button>}
        </div>
      </aside>
      <header className="navbar command-topbar">
        <div className="command-context">
          <span className="command-kicker">{language === "ml" ? "കേരള ദുരന്ത സേവനങ്ങൾ" : "KERALA · CITIZEN SERVICES"}</span>
          <h1>{moduleTitle}</h1>
        </div>
        <div className="command-tools">
          <div className={`system-status ${apiClass}`} role="status"><span className="status-dot" aria-hidden="true" />{apiLabel}</div>
          <button className="command-language" onClick={() => { const next = language === "en" ? "ml" : "en"; setLanguage(next); localStorage.setItem("kaavalal_language", next); }} aria-label="Change language">{language === "en" ? "മലയാളം" : "English"}</button>
          {isSignedIn && <button className="command-signout" onClick={signOut}>{language === "ml" ? "പുറത്തുകടക്കുക" : "Sign out"}</button>}
        </div>
      </header>
      <OfflineSync language={language} />
      {activeView !== "citizen" && <nav className="module-breadcrumb" aria-label="Breadcrumb"><button type="button" onClick={() => navigateToView("citizen")}>{t("Citizen Portal", language)}</button><span aria-hidden="true">›</span><span>{({ dashboard: t("Disaster map", language), sos: "SOS", help: t("Report an incident", language), shelter: t("Shelters", language), alerts: t("Disaster alerts", language) })[activeView] || t("Citizen Services", language)}</span></nav>}

      {activeView === "dashboard" ? <div className="dashboard-module-view">
        <div className="dashboard-map-heading">
          <div><span>KERALA · HAZARD MONITORING</span><h1>{language === "ml" ? "ദുരന്ത ഭൂപടം" : "Disaster Map"}</h1></div>
          <p>{language === "ml" ? "തത്സമയ കാലാവസ്ഥയും ജില്ലാതല അപകടസാധ്യതാ വിവരങ്ങളും" : "Live weather and district preparedness overview"}</p>
        </div>
        <DashboardAlertBroadcast language={language} onViewAlerts={() => navigateToView("alerts")} />
        <main className="dashboard">
        {/* DISTRICT LIST */}
        <aside className="district-sidebar" aria-label="Districts">
          <div className="sidebar-header">
            <h2>Districts</h2>
            <span className="count-chip">{filteredDistricts.length}</span>
          </div>

          <label className="district-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              placeholder="Search districts"
              aria-label="Search districts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>

          <p className="sidebar-caption" role={riskMapLoading ? "status" : undefined}>{riskMapLoading ? "Loading live weather and model scenarios…" : "Preparedness index: 60% updated model proxy score + 40% historical susceptibility where available. Not a disaster chance or official warning."}</p>

          <div className="map-layer-controls">
            <span>Hazard layer</span>
            <div className="segmented" role="group" aria-label="Map layer">
              {hazardLayers.map((layer) => (
                <button
                  className={`segment${selectedLayer === layer.name ? " active" : ""}`}
                  key={layer.name}
                  type="button"
                  aria-pressed={selectedLayer === layer.name}
                  onClick={() => setSelectedLayer(layer.name)}
                  title={layer.description}
                >
                  {layer.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="switch"
              role="switch"
              aria-checked={showConstituencies}
              onClick={() => setShowConstituencies(!showConstituencies)}
              title="Show or hide assembly constituency pins"
            >
              <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
              Constituency pins
            </button>
            <button
              type="button"
              className="switch"
              role="switch"
              aria-checked={showShelters}
              onClick={() => setShowShelters(!showShelters)}
              title="Show or hide shelter and rescue-centre pins"
            >
              <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
              Rescue-centre pins
            </button>
          </div>

          <div className="district-list">
            {filteredDistricts.map((district) => {
              const isSelected =
                selectedDistrict &&
                selectedDistrict !== "ALL" &&
                (selectedDistrict.id === district.id ||
                  normalizeDistrictName(selectedDistrict.name) ===
                    normalizeDistrictName(district.name));
              const score = getDistrictLayerScore(district.name, selectedLayer, riskByDistrict);
              const band = getRiskBand(score, selectedLayer);

              return (
                <button
                  className={`district-item${isSelected ? " selected" : ""}`}
                  key={district.id}
                  onClick={() => {
                    setSelectedDistrict(district);
                    setSelectedLac(null);
                  }}
                  type="button"
                  aria-current={isSelected ? "true" : undefined}
                >
                  <span className="risk-dot" style={{ background: band?.color || "#aebbb8" }} aria-hidden="true" />
                  <span className="district-name">{district.name}</span>
                  <span className="district-score" title={`${selectedLayer}: ${band?.label || "Unavailable"}`}>
                    {score == null ? "—" : `${score}/100`}
                  </span>
                </button>
              );
            })}

            {filteredDistricts.length === 0 && (
              <p className="list-empty">No district matches “{search}”.</p>
            )}
          </div>
        </aside>

        {/* MAP */}
        <section className="map-section">
          <div className="map-toolbar">
            <nav className="crumbs" aria-label="Map location">
              <button
                type="button"
                className={`crumb${isStateView ? " is-current" : ""}`}
                onClick={() => {
                  setSelectedDistrict("ALL");
                  setSelectedLac(null);
                }}
                title="Show all of Kerala"
              >
                Kerala
              </button>
              {!isStateView && (
                <>
                  <span className="crumb-sep"><Icon name="chevron" size={14} /></span>
                  <button
                    type="button"
                    className={`crumb${selectedLac ? "" : " is-current"}`}
                    onClick={() => setSelectedLac(null)}
                  >
                    {selectedDistrict?.name}
                  </button>
                </>
              )}
              {selectedLac && (
                <>
                  <span className="crumb-sep"><Icon name="chevron" size={14} /></span>
                  <span className="crumb is-current">{selectedLac.name}</span>
                </>
              )}
            </nav>

          </div>

          <div className="map-container">
            <KeralaMap
              selectedDistrict={selectedDistrict}
              onSelectDistrict={(dist) => {
                setSelectedDistrict(dist);
                setSelectedLac(null);
              }}
              selectedLac={selectedLac}
              onSelectLac={(lac) => setSelectedLac(lac)}
              districts={districts}
              selectedLayer={selectedLayer}
              riskByDistrict={riskByDistrict}
              riskMapLoading={riskMapLoading}
              showConstituencies={showConstituencies}
              showShelters={showShelters}
              lacs={lacs}
              shelters={shelters}
            />
          </div>
        </section>

        {/* DETAIL PANEL */}
        <aside className="information-panel" aria-label="Details">
          <div className="panel-scroll">
            <div className="panel-header">
              <div className="panel-header-top">
                <span className="panel-label">{panelLabel}</span>
                {selectedLac && (
                  <button
                    type="button"
                    className="panel-back-btn"
                    onClick={() => setSelectedLac(null)}
                  >
                    <Icon name="back" size={13} /> {selectedDistrict?.name}
                  </button>
                )}
              </div>

              <h2>{panelTitle}</h2>

              {!isStateView && (
                <div className="panel-submeta">
                  <span className="meta-tag">
                    {selectedLac ? `${selectedDistrict?.name || "District"} LAC` : location?.coastal_status || "INLAND"}
                  </span>
                  {selectedLac?.administrative_code && (
                    <span className="meta-text">Code {selectedLac.administrative_code}</span>
                  )}
                  {selectedLac?.latitude != null && (
                    <span className="meta-text">
                      {Number(selectedLac.latitude).toFixed(2)}°N, {Number(selectedLac.longitude).toFixed(2)}°E
                    </span>
                  )}
                </div>
              )}
            </div>

            {isStateView ? (
              <div className="panel-empty">
                <span className="panel-empty-icon"><Icon name="pointer" size={22} /></span>
                <h3>Pick a district</h3>
                <p>
                  Select a district on the map or from the list to see its current weather,
                  risk scores and population exposure.
                </p>
              </div>
            ) : (
              <>
                {selectedLac && (
                  <p className="panel-note">
                    Live weather is fetched for this LAC’s coordinates. Risk, population and terrain figures remain at {selectedDistrict?.name} district level.
                  </p>
                )}

                <div className="lac-picker">
                  <div className="lac-picker-head">
                    <label htmlFor="lac-select">Constituencies</label>
                    <span className="count-chip">{lacs.length}</span>
                  </div>
                  <select id="lac-select" value={lacValue} onChange={handleLacChange}>
                    <option value="">All constituencies ({lacs.length})</option>
                    {lacs.map((lac) => (
                      <option
                        key={lac.administrative_code || lac.id}
                        value={lac.administrative_code || lac.code || lac.id}
                      >
                        {lac.name} ({lac.administrative_code || lac.code || "--"})
                      </option>
                    ))}
                  </select>
                </div>

                <section className="panel-section">
                  <div className="section-title">
                    <h3>Current atmospheric conditions</h3>
                    {liveWeather?.time && <span className="live-chip">Live</span>}
                  </div>
                  {weather?.weather_condition && <div className="weather-condition"><span className="weather-condition-icon" aria-hidden="true">{weatherGlyph(weather.weather_code)}</span><strong>{weather.weather_condition}</strong></div>}
                  <p className="section-subtitle weather-source">{lacWeatherLoading ? "Loading current weather…" : liveWeather?.time ? `${liveWeather.source || "Open-Meteo"} observation · ${formatObservationTime(liveWeather.time)}` : selectedLac ? "LAC weather is currently unavailable" : weather?.recorded_at ? `Observation · ${formatObservationTime(weather.recorded_at)}` : "Current readings from Open-Meteo"}</p>

                  {!loading && !lacWeatherLoading && !hasReadings && (
                    <p className="panel-note is-inline">
                      {selectedLac ? "No live weather readings are available for this LAC right now. Refresh to try again." : "No live readings for this district. Check the API connection, then refresh."}
                    </p>
                  )}

                  <div className="tile-grid">
                    {readings.map((r) => {
                      const empty = r.value === null || r.value === undefined || r.value === "";
                      return (
                        <div className={`tile${empty ? " is-empty" : ""}`} key={r.label}>
                          <span className="tile-label">
                            <Icon name={r.icon} size={14} /> {r.label}
                          </span>
                          {(lacWeatherLoading || loading) && !hasReadings ? (
                            <span className="skeleton" />
                          ) : (
                            <strong className="tile-value">
                              {empty ? "—" : formatWeatherValue(r.value, r.digits)}
                              {!empty && <small>{r.unit}</small>}
                            </strong>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="panel-section">
                  <div className="section-title">
                    <h3>{selectedLac ? "District hazard preparedness index" : "Hazard preparedness index"}</h3>
                    <span className="section-subtitle">{hasValidatedModelRisk ? `Model output · ${risk.model_provenance}` : isExperimentalRisk ? `Experimental index · ${risk.uncertainty?.confidence || "LOW"} confidence` : "Live index unavailable"}</span>
                  </div>
                  <div className="meter-list">
                    <RiskMeter label="Overall preparedness index" value={risk?.preparedness_index?.score ?? (hasValidatedModelRisk ? risk?.composite_score : null)} featured suffix={riskSuffix} />
                    <RiskMeter label="Flood preparedness index" value={risk?.hazards?.flood?.score ?? null} suffix={riskSuffix} />
                    <RiskMeter label="Landslide preparedness index" value={risk?.hazards?.landslide?.score ?? null} suffix={riskSuffix} />
                    <RiskMeter label="Drought preparedness index" value={risk?.hazards?.drought?.score ?? null} suffix={riskSuffix} />
                  </div>
                  {isExperimentalRisk && (
                    <>
                      <p className="sidebar-caption" role="note">
                        Experimental preparedness index out of 100, not a chance of disaster. It blends the updated model proxy score (60%) with static historical susceptibility (40%) when that source has a district value. Proxy model targets and reference profiles are not verified disaster observations or forecast probabilities.
                      </p>
                      <details className="scenario-breakdown">
                        <summary>View scenario breakdown</summary>
                        <p>The updated hazard regressors score lower, baseline, and upper rainfall-sensitivity cases using live Open-Meteo inputs and constituency reference profiles. Scores target proxy or susceptibility values from the training files, not confirmed future disaster outcomes.</p>
                        {Object.entries(risk?.preparedness_index?.hazards || {}).map(([hazard, result]) => (
                          <div className="scenario-row" key={hazard}>
                            <strong>{hazard[0].toUpperCase() + hazard.slice(1)}</strong>
                            {hazard === "drought" && <span>Uses recent rainfall windows, temperature, humidity, evapotranspiration, soil moisture, and district reference fields.</span>}
                            <span>Combined preparedness index: {result.score == null ? "Unavailable" : `${result.score}/100`}</span>
                            <span>Updated model proxy score (60%): {result.weather_scenario_score == null ? "Unavailable" : `${result.weather_scenario_score}/100`}</span>
                            {result.model_proxy && <small>Model target: {result.model_proxy.target_column} · averaged across {result.model_proxy.profile_count} constituency profiles · weather input coverage {result.model_proxy.input_coverage_score}% (not accuracy)</small>}
                            {result.model_proxy?.training_mean_imputed_fields?.length > 0 && <small>{result.model_proxy.training_mean_imputed_fields.length} model inputs used training-average imputation.</small>}
                            {result.model_proxy?.warning && <small>{result.model_proxy.warning}</small>}
                            <span>Historical susceptibility (40%): {result.historical_susceptibility?.score == null ? "Unavailable; model score shown without this blend" : `${result.historical_susceptibility.score}/100 · ${result.historical_susceptibility.quality} source quality`}</span>
                            {result.historical_susceptibility?.basis && <small>{result.historical_susceptibility.basis}</small>}
                            <span>Model baseline component: {result.weather_component == null ? "Unavailable" : `${result.weather_component}/100`}</span>
                            <span>Recent weather context: {result.antecedent_weather_component == null ? "Unavailable" : `${result.antecedent_weather_component}/100`}</span>
                            <small>Historical reference: {result.historical_anchor?.scope || "not available"}; {result.historical_anchor?.sample_count ?? 0} rows · {result.historical_anchor?.source_quality || "unknown source quality"}</small>
                            {result.component_breakdown?.map((component) => (
                              <span key={component.label}>{component.label}: {component.score == null ? "Unavailable" : `${component.score}/100`} · {component.weight}</span>
                            ))}
                            {result.reasons?.map((reason, index) => <small key={`${hazard}-reason-${index}`}>{reason}</small>)}
                            {result.input_parameters?.length > 0 && (
                              <details className="scenario-raw-inputs">
                                <summary>Show input values and sources</summary>
                                {result.input_parameters.map((parameter) => (
                                  <div className="scenario-input" key={parameter.label}>
                                    <span>{parameter.label}</span>
                                    <strong>{parameter.value == null ? "Unavailable" : `${Number(parameter.value).toFixed(1)} ${parameter.unit}`}</strong>
                                    <small>{parameter.source}</small>
                                  </div>
                                ))}
                              </details>
                            )}
                            <div className="scenario-values">
                              {(result.scenarios || []).map((scenario) => (
                                <span key={scenario.name}>
                                  {scenario.name} ({Math.round((scenario.precipitation_factor || 1) * 100)}%): {scenario.index == null ? "—" : `${scenario.index}/100`} ({scenario.historical_susceptibility_index == null
                                    ? "model-only; historical data unavailable"
                                    : `model ${scenario.weather_index ?? "—"} × 60% + history ${scenario.historical_susceptibility_index} × 40%`})
                                </span>
                              ))}
                            </div>
                            {Object.entries(result.historical_reference || {}).map(([field, quantiles]) => quantiles && (
                              <small key={field}>{field.replaceAll("_", " ")}: P50 {quantiles.p50} mm · P90 {quantiles.p90} mm</small>
                            ))}
                            {result.data_gaps?.length > 0 && <small>{result.data_gaps.join("; ")}</small>}
                          </div>
                        ))}
                        <small>Weather updated: {risk?.metadata?.weather_updated_at ? new Date(risk.metadata.weather_updated_at).toLocaleString() : "unknown"}</small>
                      </details>
                    </>
                  )}
                </section>

                <section className="panel-section">
                  <div className="section-title">
                    <h3>{selectedLac ? `${selectedDistrict?.name} district Census 2011 and terrain` : "Census 2011 population and terrain"}</h3>
                  </div>
                  <div className="tile-grid">
                    <div className="tile">
                      <span className="tile-label">Population</span>
                      <strong className="tile-value">
                        {location?.population != null
                          ? location.population.toLocaleString("en-IN")
                          : "—"}
                      </strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">Density</span>
                      <strong className="tile-value">
                        {location?.population_density ?? "—"}
                        <small> /km²</small>
                      </strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">Male population</span>
                      <strong className="tile-value">{location?.male_population?.toLocaleString("en-IN") ?? "—"}</strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">Female population</span>
                      <strong className="tile-value">{location?.female_population?.toLocaleString("en-IN") ?? "—"}</strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">Sex ratio (F/1,000 M)</span>
                      <strong className="tile-value">{location?.sex_ratio ?? "—"}</strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">Literacy</span>
                      <strong className="tile-value">
                        {location?.literacy_rate ?? "—"}
                        <small>%</small>
                      </strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">{selectedLac ? "Point elevation" : "Elevation"}</span>
                      <strong className="tile-value">
                        {location?.elevation_m ?? "—"}
                        <small> m</small>
                      </strong>
                    </div>
                    <div className="tile">
                      <span className="tile-label">Area</span>
                      <strong className="tile-value">
                        {location?.area_sq_km ?? "—"}
                        <small> km²</small>
                      </strong>
                    </div>
                  </div>
                  {selectedLac && (
                    <p className="panel-note is-inline">
                      Population and density are Census 2011 district totals for {selectedDistrict?.name}, shown as context for {selectedLac.name}. Point elevation is estimated at the constituency coordinates from the Copernicus GLO-90 terrain model via Open-Meteo; it is not the constituency-wide average. Census 2011 does not publish Assembly Constituency totals directly; a verified census-unit-to-constituency crosswalk is still needed. Area is a district profile value, not a Census field.
                    </p>
                  )}
                  {!selectedLac && (
                    <p className="panel-note is-inline">
                      Population, density, sex ratio and literacy are Census of India 2011 district figures. Elevation and area are district profile values, not Census fields.
                    </p>
                  )}
                </section>
              </>
            )}
          </div>

          {!isStateView && (
            <div className="panel-footer-action">
              <button
                className="explore-button"
                type="button"
                disabled={loading}
                onClick={() => setRefreshKey((k) => k + 1)}
              >
                <span className={loading ? "is-spinning" : undefined}>
                  <Icon name="refresh" size={15} />
                </span>
                {loading ? "Refreshing…" : "Refresh readings"}
              </button>
            </div>
          )}
        </aside>
      </main></div> : <div className={`citizen-view ${activeView === "citizen" ? "citizen-home-view" : ""}`}>
        {activeView === "citizen" && <CitizenPortal selectedLac={selectedLac} selectedDistrict={selectedDistrict} language={language} onNavigate={navigateToView} />}
        {activeView === "alerts" && <CitizenAlerts language={language} />}
        {(activeView === "help" || activeView === "sos") && <SeekHelp mode={activeView} language={language} defaultLac={selectedLac} />}
        {activeView === "shelter" && <ShelterRequests shelters={shelters} language={language} />}
      </div>}

      {activeView === "dashboard" && <footer className="footer">
        <span>Some values are sample data and are not official measurements.</span>
        <span>Basemap: Esri World Light Gray</span>
      </footer>}
      <ChatWidget district={selectedDistrict?.name || null} page={activeView} language={language} />
    </div>
  );
}

export default App;

function OfflineSync({ language = "en" }) {
  const [offline, setOffline] = useState(!navigator.onLine);
  const [pending, setPending] = useState(0);
  const [synced, setSynced] = useState(0);
  async function refresh() { try { setPending((await listOfflineRequests()).length); } catch { setPending(0); } }
  async function sync() {
    setOffline(!navigator.onLine);
    try { const result = await flushOfflineRequests(); setPending(result.pending ?? (await listOfflineRequests()).length); if (result.synced) setSynced(result.synced); }
    catch { refresh(); }
  }
  useEffect(() => {
    const onOnline = () => { setOffline(false); sync(); };
    const onOffline = () => setOffline(true);
    const onOutbox = event => { refresh(); if (event.detail?.synced) setSynced(event.detail.synced); if (event.detail?.queued && navigator.onLine) sync(); };
    window.addEventListener("online", onOnline); window.addEventListener("offline", onOffline); window.addEventListener("kaavalal-outbox-changed", onOutbox);
    refresh(); if (navigator.onLine) sync();
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); window.removeEventListener("kaavalal-outbox-changed", onOutbox); };
  }, []);
  if (!offline && pending === 0 && synced === 0) return null;
  return <div className={`citizen-offline-banner ${offline ? "offline" : ""}`} role="status"><span>{offline ? (language === "ml" ? "ഓഫ്‌ലൈൻ മോഡ്" : "Offline mode") : pending ? `${pending} request${pending===1?"":"s"} waiting to sync` : `${synced} request${synced===1?"":"s"} synced successfully`}</span>{offline&&<small>{t("Waiting for connection. Request will sync when online.",language)}</small>}{navigator.onLine&&pending>0&&<button onClick={sync}>{language === "ml" ? "ഇപ്പോൾ സിങ്ക് ചെയ്യുക" : "Sync now"}</button>}</div>;
}
