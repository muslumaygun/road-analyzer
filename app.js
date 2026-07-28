// -------------------------------------------------------------
// ROAD ANALYZER - MAIN JAVASCRIPT APPLICATION
// -------------------------------------------------------------

const CONFIG = {
    DEFAULT_COORDS: {
        istanbul: { lat: 41.0082, lng: 28.9784, zoom: 13 },
        ankara: { lat: 39.9334, lng: 32.8597, zoom: 13 },
        izmir: { lat: 38.4192, lng: 27.1287, zoom: 13 },
        san_francisco: { lat: 37.7749, lng: -122.4194, zoom: 14 }
    },
    SLOPE_LIMITS: {
        FLAT: 3,      // < 3%
        MODERATE: 6,  // 3% - 6%
        STEEP: 10,    // 6% - 10%
    },
    HIGHWAY_WIDTHS: {
        motorway: { width: 12.0, lanes: 4, label: "Otoyol" },
        motorway_link: { width: 6.0, lanes: 1, label: "Otoyol Bağlantısı" },
        trunk: { width: 10.0, lanes: 3, label: "Şehirlerarası Yol (Trunk)" },
        trunk_link: { width: 6.0, lanes: 1, label: "Yol Bağlantısı" },
        primary: { width: 8.5, lanes: 2, label: "Ana Yol (Birincil)" },
        primary_link: { width: 5.5, lanes: 1, label: "Ana Yol Bağlantısı" },
        secondary: { width: 7.5, lanes: 2, label: "İkincil Yol" },
        secondary_link: { width: 5.0, lanes: 1, label: "İkincil Yol Bağlantısı" },
        tertiary: { width: 6.5, lanes: 2, label: "Üçüncül Yol" },
        tertiary_link: { width: 5.0, lanes: 1, label: "Üçüncül Yol Bağlantısı" },
        residential: { width: 5.5, lanes: 2, label: "Sokak / Mahalle Yolu" },
        living_street: { width: 4.5, lanes: 1, label: "Yaşam Alanı Sokağı" },
        service: { width: 4.0, lanes: 1, label: "Servis Yolu" },
        unclassified: { width: 5.0, lanes: 1, label: "Sınıflandırılmamış Yol" },
        track: { width: 3.0, lanes: 1, label: "Arazi / Tarla Yolu" },
        path: { width: 2.0, lanes: 1, label: "Patika / Geçiş Yolu" },
        footway: { width: 2.0, lanes: 1, label: "Yaya Yolu" },
        cycleway: { width: 2.2, lanes: 1, label: "Bisiklet Yolu" },
        pedestrian: { width: 4.0, lanes: 1, label: "Yaya Bölgesi" }
    }
};

const ACCESSIBILITY_PROFILE_STORAGE_KEYS = {
    id: 'ra_accessibility_profile_id',
    custom: 'ra_custom_accessibility_profile'
};

const ACCESSIBILITY_STATUS_LABELS = {
    pass: 'Geçer',
    risk: 'Riskli',
    fail: 'Geçmez',
    unknown: 'Yetersiz Veri'
};

const ACCESSIBILITY_STATUS_ICONS = {
    pass: 'check-circle-2',
    risk: 'alert-triangle',
    fail: 'x-circle',
    unknown: 'help-circle'
};

const WIDTH_CONFIDENCE_LABELS = {
    measured: 'OSM genişlik etiketi',
    estimated: 'Tahmini genişlik',
    unknown: 'Genişlik verisi yok'
};

const NARROW_ROAD_WIDTH_SOURCE_LABELS = {
    osm_width_tag: 'OSM genişlik etiketi',
    lanes: 'Şerit sayısından tahmin',
    highway_class: 'Yol sınıfından tahmin',
    unknown: 'Genişlik verisi yok'
};

const NARROW_ROAD_STATUS_COLORS = {
    fail: '#f87171',
    risk: '#fbbf24',
    unknown: '#9ca3af'
};

const appState = {
    provider: 'osm', // 'osm' or 'google'
    googleApiKey: '',
    mode: 'click', // 'click' or 'route'
    transportMode: 'driving', // 'driving', 'foot', 'bicycle', or 'transit'
    defaultLoc: 'istanbul',
    
    // API State
    map: null,
    googleMapInstance: null,
    leafletMapInstance: null,
    
    // Markers & Lines
    routeStart: null, // {lat, lng, name}
    routeEnd: null,   // {lat, lng, name}
    pickingLocation: null, // 'start', 'end' or null
    
    mapMarkers: [],
    mapPolylines: [], // Segments colored by slope
    rawRouteLine: null, // Invisible layer or simple path overlay
    
    // Chart
    elevationChart: null,
    chartHoverMarker: null,
    narrowRoadInfoWindow: null,
    
    // Calculated Routes
    routesData: [],
    selectedRouteIndex: 0,
    narrowRoadsData: [],
    
    // Active selection metadata
    selectedRoadInfo: null,

    // Accessibility profile state
    activeAccessibilityProfileId: 'caravan',
    customAccessibilityProfile: null
};

const NOMINATIM_CACHE_TTL_MS = 60 * 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1000;
const nominatimClient = createNominatimRequestManager({
    cacheTtlMs: NOMINATIM_CACHE_TTL_MS,
    minIntervalMs: NOMINATIM_MIN_INTERVAL_MS
});

// -------------------------------------------------------------
// OVERPASS UTILITY WITH RETRIES & FAILOVER
// -------------------------------------------------------------
const OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.nchc.org.tw/api/interpreter"
];

async function fetchFromOverpass(query) {
    let lastError = null;
    
    for (const endpoint of OVERPASS_ENDPOINTS) {
        try {
            const url = `${endpoint}?data=${encodeURIComponent(query)}`;
            const res = await fetch(url);
            
            if (!res.ok) {
                throw new Error(`HTTP Error ${res.status}`);
            }
            
            const contentType = res.headers.get("content-type") || "";
            if (!contentType.includes("json")) {
                throw new Error("Response content-type is not JSON");
            }
            
            const data = await res.json();
            return data;
        } catch (err) {
            console.warn(`Overpass endpoint failed (${endpoint}):`, err.message);
            lastError = err;
        }
    }
    
    throw new Error(lastError ? lastError.message : "Tüm Overpass sunucuları başarısız oldu.");
}

// -------------------------------------------------------------
// LIFE CYCLE & INITIALIZATION
// -------------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    initUI();
    initMap();
    lucide.createIcons();
});

function getStorageValue(key) {
    try {
        return localStorage.getItem(key);
    } catch (error) {
        return null;
    }
}

function setStorageValue(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (error) {
        return false;
    }
}

function removeStorageValue(key) {
    try {
        localStorage.removeItem(key);
    } catch (error) {
        // Storage may be disabled; the app can still run with in-memory state.
    }
}

// Load settings from localStorage
function loadSettings() {
    let savedProvider = getStorageValue('ra_provider');
    // Migrate old 'osm' value to 'osm_standard' to ensure immediate loading
    if (savedProvider === 'osm' || !savedProvider) {
        savedProvider = 'osm_standard';
        setStorageValue('ra_provider', 'osm_standard');
    }
    appState.provider = savedProvider;
    appState.googleApiKey = getStorageValue('ra_google_api_key') || '';
    appState.defaultLoc = getStorageValue('ra_default_loc') || 'istanbul';
    loadAccessibilitySettings();
    
    // Update forms
    document.getElementById('provider-select').value = appState.provider;
    document.getElementById('google-api-key').value = appState.googleApiKey;
    document.getElementById('default-zoom-loc').value = appState.defaultLoc;
    
    toggleGoogleKeyInput();
}

function saveSettings(e) {
    if (e) e.preventDefault();
    
    const provider = document.getElementById('provider-select').value;
    const key = document.getElementById('google-api-key').value.trim();
    const defLoc = document.getElementById('default-zoom-loc').value;
    
    setStorageValue('ra_provider', provider);
    setStorageValue('ra_google_api_key', key);
    setStorageValue('ra_default_loc', defLoc);
    
    // Reload page to apply new settings and reload maps
    window.location.reload();
}

function loadAccessibilitySettings() {
    const validProfileIds = [...Object.keys(ACCESSIBILITY_PROFILES), 'custom'];
    const storedId = parseAccessibilityProfileId(
        getStorageValue(ACCESSIBILITY_PROFILE_STORAGE_KEYS.id),
        validProfileIds,
        'caravan'
    );
    const storedCustom = parseAccessibilityProfileJson(
        getStorageValue(ACCESSIBILITY_PROFILE_STORAGE_KEYS.custom)
    );

    appState.activeAccessibilityProfileId = storedId;
    appState.customAccessibilityProfile = getAccessibilityProfile('custom', storedCustom);
}

function getActiveAccessibilityProfile() {
    return getAccessibilityProfile(
        appState.activeAccessibilityProfileId,
        appState.customAccessibilityProfile
    );
}

function saveActiveAccessibilityProfile(profileId) {
    appState.activeAccessibilityProfileId = parseAccessibilityProfileId(
        profileId,
        [...Object.keys(ACCESSIBILITY_PROFILES), 'custom'],
        'caravan'
    );
    setStorageValue(
        ACCESSIBILITY_PROFILE_STORAGE_KEYS.id,
        appState.activeAccessibilityProfileId
    );
}

function toggleGoogleKeyInput() {
    const provider = document.getElementById('provider-select').value;
    const keyGroup = document.getElementById('google-key-group');
    if (provider === 'google') {
        keyGroup.style.display = 'block';
    } else {
        keyGroup.style.display = 'none';
    }
}

function formatProfileNumber(value) {
    return Number(value).toFixed(1).replace('.', ',');
}

function getWidthConfidenceLabel(widthConfidence) {
    return WIDTH_CONFIDENCE_LABELS[widthConfidence] || WIDTH_CONFIDENCE_LABELS.unknown;
}

function getAccessibilityStatusClass(status) {
    return `accessibility-status-${status}`;
}

function setupAccessibilityProfileUI() {
    const profileSelect = document.getElementById('accessibility-profile-select');
    const saveCustomButton = document.getElementById('save-custom-profile-btn');
    if (!profileSelect || !saveCustomButton) return;

    profileSelect.addEventListener('change', () => {
        const selectedId = profileSelect.value;
        saveActiveAccessibilityProfile(selectedId);
        updateAccessibilityProfileUI();
        refreshAccessibilityAssessments();
    });

    saveCustomButton.addEventListener('click', saveCustomAccessibilityProfile);
    updateAccessibilityProfileUI();
}

function updateAccessibilityProfileUI(message = '', messageType = '') {
    const profileSelect = document.getElementById('accessibility-profile-select');
    const profileName = document.getElementById('active-profile-name');
    const profileMetrics = document.getElementById('accessibility-profile-metrics');
    const customEditor = document.getElementById('custom-profile-editor');
    const customName = document.getElementById('custom-profile-name');
    const customWidth = document.getElementById('custom-profile-width');
    const customSlope = document.getElementById('custom-profile-slope');
    const editorMessage = document.getElementById('custom-profile-message');
    if (!profileSelect || !profileName || !profileMetrics || !customEditor) return;

    const profile = getActiveAccessibilityProfile();
    profileSelect.value = appState.activeAccessibilityProfileId;
    profileName.textContent = profile.name;
    profileMetrics.textContent = `Min. genişlik: ${formatProfileNumber(profile.requiredWidth)} m · Maks. eğim: %${formatProfileNumber(profile.maxSlope)}`;
    customEditor.style.display = appState.activeAccessibilityProfileId === 'custom' ? 'grid' : 'none';

    if (customName && appState.customAccessibilityProfile) customName.value = appState.customAccessibilityProfile.name;
    if (customWidth && appState.customAccessibilityProfile) customWidth.value = appState.customAccessibilityProfile.requiredWidth;
    if (customSlope && appState.customAccessibilityProfile) customSlope.value = appState.customAccessibilityProfile.maxSlope;

    if (editorMessage) {
        editorMessage.textContent = message;
        editorMessage.className = `profile-editor-message ${messageType}`.trim();
    }
}

function saveCustomAccessibilityProfile() {
    const nameInput = document.getElementById('custom-profile-name');
    const widthInput = document.getElementById('custom-profile-width');
    const slopeInput = document.getElementById('custom-profile-slope');
    if (!nameInput || !widthInput || !slopeInput) return;

    const current = appState.customAccessibilityProfile || getAccessibilityProfile('custom');
    const candidate = {
        ...current,
        id: 'custom',
        name: nameInput.value.trim() || 'Özel Profil',
        requiredWidth: Number(widthInput.value),
        maxSlope: Number(slopeInput.value)
    };

    if (!validateAccessibilityProfile(candidate)) {
        updateAccessibilityProfileUI(
            'Genişlik 0’dan büyük, eğim 0’dan büyük ve gerçekçi olmalıdır.',
            'error'
        );
        return;
    }

    appState.customAccessibilityProfile = candidate;
    const serialized = serializeAccessibilityProfile(candidate);
    if (serialized) setStorageValue(ACCESSIBILITY_PROFILE_STORAGE_KEYS.custom, serialized);
    saveActiveAccessibilityProfile('custom');
    updateAccessibilityProfileUI('Özel profil kaydedildi.', 'success');
    refreshAccessibilityAssessments();
}

function refreshAccessibilityAssessments() {
    const target = getAccessibilityRefreshTarget({
        mode: appState.mode,
        hasSelectedRoad: Boolean(appState.selectedRoadInfo && Array.isArray(appState.selectedRoadInfo.segments)),
        hasRoutes: appState.routesData.length > 0,
        hasRouteStart: Boolean(appState.routeStart),
        hasRouteEnd: Boolean(appState.routeEnd),
        hasNarrowRoads: appState.narrowRoadsData.length > 0
    });

    if (target === 'road') {
        const road = appState.selectedRoadInfo;
        displayStats(road.segments, {
            title: road.name,
            width: road.width,
            minWidth: road.width,
            maxWidth: road.width,
            lanes: road.lanes,
            widthConfidence: road.widthConfidence,
            slopeAvailable: road.slopeAvailable,
            highwayLabel: road.highwayLabel,
            surface: road.surface,
            maxspeed: road.maxspeed
        });
        return;
    }

    if (target === 'routes') {
        classifyAndLabelRoutes();
        const selectedRoute = appState.routesData[appState.selectedRouteIndex];
        if (!selectedRoute) return;
        displayStats(selectedRoute.segments, {
            title: selectedRoute.name,
            width: selectedRoute.avgWidth,
            minWidth: selectedRoute.minWidth,
            maxWidth: selectedRoute.maxWidth,
            lanes: Math.round(selectedRoute.avgWidth / 3.25),
            widthConfidence: selectedRoute.widthConfidence,
            slopeAvailable: selectedRoute.slopeAvailable,
            highwayLabel: 'Rota Alternatifi',
            surface: 'Asfalt / Karışık',
            maxspeed: 'Değişken'
        }, true);
        return;
    }

    if (target === 'narrowRoads') {
        renderNarrowRoadMapGraphics(appState.narrowRoadsData);
        renderNarrowRoadResults(appState.narrowRoadsData);
    }
}

// -------------------------------------------------------------
// MAP LOADER & SWITCHER
// -------------------------------------------------------------

function initMap() {
    const coords = CONFIG.DEFAULT_COORDS[appState.defaultLoc] || CONFIG.DEFAULT_COORDS.istanbul;
    
    if (appState.provider === 'google' && appState.googleApiKey) {
        // Load Google Maps dynamically
        loadGoogleMapsScript();
    } else {
        // Load Leaflet Map
        initLeafletMap(coords);
    }
}

function initLeafletMap(coords) {
    document.getElementById('map').innerHTML = ''; // Clear container
    
    const map = L.map('map', {
        zoomControl: false // Position zoom differently
    }).setView([coords.lat, coords.lng], coords.zoom);
    
    // Determine tile URL, attribution and options based on provider selection
    let tileUrl = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
    let attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
    let options = { maxZoom: 20, subdomains: 'abcd' };
    
    if (appState.provider === 'osm_standard') {
        tileUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
        attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
        options = { maxZoom: 19 };
    } else if (appState.provider === 'esri_street') {
        tileUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
        attribution = 'Tiles &copy; Esri &mdash; Source: Esri, DeLorme, NAVTEQ, USGS, Intermap, iPC, NRCAN, Esri Japan, METI, Esri China (Hong Kong), Esri (Thailand), TomTom, 2012';
        options = { maxZoom: 19 };
    } else if (appState.provider === 'esri_satellite') {
        tileUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
        attribution = 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community';
        options = { maxZoom: 19 };
    }
    
    const tileLayer = L.tileLayer(tileUrl, {
        attribution: attribution,
        ...options
    });
    
    let tileErrorCount = 0;
    tileLayer.on('tileerror', () => {
        tileErrorCount++;
        // If 5 tiles fail to load, automatically fall back to standard OSM tiles as backup
        if (tileErrorCount === 5 && appState.provider !== 'osm_standard') {
            console.warn("Harita katmanı yüklenemedi. Standart OpenStreetMap katmanına geçiliyor.");
            tileLayer.setUrl('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
        }
    });
    
    tileLayer.addTo(map);
    
    L.control.zoom({
        position: 'bottomright'
    }).addTo(map);
    
    map.on('click', handleMapClick);
    appState.map = map;
    appState.leafletMapInstance = map;
    
    // Size invalidation to fix grey/invisible map container on load
    setTimeout(() => {
        map.invalidateSize();
    }, 300);
    
    window.addEventListener('resize', () => {
        map.invalidateSize();
    });
}

function loadGoogleMapsScript() {
    if (window.google && window.google.maps) {
        initGoogleMap();
        return;
    }
    
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${appState.googleApiKey}&libraries=places,geometry&callback=initGoogleMap`;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
        alert('Google Maps yüklenemedi. API Anahtarınız hatalı veya süresi dolmuş olabilir. Ücretsiz moda geçiliyor.');
        appState.provider = 'osm';
        const coords = CONFIG.DEFAULT_COORDS[appState.defaultLoc] || CONFIG.DEFAULT_COORDS.istanbul;
        initLeafletMap(coords);
    };
    document.head.appendChild(script);
}

// Global callback for Google Maps API
window.initGoogleMap = function() {
    const coords = CONFIG.DEFAULT_COORDS[appState.defaultLoc] || CONFIG.DEFAULT_COORDS.istanbul;
    
    const mapOptions = {
        center: { lat: coords.lat, lng: coords.lng },
        zoom: coords.zoom,
        mapId: 'road_analyzer_map', // Premium customization map ID if available
        disableDefaultUI: true,
        zoomControl: true,
        zoomControlOptions: {
            position: google.maps.ControlPosition.RIGHT_BOTTOM
        },
        // Modern dark styles for Google Maps
        styles: [
            { "elementType": "geometry", "stylers": [{ "color": "#181a20" }] },
            { "elementType": "labels.text.stroke", "stylers": [{ "color": "#181a20" }, { "weight": 2 }] },
            { "elementType": "labels.text.fill", "stylers": [{ "color": "#8c93a0" }] },
            { "featureType": "administrative", "elementType": "geometry", "stylers": [{ "color": "#303642" }] },
            { "featureType": "administrative.country", "elementType": "labels.text.fill", "stylers": [{ "color": "#c4cbd4" }] },
            { "featureType": "administrative.land_parcel", "stylers": [{ "visibility": "off" }] },
            { "featureType": "landscape.man_made", "elementType": "geometry", "stylers": [{ "color": "#1e222b" }] },
            { "featureType": "landscape.natural", "elementType": "geometry", "stylers": [{ "color": "#14161d" }] },
            { "featureType": "poi", "elementType": "geometry", "stylers": [{ "color": "#181a20" }] },
            { "featureType": "poi", "elementType": "labels.text.fill", "stylers": [{ "color": "#8c93a0" }] },
            { "featureType": "poi", "visibility": "off" },
            { "featureType": "road", "elementType": "geometry", "stylers": [{ "color": "#232936" }] },
            { "featureType": "road", "elementType": "geometry.stroke", "stylers": [{ "color": "#181a20" }, { "weight": 1.5 }] },
            { "featureType": "road", "elementType": "labels.text.fill", "stylers": [{ "color": "#8c93a0" }] },
            { "featureType": "road.highway", "elementType": "geometry", "stylers": [{ "color": "#2c3447" }] },
            { "featureType": "road.highway", "elementType": "geometry.stroke", "stylers": [{ "color": "#181a20" }] },
            { "featureType": "water", "elementType": "geometry", "stylers": [{ "color": "#0d1017" }] },
            { "featureType": "water", "elementType": "labels.text.fill", "stylers": [{ "color": "#4a5363" }] }
        ]
    };
    
    const map = new google.maps.Map(document.getElementById('map'), mapOptions);
    map.addListener('click', (e) => {
        handleMapClick({
            latlng: {
                lat: e.latLng.lat(),
                lng: e.latLng.lng()
            }
        });
    });
    
    appState.map = map;
    appState.googleMapInstance = map;
};

function createLucideIcon(iconName, className = '') {
    const icon = document.createElement('i');
    icon.dataset.lucide = iconName;
    if (className) icon.className = className;
    return icon;
}

function createSearchMessage(message, iconName = null) {
    const item = createSafeTextElement(document, 'div', '', 'search-item');
    if (iconName) {
        item.appendChild(createLucideIcon(iconName));
        item.appendChild(document.createTextNode(' '));
    }
    item.appendChild(document.createTextNode(message));
    return item;
}

function showSearchMessage(resultsPanel, message, iconName = null) {
    resultsPanel.replaceChildren(createSearchMessage(message, iconName));
    resultsPanel.style.display = 'block';
    if (window.lucide) window.lucide.createIcons();
}

function triggerGeocodingFromInput(input, resultsPanelId, selectCallback = null) {
    const query = input.value.trim();
    if (query.length < 3) {
        document.getElementById(resultsPanelId).style.display = 'none';
        return;
    }

    performGeocoding(query, resultsPanelId, selectCallback);
}

function fetchNominatimResults(query) {
    const normalizedQuery = normalizeGeocodingQuery(query);
    return nominatimClient.enqueueNominatimRequest(`search:${normalizedQuery}`, async () => {
        const response = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query.trim())}&limit=5&addressdetails=1`
        );
        if (!response.ok) throw new Error(`Nominatim HTTP Error ${response.status}`);

        const data = await response.json();
        if (!Array.isArray(data)) throw new Error('Nominatim response is not an array');

        return data.map(item => ({
            name: item.display_name,
            lat: parseFloat(item.lat),
            lng: parseFloat(item.lon)
        }));
    });
}

// -------------------------------------------------------------
// UI INTERACTIONS & NAVIGATION
// -------------------------------------------------------------

function initUI() {
    // Mode tabs
    const tabClick = document.getElementById('tab-click');
    const tabRoute = document.getElementById('tab-route');
    const tabNarrow = document.getElementById('tab-narrow');
    const clickInfo = document.getElementById('click-mode-info');
    const routePanel = document.getElementById('route-mode-panel');
    const narrowPanel = document.getElementById('narrow-mode-panel');

    setupAccessibilityProfileUI();
    
    tabClick.addEventListener('click', () => {
        tabClick.classList.add('active');
        tabRoute.classList.remove('active');
        tabNarrow.classList.remove('active');
        clickInfo.style.display = 'block';
        routePanel.style.display = 'none';
        narrowPanel.style.display = 'none';
        document.getElementById('route-controls-sticky').style.display = 'none';
        document.querySelector('.panel-content').scrollTop = 0;
        appState.mode = 'click';
        clearMapGraphics();
        hideStats();
        clearNarrowRoadsAnalysis();
    });
    
    tabRoute.addEventListener('click', () => {
        tabRoute.classList.add('active');
        tabClick.classList.remove('active');
        tabNarrow.classList.remove('active');
        clickInfo.style.display = 'none';
        routePanel.style.display = 'block';
        narrowPanel.style.display = 'none';
        document.getElementById('route-controls-sticky').style.display = 'block';
        document.querySelector('.panel-content').scrollTop = 0;
        appState.mode = 'route';
        appState.selectedRoadInfo = null;
        clearMapGraphics();
        hideStats();
        clearNarrowRoadsAnalysis();
    });

    tabNarrow.addEventListener('click', () => {
        tabNarrow.classList.add('active');
        tabClick.classList.remove('active');
        tabRoute.classList.remove('active');
        clickInfo.style.display = 'none';
        routePanel.style.display = 'none';
        narrowPanel.style.display = 'block';
        document.getElementById('route-controls-sticky').style.display = 'none';
        document.querySelector('.panel-content').scrollTop = 0;
        appState.mode = 'narrow';
        appState.selectedRoadInfo = null;
        clearMapGraphics();
        hideStats();
        clearNarrowRoadsAnalysis();
    });

    // Viewport narrow roads trigger
    document.getElementById('find-narrow-roads-btn').addEventListener('click', findNarrowRoadsInViewport);
    document.getElementById('clear-narrow-roads-btn').addEventListener('click', clearNarrowRoadsAnalysis);

    // Toggle Route Constraints Collapse
    const toggleConstraintsBtn = document.getElementById('toggle-constraints-btn');
    const constraintsBody = document.getElementById('constraints-body');
    const constraintsArrow = document.getElementById('constraints-arrow');
    
    toggleConstraintsBtn.addEventListener('click', () => {
        const isHidden = constraintsBody.style.display === 'none';
        constraintsBody.style.display = isHidden ? 'flex' : 'none';
        constraintsArrow.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
    });
    
    // Sliders change event
    const minWidthSlider = document.getElementById('constraint-min-width');
    const maxSlopeSlider = document.getElementById('constraint-max-slope');
    
    minWidthSlider.addEventListener('input', applyRouteConstraints);
    maxSlopeSlider.addEventListener('input', applyRouteConstraints);

    // Transport Mode Selection
    const transportBtns = document.querySelectorAll('.transport-btn');
    transportBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const selectedMode = btn.getAttribute('data-mode');
            
            // Handle OSRM limitation for transit
            if (selectedMode === 'transit' && appState.provider !== 'google') {
                alert("Toplu taşıma (Otobüs/Metro) rotaları yalnızca Google Haritalar API anahtarı ayarlandığında kullanılabilir. Yaya rotasına yönlendiriliyorsunuz.");
                
                // Set walking active instead
                transportBtns.forEach(b => {
                    if (b.getAttribute('data-mode') === 'foot') b.classList.add('active');
                    else b.classList.remove('active');
                });
                appState.transportMode = 'foot';
            } else {
                transportBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                appState.transportMode = selectedMode;
            }
            
            // Recalculate if both route points are present
            if (appState.routeStart && appState.routeEnd) {
                calculateRoutes();
            }
        });
    });
    
    // Settings modal triggers
    const settingsBtn = document.getElementById('settings-btn');
    const settingsModal = document.getElementById('settings-modal');
    const closeModal = document.getElementById('close-settings-modal-btn');
    
    settingsBtn.addEventListener('click', () => {
        settingsModal.style.display = 'flex';
    });
    
    closeModal.addEventListener('click', () => {
        settingsModal.style.display = 'none';
    });
    
    window.addEventListener('click', (e) => {
        if (e.target === settingsModal) {
            settingsModal.style.display = 'none';
        }
    });
    
    document.getElementById('provider-select').addEventListener('change', toggleGoogleKeyInput);
    document.getElementById('settings-form').addEventListener('submit', saveSettings);
    document.getElementById('reset-settings-btn').addEventListener('click', () => {
        removeStorageValue('ra_provider');
        removeStorageValue('ra_google_api_key');
        removeStorageValue('ra_default_loc');
        removeStorageValue(ACCESSIBILITY_PROFILE_STORAGE_KEYS.id);
        removeStorageValue(ACCESSIBILITY_PROFILE_STORAGE_KEYS.custom);
        window.location.reload();
    });
    
    // Toggle Password/API Key visibility
    const toggleKeyBtn = document.getElementById('toggle-api-key-btn');
    const keyInput = document.getElementById('google-api-key');
    toggleKeyBtn.addEventListener('click', () => {
        const type = keyInput.getAttribute('type') === 'password' ? 'text' : 'password';
        keyInput.setAttribute('type', type);
        const iconName = type === 'password' ? 'eye' : 'eye-off';
        toggleKeyBtn.replaceChildren(createLucideIcon(iconName));
        lucide.createIcons();
    });
    
    // Address Search Geocoding
    const searchInput = document.getElementById('address-search');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    const searchResults = document.getElementById('search-results');
    
    searchInput.addEventListener('input', () => {
        const query = searchInput.value.trim();
        if (query.length > 0) {
            clearSearchBtn.style.display = 'block';
        } else {
            clearSearchBtn.style.display = 'none';
            searchResults.style.display = 'none';
        }
    });

    searchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            triggerGeocodingFromInput(searchInput, 'search-results');
        }
    });
    
    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        clearSearchBtn.style.display = 'none';
        searchResults.style.display = 'none';
    });
    
    // Route Selection Pickers
    const pickStartBtn = document.getElementById('pick-start-btn');
    const pickEndBtn = document.getElementById('pick-end-btn');
    
    pickStartBtn.addEventListener('click', () => {
        if (appState.pickingLocation === 'start') {
            appState.pickingLocation = null;
            pickStartBtn.classList.remove('picking');
        } else {
            appState.pickingLocation = 'start';
            pickStartBtn.classList.add('picking');
            pickEndBtn.classList.remove('picking');
            searchInput.placeholder = "Haritada başlangıç noktasına tıklayın...";
        }
    });
    
    pickEndBtn.addEventListener('click', () => {
        if (appState.pickingLocation === 'end') {
            appState.pickingLocation = null;
            pickEndBtn.classList.remove('picking');
        } else {
            appState.pickingLocation = 'end';
            pickEndBtn.classList.add('picking');
            pickStartBtn.classList.remove('picking');
            searchInput.placeholder = "Haritada bitiş noktasına tıklayın...";
        }
    });
    
    document.getElementById('swap-route-btn').addEventListener('click', swapStartEnd);
    
    // Start Input Geocoding (explicitly triggered by Enter)
    const startInput = document.getElementById('route-start');
    const startSuggestions = document.getElementById('start-suggestions');
    
    startInput.addEventListener('input', () => {
        const query = startInput.value.trim();
        if (query.length === 0) {
            startSuggestions.style.display = 'none';
            return;
        }
    });

    startInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            triggerGeocodingFromInput(startInput, 'start-suggestions', (item) => {
                setRoutePoint('start', item.lat, item.lng, item.name);
                panToCoordinate(item.lat, item.lng, 15);
            });
        }
    });
    
    // End Input Geocoding (explicitly triggered by Enter)
    const endInput = document.getElementById('route-end');
    const endSuggestions = document.getElementById('end-suggestions');
    
    endInput.addEventListener('input', () => {
        const query = endInput.value.trim();
        if (query.length === 0) {
            endSuggestions.style.display = 'none';
            return;
        }
    });

    endInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            triggerGeocodingFromInput(endInput, 'end-suggestions', (item) => {
                setRoutePoint('end', item.lat, item.lng, item.name);
                panToCoordinate(item.lat, item.lng, 15);
            });
        }
    });
    
    // Hide suggestions on document click
    document.addEventListener('click', (e) => {
        if (e.target !== startInput) startSuggestions.style.display = 'none';
        if (e.target !== endInput) endSuggestions.style.display = 'none';
    });
    
    // Close Drawer Panels
    document.getElementById('close-sheet-btn').addEventListener('click', hideBottomSheet);
    document.getElementById('close-banner-btn').addEventListener('click', () => {
        document.getElementById('mobile-info-banner').style.display = 'none';
    });
    
    // GPS My Location
    document.getElementById('my-location-btn').addEventListener('click', goToMyLocation);
}

// -------------------------------------------------------------
// GEOCODING / SEARCH
// -------------------------------------------------------------

async function performGeocoding(query, resultsPanelId = 'search-results', selectCallback = null) {
    const resultsPanel = document.getElementById(resultsPanelId);
    const normalizedQuery = query.trim();
    if (normalizedQuery.length < 3) {
        showSearchMessage(resultsPanel, 'Arama için en az 3 karakter girin.');
        return;
    }

    showSearchMessage(resultsPanel, 'Arıyor...', 'loader');
    resultsPanel.style.display = 'block';
    
    try {
        const handleResults = (formattedResults) => {
            renderGeocodingResults(formattedResults, resultsPanelId, selectCallback);
        };
        
        if (appState.provider === 'google' && appState.googleApiKey && window.google) {
            // Google geocoder (triggered explicitly by Enter)
            const geocoder = new google.maps.Geocoder();
            geocoder.geocode({ address: normalizedQuery }, (results, status) => {
                if (status === 'OK' && results.length > 0) {
                    handleResults(results.map(r => ({
                        name: r.formatted_address,
                        lat: r.geometry.location.lat(),
                        lng: r.geometry.location.lng()
                    })));
                } else {
                    showSearchMessage(resultsPanel, 'Bulunamadı.');
                }
            });
        } else {
            // OSM Nominatim Geocoder
            const data = await fetchNominatimResults(normalizedQuery);

            if (data.length > 0) {
                handleResults(data);
            } else {
                showSearchMessage(resultsPanel, 'Bulunamadı.');
            }
        }
    } catch (err) {
        console.error(err);
        showSearchMessage(resultsPanel, 'Arama sırasında hata oluştu.');
    }
}

function renderGeocodingResults(results, resultsPanelId = 'search-results', selectCallback = null) {
    const resultsPanel = document.getElementById(resultsPanelId);
    resultsPanel.replaceChildren();
    
    results.forEach(item => {
        const div = document.createElement('div');
        div.className = 'search-item';
        div.appendChild(createLucideIcon('map-pin'));
        div.appendChild(document.createTextNode(' '));
        div.appendChild(createSafeTextElement(document, 'span', item.name));
        div.addEventListener('click', () => {
            resultsPanel.style.display = 'none';
            
            if (selectCallback) {
                selectCallback(item);
            } else {
                document.getElementById('address-search').value = '';
                document.getElementById('clear-search-btn').style.display = 'none';
                
                // Pan Map to coordinate
                panToCoordinate(item.lat, item.lng, 16);
                
                // If in click mode, trigger a click simulation
                if (appState.mode === 'click') {
                    handleMapClick({ latlng: { lat: item.lat, lng: item.lng } });
                } else if (appState.pickingLocation) {
                    setRoutePoint(appState.pickingLocation, item.lat, item.lng, item.name);
                }
            }
        });
        resultsPanel.appendChild(div);
    });
    
    lucide.createIcons();
}

function panToCoordinate(lat, lng, zoom = 15) {
    if (appState.provider === 'google' && appState.googleMapInstance) {
        appState.googleMapInstance.setCenter({ lat, lng });
        appState.googleMapInstance.setZoom(zoom);
    } else if (appState.leafletMapInstance) {
        appState.leafletMapInstance.setView([lat, lng], zoom);
    }
}

function goToMyLocation() {
    if (!navigator.geolocation) {
        alert("Tarayıcınız konum servislerini desteklemiyor.");
        return;
    }
    
    const myLocBtn = document.getElementById('my-location-btn');
    myLocBtn.innerHTML = '<i data-lucide="loader" class="animate-spin"></i>';
    lucide.createIcons();
    
    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const { latitude, longitude } = pos.coords;
            panToCoordinate(latitude, longitude, 16);
            myLocBtn.innerHTML = '<i data-lucide="locate"></i>';
            lucide.createIcons();
            
            // Draw temporary dot marker for location
            drawTempUserMarker(latitude, longitude);
        },
        (err) => {
            console.error(err);
            alert("Konumunuz alınamadı.");
            myLocBtn.innerHTML = '<i data-lucide="locate"></i>';
            lucide.createIcons();
        },
        { enableHighAccuracy: true }
    );
}

function drawTempUserMarker(lat, lng) {
    // Clean old markers if exist
    clearMarkers();
    
    if (appState.provider === 'google' && appState.googleMapInstance) {
        const marker = new google.maps.Marker({
            position: { lat, lng },
            map: appState.googleMapInstance,
            title: "Konumunuz",
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                scale: 8,
                fillColor: '#3b82f6',
                fillOpacity: 1.0,
                strokeColor: '#ffffff',
                strokeWeight: 2,
            }
        });
        appState.mapMarkers.push(marker);
    } else if (appState.leafletMapInstance) {
        const marker = L.circleMarker([lat, lng], {
            radius: 8,
            fillColor: '#3b82f6',
            color: '#fff',
            weight: 2,
            fillOpacity: 1
        }).addTo(appState.leafletMapInstance);
        appState.mapMarkers.push(marker);
    }
}

// -------------------------------------------------------------
// MAP CLICK HANDLERS & PICKING SYSTEM
// -------------------------------------------------------------

function handleMapClick(e) {
    const { lat, lng } = e.latlng;
    
    if (appState.mode === 'click') {
        analyzeClosestRoad(lat, lng);
    } else if (appState.pickingLocation) {
        // Resolve click to address and set point
        reverseGeocode(lat, lng).then(address => {
            setRoutePoint(appState.pickingLocation, lat, lng, address);
        });
    }
}

async function reverseGeocode(lat, lng) {
    const fallback = formatCoordinateFallback(lat, lng);

    try {
        if (appState.provider === 'google' && appState.googleApiKey && window.google) {
            const geocoder = new google.maps.Geocoder();
            const res = await new Promise((resolve) => {
                geocoder.geocode({ location: { lat, lng } }, (results, status) => {
                    if (status === 'OK' && results[0]) {
                        resolve(results[0].formatted_address);
                    } else {
                        resolve(fallback);
                    }
                });
            });
            return res;
        } else {
            return await nominatimClient.enqueueNominatimRequest(
                getReverseGeocodingCacheKey(lat, lng),
                async () => {
                    const response = await fetch(
                        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18`
                    );
                    return parseNominatimReverseResponse(response, fallback);
                }
            );
        }
    } catch (err) {
        return fallback;
    }
}

function setRoutePoint(type, lat, lng, name) {
    const inputElement = type === 'start' ? document.getElementById('route-start') : document.getElementById('route-end');
    const pickBtn = type === 'start' ? document.getElementById('pick-start-btn') : document.getElementById('pick-end-btn');
    
    const pointData = { lat, lng, name };
    
    if (type === 'start') {
        appState.routeStart = pointData;
    } else {
        appState.routeEnd = pointData;
    }
    
    inputElement.value = name;
    pickBtn.classList.remove('picking');
    appState.pickingLocation = null;
    document.getElementById('address-search').placeholder = "Şehir veya cadde ara...";
    
    // Draw route markers
    renderRoutePointMarkers();
    
    // Trigger route generation if both points exist
    if (appState.routeStart && appState.routeEnd) {
        calculateRoutes();
    }
}

function swapStartEnd() {
    const temp = appState.routeStart;
    appState.routeStart = appState.routeEnd;
    appState.routeEnd = temp;
    
    document.getElementById('route-start').value = appState.routeStart ? appState.routeStart.name : '';
    document.getElementById('route-end').value = appState.routeEnd ? appState.routeEnd.name : '';
    
    renderRoutePointMarkers();
    
    if (appState.routeStart && appState.routeEnd) {
        calculateRoutes();
    }
}

function renderRoutePointMarkers() {
    // Clear old route point markers
    clearMarkers();
    
    const drawMarker = (coords, color, labelText) => {
        if (appState.provider === 'google' && appState.googleMapInstance) {
            const marker = new google.maps.Marker({
                position: { lat: coords.lat, lng: coords.lng },
                map: appState.googleMapInstance,
                label: { text: labelText, color: 'white', fontWeight: 'bold' },
                icon: {
                    path: google.maps.SymbolPath.CIRCLE,
                    scale: 14,
                    fillColor: color,
                    fillOpacity: 1.0,
                    strokeColor: '#ffffff',
                    strokeWeight: 2,
                }
            });
            appState.mapMarkers.push(marker);
        } else if (appState.leafletMapInstance) {
            const marker = L.circleMarker([coords.lat, coords.lng], {
                radius: 12,
                fillColor: color,
                color: '#fff',
                weight: 2,
                fillOpacity: 1
            }).addTo(appState.leafletMapInstance);
            
            marker.bindTooltip(labelText, {
                permanent: true,
                direction: 'center',
                className: 'leaflet-marker-label'
            }).openTooltip();
            
            appState.mapMarkers.push(marker);
        }
    };
    
    if (appState.routeStart) drawMarker(appState.routeStart, '#3b82f6', 'A');
    if (appState.routeEnd) drawMarker(appState.routeEnd, '#8b5cf6', 'B');
}

// -------------------------------------------------------------
// ROAD ANALYSIS MODULE (CLICK MODE)
// -------------------------------------------------------------

async function analyzeClosestRoad(lat, lng) {
    clearPolylines();
    showLoadingMarker(lat, lng);
    
    try {
        // Query nearest way on OSM using Overpass API
        const overpassQuery = `[out:json][timeout:15];way(around:50,${lat},${lng})["highway"];out geom;`;
        // Query nearest way on OSM using Overpass API with fallback failover
        const data = await fetchFromOverpass(overpassQuery);
        
        if (!data.elements || data.elements.length === 0) {
            removeLoadingMarker();
            alert("Yakınlarda yol geometrisi bulunamadı. Lütfen daha yakına tıklamayı deneyin.");
            return;
        }
        
        // Find closest way based on distance to click coordinate
        let closestWay = null;
        let minDistance = Infinity;
        
        data.elements.forEach(way => {
            if (way.type === 'way' && way.geometry) {
                // Calculate minimum perpendicular distance from click point to way segments
                for (let i = 0; i < way.geometry.length - 1; i++) {
                    const p1 = way.geometry[i];
                    const p2 = way.geometry[i+1];
                    const dist = pDistance(lat, lng, p1.lat, p1.lon, p2.lat, p2.lon);
                    if (dist < minDistance) {
                        minDistance = dist;
                        closestWay = way;
                    }
                }
            }
        });
        
        if (!closestWay) {
            removeLoadingMarker();
            alert("Yol geometrisi çözümlenemedi.");
            return;
        }
        
        // Extract road parameters
        const tags = closestWay.tags || {};
        const highwayType = tags.highway || 'residential';
        const name = tags.name || tags.ref || "İsimsiz Yol";
        const surface = tags.surface || "Belirtilmemiş";
        const maxspeed = tags.maxspeed || "Belirtilmemiş";
        
        // Width estimation
        let width = null;
        let lanes = null;
        let widthConfidence = 'unknown';
        
        if (tags.width) {
            width = parseRoadWidth(tags.width);
            if (width !== null) widthConfidence = 'measured';
        }
        if (tags.lanes) {
            lanes = parseInt(tags.lanes);
        }
        
        // Fallback defaults from configuration
        const widthConfig = CONFIG.HIGHWAY_WIDTHS[highwayType] || CONFIG.HIGHWAY_WIDTHS.residential;
        if (width === null) {
            width = lanes ? lanes * 3.25 : widthConfig.width;
            widthConfidence = 'estimated';
        }
        if (!lanes) {
            lanes = widthConfig.lanes;
        }
        
        // Fetch elevations from Open-Meteo
        const latsStr = closestWay.geometry.map(p => p.lat).join(',');
        const lnsStr = closestWay.geometry.map(p => p.lon).join(',');
        const elevRes = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${latsStr}&longitude=${lnsStr}`);
        const elevData = await elevRes.json();
        const slopeAvailable = Array.isArray(elevData.elevation) &&
            elevData.elevation.length === closestWay.geometry.length &&
            elevData.elevation.every(value => Number.isFinite(value));
        
        if (!elevData.elevation || elevData.elevation.length === 0) {
            removeLoadingMarker();
            alert("Yükseklik bilgileri alınamadı.");
            return;
        }
        
        removeLoadingMarker();
        
        // Process geometry nodes & calculate slopes
        const coordinates = closestWay.geometry.map((p, idx) => ({
            lat: p.lat,
            lng: p.lon,
            elevation: elevData.elevation[idx]
        }));
        
        const processedSegments = processSlopeData(coordinates);
        
        // Store info in state
        appState.selectedRoadInfo = {
            name,
            highwayType,
            highwayLabel: widthConfig.label,
            surface,
            maxspeed,
            width,
            lanes,
            widthConfidence,
            slopeAvailable,
            segments: processedSegments,
            coordinates
        };
        
        // Render road colored segments on map
        drawColoredSegments(processedSegments, width);
        
        // Show panel details & statistics
        displayStats(processedSegments, {
            title: name,
            width,
            minWidth: width,
            maxWidth: width,
            lanes,
            widthConfidence,
            slopeAvailable,
            highwayLabel: widthConfig.label,
            surface,
            maxspeed
        });
        
        // Render elevation profile graph
        renderElevationChart(coordinates, processedSegments);
        
    } catch (err) {
        console.error(err);
        removeLoadingMarker();
        alert("Yol analiz edilirken bir hata oluştu: " + err.message);
    }
}

// Show a loading spinner on the clicked location
function showLoadingMarker(lat, lng) {
    removeLoadingMarker();
    
    if (appState.provider === 'google' && appState.googleMapInstance) {
        const marker = new google.maps.Marker({
            position: { lat, lng },
            map: appState.googleMapInstance,
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                scale: 6,
                fillColor: '#f59e0b',
                fillOpacity: 1.0,
                strokeColor: '#ffffff',
                strokeWeight: 1.5,
            }
        });
        appState.mapMarkers.push(marker);
    } else if (appState.leafletMapInstance) {
        const marker = L.circleMarker([lat, lng], {
            radius: 6,
            fillColor: '#f59e0b',
            color: '#fff',
            weight: 1.5,
            fillOpacity: 1
        }).addTo(appState.leafletMapInstance);
        appState.mapMarkers.push(marker);
    }
}

function removeLoadingMarker() {
    // Only clear search loading indicators, keep route point markers
    if (appState.mapMarkers.length > 0 && appState.mode === 'click') {
        clearMarkers();
    }
}

// -------------------------------------------------------------
// ROUTE ANALYSIS MODULE (ROUTE PLANNER)
// -------------------------------------------------------------

async function calculateRoutes() {
    if (!appState.routeStart || !appState.routeEnd) return;

    const resetState = resetCalculatedRouteResults(appState);
    appState.routesData = resetState.routesData;
    appState.selectedRouteIndex = resetState.selectedRouteIndex;
    document.getElementById('route-alternatives-container').style.display = 'none';
    hideStats();
    
    clearPolylines();
    showFullscreenLoader();
    
    try {
        const start = appState.routeStart;
        const end = appState.routeEnd;
        
        let routes = [];
        
        if (appState.provider === 'google' && appState.googleApiKey && window.google) {
            // Google Directions API Request (using directions service)
            let gTravelMode = google.maps.TravelMode.DRIVING;
            if (appState.transportMode === 'foot') {
                gTravelMode = google.maps.TravelMode.WALKING;
            } else if (appState.transportMode === 'bicycle') {
                gTravelMode = google.maps.TravelMode.BICYCLE;
            } else if (appState.transportMode === 'transit') {
                gTravelMode = google.maps.TravelMode.TRANSIT;
            }

            const directionsService = new google.maps.DirectionsService();
            const response = await new Promise((resolve, reject) => {
                directionsService.route({
                    origin: { lat: start.lat, lng: start.lng },
                    destination: { lat: end.lat, lng: end.lng },
                    travelMode: gTravelMode,
                    provideRouteAlternatives: true
                }, (res, status) => {
                    if (status === 'OK') resolve(res);
                    else reject(new Error("Google rota bulamadı: " + status));
                });
            });
            
            // Map Google routes to a simplified unified format
            routes = response.routes.map((gRoute, idx) => {
                // Decode overview path
                const points = gRoute.overview_path.map(p => ({
                    lat: p.lat(),
                    lng: p.lng()
                }));
                
                const leg = gRoute.legs[0];
                const widthAnalysis = analyzeWidthsFromSteps(leg.steps);
                return {
                    name: gRoute.summary || `Seçenek ${idx + 1}`,
                    distance: leg.distance.value, // in meters
                    duration: leg.duration.value, // in seconds
                    coordinates: points,
                    avgWidth: widthAnalysis.avg,
                    minWidth: widthAnalysis.min,
                    maxWidth: widthAnalysis.max,
                    widthConfidence: 'estimated'
                };
            });
            
        } else {
            // Free OSRM API Request
            // OSRM profiles: driving, foot, bicycle
            let osrmProfile = 'driving';
            if (appState.transportMode === 'foot' || appState.transportMode === 'transit') {
                osrmProfile = 'foot';
            } else if (appState.transportMode === 'bicycle') {
                osrmProfile = 'bicycle';
            }
            
            const queryUrl = `https://router.project-osrm.org/route/v1/${osrmProfile}/${start.lng},${start.lat};${end.lng},${end.lat}?overview=full&geometries=geojson&alternatives=true`;
            const res = await fetch(queryUrl);
            const data = await res.json();
            
            if (!data.routes || data.routes.length === 0) {
                throw new Error("OSRM rota motoru rota bulamadı.");
            }
            
            routes = data.routes.map((oRoute, idx) => {
                const coords = oRoute.geometry.coordinates.map(c => ({
                    lat: c[1], // lat is index 1
                    lng: c[0]  // lon is index 0
                }));
                
                return {
                    name: oRoute.legs[0].summary ? oRoute.legs[0].summary.split(',')[0] : `Alternatif Rota ${idx + 1}`,
                    distance: oRoute.distance, // in meters
                    duration: oRoute.duration, // in seconds
                    coordinates: coords,
                    avgWidth: 6.5,
                    minWidth: 4.5,
                    maxWidth: 10.0,
                    widthConfidence: 'estimated'
                };
            });
        }
        
        // For each route, fetch elevations (downsampled if too long to prevent rate limits)
        appState.routesData = [];
        
        for (let idx = 0; idx < routes.length; idx++) {
            const route = routes[idx];
            
            // Downsample path coordinates if it exceeds 100 points
            const downsampledCoords = downsampleCoordinates(route.coordinates, 80);
            
            // Fetch elevations from Open-Meteo
            const latsStr = downsampledCoords.map(p => p.lat).join(',');
            const lnsStr = downsampledCoords.map(p => p.lng).join(',');
            const elevRes = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${latsStr}&longitude=${lnsStr}`);
            const elevData = await elevRes.json();
            const slopeAvailable = Array.isArray(elevData.elevation) &&
                elevData.elevation.length === downsampledCoords.length &&
                elevData.elevation.every(value => Number.isFinite(value));
            
            if (Array.isArray(elevData.elevation)) {
                downsampledCoords.forEach((p, i) => {
                    p.elevation = elevData.elevation[i];
                });
            }
            
            const processedSegments = processSlopeData(downsampledCoords);
            
            // Calculate slope statistics using absolute maximum and distance weighting.
            const slopeStats = calculateSlopeStats(processedSegments);
            
            appState.routesData.push({
                name: route.name,
                distance: route.distance,
                duration: route.duration,
                avgWidth: route.avgWidth,
                minWidth: route.minWidth,
                maxWidth: route.maxWidth,
                widthConfidence: route.widthConfidence || 'estimated',
                slopeAvailable,
                maxAbsSlope: slopeAvailable ? slopeStats.maxAbsSlope : null,
                avgSlope: slopeAvailable ? slopeStats.weightedAverageSlope : null,
                totalClimb: Math.round(slopeStats.totalClimb),
                totalDescent: Math.round(slopeStats.totalDescent),
                coordinates: downsampledCoords,
                segments: processedSegments
            });
        }
        
        hideFullscreenLoader();
        
        // Classification logic for routes:
        // 1. Default (En Hızlı): First route
        // 2. En Düz (Az Eğimli): Lowest max slope
        // 3. Tahmini Geniş Yollar: Highest estimated avg width
        classifyAndLabelRoutes();
        
        // Select Default Route (index 0) and draw it
        selectRoute(0);
        
    } catch (err) {
        console.error(err);
        hideFullscreenLoader();
        alert("Rota hesaplanırken hata oluştu: " + err.message);
    }
}

// Sample coordinates down to maxPoints
function downsampleCoordinates(coords, maxPoints) {
    if (coords.length <= maxPoints) return [...coords];
    
    const sampled = [];
    const step = (coords.length - 1) / (maxPoints - 1);
    
    for (let i = 0; i < maxPoints; i++) {
        const idx = Math.round(i * step);
        sampled.push({ ...coords[idx] });
    }
    
    return sampled;
}

// Estimate road width along Google Directions path step descriptions
function analyzeWidthsFromSteps(steps) {
    let sumWidth = 0;
    let minWidth = Infinity;
    let maxWidth = -Infinity;
    let count = 0;
    
    steps.forEach(step => {
        const instr = step.instructions.toLowerCase();
        let estimatedWidth = 6.0; // Default
        
        if (instr.includes("otoyol") || instr.includes("motorway") || instr.includes("o-")) {
            estimatedWidth = 12.0;
        } else if (instr.includes("bulvar") || instr.includes("boulevard") || instr.includes("d-")) {
            estimatedWidth = 10.0;
        } else if (instr.includes("cadde") || instr.includes("avenue")) {
            estimatedWidth = 8.0;
        } else if (instr.includes("sokak") || instr.includes("street")) {
            estimatedWidth = 5.5;
        } else if (instr.includes("yaya") || instr.includes("patika") || instr.includes("path") || instr.includes("pedestrian")) {
            estimatedWidth = 2.5;
        }
        
        sumWidth += estimatedWidth;
        if (estimatedWidth < minWidth) minWidth = estimatedWidth;
        if (estimatedWidth > maxWidth) maxWidth = estimatedWidth;
        count++;
    });
    
    if (count === 0) return { avg: 6.5, min: 6.5, max: 6.5 };
    return {
        avg: sumWidth / count,
        min: minWidth,
        max: maxWidth
    };
}

function createRouteBadge(text, className = '') {
    return createSafeTextElement(document, 'span', text, `route-badge ${className}`.trim());
}

function createRouteMetaItem(iconName, text) {
    const item = createSafeTextElement(document, 'div', '', 'route-meta-item');
    item.appendChild(createLucideIcon(iconName));
    item.appendChild(document.createTextNode(` ${text}`));
    return item;
}

function createNarrowRoadMetric(iconName, label, value, valueColor) {
    const item = document.createElement('div');
    const icon = createLucideIcon(iconName);
    icon.style.cssText = 'width: 12px; height: 12px; display: inline; vertical-align: middle; margin-right: 4px;';
    item.appendChild(icon);
    item.appendChild(document.createTextNode(`${label}: `));
    const valueElement = createSafeTextElement(document, 'strong', value);
    valueElement.style.color = valueColor;
    item.appendChild(valueElement);
    return item;
}

function formatPercentOrUnknown(value) {
    return Number.isFinite(value) ? `%${value.toFixed(1)}` : 'Veri yok';
}

function createAccessibilityRouteSummary(evaluation) {
    const summary = document.createElement('div');
    summary.className = 'route-accessibility-summary';

    const status = createSafeTextElement(
        document,
        'span',
        `${ACCESSIBILITY_STATUS_LABELS[evaluation.status]} · ${getActiveAccessibilityProfile().name}`,
        `route-accessibility-status ${getAccessibilityStatusClass(evaluation.status)}`
    );
    status.prepend(createLucideIcon(ACCESSIBILITY_STATUS_ICONS[evaluation.status]));

    const score = createSafeTextElement(
        document,
        'span',
        evaluation.status === 'unknown' ? 'Skor: —' : `Skor: ${evaluation.score}/100`,
        'route-accessibility-score'
    );

    summary.appendChild(status);
    summary.appendChild(score);
    return summary;
}

function classifyAndLabelRoutes() {
    const listContainer = document.getElementById('alternatives-list');
    listContainer.replaceChildren();
    
    if (appState.routesData.length === 0) return;
    
    // Compare routes by maximum absolute slope, estimated width, and distance.
    const flattestIndex = findFlattestRouteIndex(appState.routesData);
    const hasFlattestSlope = flattestIndex >= 0 && Number.isFinite(appState.routesData[flattestIndex]?.maxAbsSlope);
    let widestIndex = 0;
    let maxAvgWidth = -Infinity;
    let shortestIndex = 0;
    let minDistance = Infinity;
    
    appState.routesData.forEach((route, idx) => {
        if (route.avgWidth > maxAvgWidth) {
            maxAvgWidth = route.avgWidth;
            widestIndex = idx;
        }
        if (route.distance < minDistance) {
            minDistance = route.distance;
            shortestIndex = idx;
        }
    });
    
    appState.routesData.forEach((route, idx) => {
        const card = document.createElement('div');
        card.className = 'route-card';
        if (idx === appState.selectedRouteIndex) card.classList.add('active');
        const maxAbsSlope = Number.isFinite(route.maxAbsSlope) ? route.maxAbsSlope : null;
        const avgSlope = Number.isFinite(route.avgSlope) ? route.avgSlope : null;
        const evaluation = evaluateAccessibility({
            profile: getActiveAccessibilityProfile(),
            minWidth: route.minWidth,
            maxAbsSlope: route.slopeAvailable === false ? null : route.maxAbsSlope,
            widthConfidence: route.widthConfidence || 'estimated'
        });

        const header = document.createElement('div');
        header.className = 'route-card-header';
        const nameTag = createSafeTextElement(document, 'span', route.name, 'route-name-tag');
        const duration = createSafeTextElement(document, 'span', `${Math.round(route.duration / 60)} dk`, 'route-duration');
        
        if (idx === 0) {
            card.classList.add('route-default');
            nameTag.appendChild(createRouteBadge('En Hızlı', 'badge-default'));
        }
        if (hasFlattestSlope && idx === flattestIndex && idx !== 0) {
            card.classList.add('route-flat');
            nameTag.appendChild(createRouteBadge(`En Düz (${formatPercentOrUnknown(maxAbsSlope)})`, 'badge-flat'));
        } else if (hasFlattestSlope && idx === flattestIndex) {
            nameTag.appendChild(createRouteBadge('Az Eğimli', 'badge-flat'));
        }
        if (idx === widestIndex && idx !== 0 && idx !== flattestIndex) {
            card.classList.add('route-wide');
            nameTag.appendChild(createRouteBadge('Tahmini Geniş Yol', 'badge-wide'));
        }
        if (idx === shortestIndex) {
            const shortestBadge = createRouteBadge('En Kısa');
            shortestBadge.style.backgroundColor = 'rgba(16, 185, 129, 0.15)';
            shortestBadge.style.color = '#34d399';
            shortestBadge.style.fontWeight = '600';
            nameTag.appendChild(shortestBadge);
        }
        
        header.appendChild(nameTag);
        header.appendChild(duration);
        card.appendChild(header);
        
        const metaRow = document.createElement('div');
        metaRow.className = 'route-meta-row';
        metaRow.appendChild(createRouteMetaItem('milestone', `${(route.distance / 1000).toFixed(1)} km`));
        metaRow.appendChild(createRouteMetaItem('trending-up', `Max: ${formatPercentOrUnknown(maxAbsSlope)}`));
        metaRow.appendChild(createRouteMetaItem('activity', `Ort: ${formatPercentOrUnknown(avgSlope)}`));
        metaRow.appendChild(createRouteMetaItem('scaling', `Tahmini Gen: ${route.avgWidth.toFixed(1)}m`));
        card.appendChild(metaRow);
        card.appendChild(createAccessibilityRouteSummary(evaluation));
        
        card.addEventListener('click', () => {
            selectRoute(idx);
        });
        
        listContainer.appendChild(card);
    });
    
    document.getElementById('route-alternatives-container').style.display = 'block';
    lucide.createIcons();
    applyRouteConstraints();
}

function applyRouteConstraints() {
    const minWidthFilter = parseFloat(document.getElementById('constraint-min-width').value);
    const maxSlopeFilter = parseFloat(document.getElementById('constraint-max-slope').value);
    
    // Update display values
    document.getElementById('constraint-width-val').textContent = minWidthFilter === 2 ? 'Sınırsız' : `${minWidthFilter.toFixed(1)}m`;
    document.getElementById('constraint-slope-val').textContent = maxSlopeFilter === 25 ? 'Sınırsız' : `%${maxSlopeFilter}`;
    
    // Scan all cards in alternatives-list
    const cards = document.querySelectorAll('#alternatives-list .route-card');
    if (cards.length === 0 || appState.routesData.length === 0) return;
    
    appState.routesData.forEach((route, idx) => {
        const card = cards[idx];
        if (!card) return;
        
        // Remove old constraint badges
        const oldBadge = card.querySelector('.constraint-badge');
        if (oldBadge) oldBadge.remove();

        const evaluation = evaluateAdvancedRouteFilters({
            minWidth: route.minWidth,
            maxAbsSlope: route.maxAbsSlope,
            minWidthFilter,
            maxSlopeFilter
        });

        card.style.removeProperty('opacity');
        card.style.removeProperty('border-left');
        if (evaluation.status === 'inactive') return;

        const badgeSpan = document.createElement('span');
        badgeSpan.className = 'route-badge constraint-badge';

        if (evaluation.status === 'fail') {
            card.style.opacity = '0.55';
            card.style.borderLeft = '4px solid #ef4444';

            badgeSpan.style.backgroundColor = 'rgba(239, 68, 68, 0.15)';
            badgeSpan.style.color = '#f87171';
            badgeSpan.textContent = `Gelişmiş filtre: ${evaluation.reasons.join(', ')}`;
        } else if (evaluation.status === 'unknown') {
            card.style.opacity = '0.85';
            card.style.borderLeft = '4px solid rgba(156, 163, 175, 0.55)';

            badgeSpan.style.backgroundColor = 'rgba(156, 163, 175, 0.12)';
            badgeSpan.style.color = '#cbd5e1';
            badgeSpan.textContent = `Gelişmiş filtre: ${evaluation.reasons.join(', ')}`;
        } else {
            card.style.opacity = '1';
            card.style.borderLeft = '4px solid #10b981';

            badgeSpan.style.backgroundColor = 'rgba(16, 185, 129, 0.15)';
            badgeSpan.style.color = '#34d399';
            badgeSpan.textContent = 'Gelişmiş filtre uygun';
        }
        
        // Append badge to the route-name-tag
        const nameTag = card.querySelector('.route-name-tag');
        if (nameTag) {
            nameTag.appendChild(badgeSpan);
        }
    });
}

function selectRoute(index) {
    appState.selectedRouteIndex = index;
    
    // Update active visual card in sidebar
    const cards = document.querySelectorAll('.route-card');
    cards.forEach((c, idx) => {
        if (idx === index) c.classList.add('active');
        else c.classList.remove('active');
    });
    
    const selectedRoute = appState.routesData[index];
    if (!selectedRoute) return;
    
    // Clear and redraw colored path segments
    clearPolylines();
    drawColoredSegments(selectedRoute.segments, selectedRoute.avgWidth);
    
    // Display dashboard details
    displayStats(selectedRoute.segments, {
        title: selectedRoute.name,
        width: selectedRoute.avgWidth,
        minWidth: selectedRoute.minWidth,
        maxWidth: selectedRoute.maxWidth,
        lanes: Math.round(selectedRoute.avgWidth / 3.25),
        widthConfidence: selectedRoute.widthConfidence,
        slopeAvailable: selectedRoute.slopeAvailable,
        highwayLabel: "Rota Alternatifi",
        surface: "Asfalt / Karışık",
        maxspeed: "Değişken"
    }, true);
    
    // Render chart elevation profile
    renderElevationChart(selectedRoute.coordinates, selectedRoute.segments);
    
    // Zoom/Fit map bounds to this path
    fitMapBounds(selectedRoute.coordinates);
}

function fitMapBounds(coordinates) {
    if (coordinates.length === 0) return;
    
    if (appState.provider === 'google' && appState.googleMapInstance) {
        const bounds = new google.maps.LatLngBounds();
        coordinates.forEach(p => bounds.extend(p));
        appState.googleMapInstance.fitBounds(bounds);
    } else if (appState.leafletMapInstance) {
        const bounds = L.latLngBounds(coordinates.map(p => [p.lat, p.lng]));
        appState.leafletMapInstance.fitBounds(bounds, { padding: [40, 40] });
    }
}

// -------------------------------------------------------------
// MATH & GEOMETRIC CALCULATIONS
// -------------------------------------------------------------

// Calculate slope and horizontal distance between coordinates
function processSlopeData(coords) {
    const segments = [];
    
    for (let i = 0; i < coords.length - 1; i++) {
        const p1 = coords[i];
        const p2 = coords[i+1];
        
        // Distance in meters
        const dist = haversineDistance(p1, p2);
        
        // Slope in percent
        let slope = 0;
        if (dist > 0.5 && p1.elevation !== undefined && p2.elevation !== undefined) {
            const heightDiff = p2.elevation - p1.elevation;
            slope = (heightDiff / dist) * 100;
            
            // Bound slope to realistic percentages (-40% to 40%)
            slope = Math.max(-40, Math.min(40, slope));
        }
        
        segments.push({
            p1,
            p2,
            distance: dist,
            slope: slope
        });
    }
    
    return segments;
}

// Haversine formula for spherical distance in meters
function haversineDistance(c1, c2) {
    const R = 6371000; // Earth radius in meters
    const dLat = (c2.lat - c1.lat) * Math.PI / 180;
    const dLon = (c2.lng - c1.lng) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(c1.lat * Math.PI / 180) * Math.cos(c2.lat * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

// Perpendicular distance from point to segment (Cartesian approximation for small scales)
function pDistance(x, y, x1, y1, x2, y2) {
    const A = x - x1;
    const B = y - y1;
    const C = x2 - x1;
    const D = y2 - y1;

    const dot = A * C + B * D;
    const len_sq = C * C + D * D;
    let param = -1;
    if (len_sq !== 0) param = dot / len_sq;

    let xx, yy;

    if (param < 0) {
        xx = x1;
        yy = y1;
    } else if (param > 1) {
        xx = x2;
        yy = y2;
    } else {
        xx = x1 + param * C;
        yy = y1 + param * D;
    }

    const dx = x - xx;
    const dy = y - yy;
    return Math.sqrt(dx * dx + dy * dy);
}

// Helper to return slope classification color
function getSlopeColor(slope) {
    const absSlope = Math.abs(slope);
    if (absSlope < CONFIG.SLOPE_LIMITS.FLAT) return '#10b981';      // Flat - Green
    if (absSlope < CONFIG.SLOPE_LIMITS.MODERATE) return '#f59e0b';  // Moderate - Yellow
    if (absSlope < CONFIG.SLOPE_LIMITS.STEEP) return '#ef4444';     // Steep - Red
    return '#b91c1c';                                               // Very Steep - Dark Red
}

// -------------------------------------------------------------
// MAP GRAPHICS & RENDERERS
// -------------------------------------------------------------

function drawColoredSegments(segments, width) {
    clearPolylines();
    
    // Scale visual line thickness based on physical width
    // Minimum thickness is 3px, max is 12px
    const lineWeight = Math.max(3, Math.min(12, width * 1.1));
    
    if (appState.provider === 'google' && appState.googleMapInstance) {
        segments.forEach(seg => {
            const poly = new google.maps.Polyline({
                path: [
                    { lat: seg.p1.lat, lng: seg.p1.lng },
                    { lat: seg.p2.lat, lng: seg.p2.lng }
                ],
                geodesic: true,
                strokeColor: getSlopeColor(seg.slope),
                strokeOpacity: 0.85,
                strokeWeight: lineWeight,
                map: appState.googleMapInstance
            });
            appState.mapPolylines.push(poly);
        });
    } else if (appState.leafletMapInstance) {
        segments.forEach(seg => {
            const poly = L.polyline([
                [seg.p1.lat, seg.p1.lng],
                [seg.p2.lat, seg.p2.lng]
            ], {
                color: getSlopeColor(seg.slope),
                weight: lineWeight,
                opacity: 0.9
            }).addTo(appState.leafletMapInstance);
            appState.mapPolylines.push(poly);
        });
    }
}

function clearMarkers() {
    if (appState.provider === 'google') {
        appState.mapMarkers.forEach(m => m.setMap(null));
    } else {
        appState.mapMarkers.forEach(m => m.remove());
    }
    appState.mapMarkers = [];
}

function clearPolylines() {
    if (appState.provider === 'google') {
        appState.mapPolylines.forEach(p => p.setMap(null));
    } else {
        appState.mapPolylines.forEach(p => p.remove());
    }
    appState.mapPolylines = [];
}

function clearMapGraphics() {
    clearMarkers();
    clearPolylines();
    appState.routeStart = null;
    appState.routeEnd = null;
    document.getElementById('route-start').value = '';
    document.getElementById('route-end').value = '';
    document.getElementById('route-alternatives-container').style.display = 'none';
    hideBottomSheet();
}

// -------------------------------------------------------------
// SIDEBAR DASHBOARD & RENDER STATE
// -------------------------------------------------------------

function renderAccessibilityResult(metadata, slopeStats) {
    const resultCard = document.getElementById('accessibility-result-card');
    const resultIcon = document.getElementById('accessibility-result-icon');
    const resultStatus = document.getElementById('accessibility-result-status');
    const resultSummary = document.getElementById('accessibility-result-summary');
    const resultScore = document.getElementById('accessibility-result-score');
    const resultProfile = document.getElementById('accessibility-result-profile');
    const resultReasons = document.getElementById('accessibility-result-reasons');
    const resultConfidence = document.getElementById('accessibility-result-confidence');
    if (!resultCard || !resultIcon || !resultStatus || !resultSummary || !resultScore || !resultProfile || !resultReasons || !resultConfidence) return;

    const evaluation = evaluateAccessibility({
        profile: getActiveAccessibilityProfile(),
        minWidth: metadata.minWidth !== undefined ? metadata.minWidth : metadata.width,
        maxAbsSlope: metadata.slopeAvailable === false ? null : slopeStats.maxAbsSlope,
        widthConfidence: metadata.widthConfidence
    });
    const profile = getActiveAccessibilityProfile();
    const statusLabel = ACCESSIBILITY_STATUS_LABELS[evaluation.status];
    const summaryLabels = {
        pass: 'Profil ölçütlerine uygun',
        risk: 'Ölçütlerden biri riskli',
        fail: 'En az bir ölçüt profil sınırını aşıyor',
        unknown: 'Karar için yeterli veri yok'
    };

    resultCard.className = `accessibility-result-card ${getAccessibilityStatusClass(evaluation.status)}`;
    resultCard.style.display = 'block';
    resultIcon.replaceChildren(createLucideIcon(ACCESSIBILITY_STATUS_ICONS[evaluation.status]));
    resultStatus.textContent = statusLabel;
    resultSummary.textContent = summaryLabels[evaluation.status];
    resultScore.textContent = evaluation.status === 'unknown' ? '—' : `${evaluation.score}/100`;
    resultProfile.textContent = `${profile.name} profili · Min. genişlik ${formatProfileNumber(profile.requiredWidth)} m · Maks. eğim %${formatProfileNumber(profile.maxSlope)}`;
    resultReasons.replaceChildren();

    const reasons = evaluation.reasons.length > 0 ? evaluation.reasons : ['Profil ölçütleri karşılandı.'];
    reasons.forEach(reason => {
        resultReasons.appendChild(createSafeTextElement(document, 'li', reason));
    });

    resultConfidence.textContent = getWidthConfidenceLabel(evaluation.widthConfidence);
    if (window.lucide) window.lucide.createIcons();
}

function displayStats(segments, metadata, isRoute = false) {
    const titleElement = document.getElementById('stats-title');
    const distanceVal = document.getElementById('stat-distance');
    const distanceUnit = document.getElementById('stat-distance-unit');
    const widthVal = document.getElementById('stat-width');
    const widthDetail = document.getElementById('stat-width-detail');
    const maxSlopeVal = document.getElementById('stat-max-slope');
    const maxSlopeDesc = document.getElementById('stat-max-slope-desc');
    const avgSlopeVal = document.getElementById('stat-avg-slope');
    const avgSlopeDesc = document.getElementById('stat-avg-slope-desc');
    
    const typeVal = document.getElementById('detail-road-type');
    const surfaceVal = document.getElementById('detail-surface');
    const speedVal = document.getElementById('detail-speed');
    
    const slopeStats = calculateSlopeStats(segments);

    // 1. Calculate distance
    const totalDist = slopeStats.totalDistance;
    if (totalDist >= 1000) {
        distanceVal.textContent = (totalDist / 1000).toFixed(2);
        distanceUnit.textContent = "km";
    } else {
        distanceVal.textContent = Math.round(totalDist);
        distanceUnit.textContent = "m";
    }
    
    // 2. Width
    widthVal.textContent = Number.isFinite(metadata.width) ? metadata.width.toFixed(1) : '-';

    const minW = metadata.minWidth !== undefined ? metadata.minWidth : metadata.width;
    const maxW = metadata.maxWidth !== undefined ? metadata.maxWidth : metadata.width;
    widthDetail.textContent = formatWidthConfidenceText({
        widthConfidence: metadata.widthConfidence,
        width: metadata.width,
        minWidth: minW,
        maxWidth: maxW
    });

    const rangeEl = document.getElementById('stat-width-range');
    if (rangeEl) {
        rangeEl.textContent = `Şerit sayısı: ${metadata.lanes ?? '-'}`;
    }
    
    // 3. Slope stats
    const slopeAvailable = metadata.slopeAvailable !== false;
    const maxSlope = slopeAvailable ? slopeStats.maxAbsSlope : null;
    const avgSlope = slopeAvailable ? slopeStats.weightedAverageSlope : null;
    
    maxSlopeVal.textContent = maxSlope === null ? '-' : maxSlope.toFixed(1);
    maxSlopeDesc.textContent = maxSlope === null
        ? 'Yükseklik verisi yok'
        : `Yükseklik Farkı: ${Math.round(slopeStats.totalClimb)}m ▲ | ${Math.round(slopeStats.totalDescent)}m ▼`;
    
    avgSlopeVal.textContent = avgSlope === null ? '-' : avgSlope.toFixed(1);
    avgSlopeDesc.textContent = avgSlope === null ? 'Eğim verisi yok' : getSlopeCategoryText(avgSlope);
    
    // 4. Metadata
    titleElement.textContent = metadata.title;
    typeVal.textContent = metadata.highwayLabel;
    surfaceVal.textContent = metadata.surface;
    speedVal.textContent = metadata.maxspeed;
    
    // Make dashboard container visible
    document.getElementById('stats-panel').style.display = 'block';
    renderAccessibilityResult(metadata, slopeStats);
    
    // Sync Banner for mobile view
    const banner = document.getElementById('mobile-info-banner');
    document.getElementById('banner-title').textContent = metadata.title;
    document.getElementById('banner-desc').textContent = `Max Eğim: ${formatPercentOrUnknown(maxSlope)} | Genişlik: ${Number.isFinite(metadata.width) ? metadata.width.toFixed(1) : '-'}m`;
    banner.style.display = 'flex';
}

function hideStats() {
    document.getElementById('stats-panel').style.display = 'none';
    document.getElementById('accessibility-result-card').style.display = 'none';
    document.getElementById('mobile-info-banner').style.display = 'none';
}

function getSlopeCategoryText(slope) {
    if (slope < CONFIG.SLOPE_LIMITS.FLAT) return "Düz / Çok Az Eğimli";
    if (slope < CONFIG.SLOPE_LIMITS.MODERATE) return "Hafif Eğimli";
    if (slope < CONFIG.SLOPE_LIMITS.STEEP) return "Dik Yokuşlar İçeriyor";
    return "Aşırı Dik Eğimler";
}

// -------------------------------------------------------------
// CHART MODULE (ELEVATION PROFILE & CHART HOVER SYNC)
// -------------------------------------------------------------

function renderElevationChart(coords, segments) {
    const bottomSheet = document.getElementById('bottom-sheet');
    bottomSheet.style.display = 'flex';
    
    // Build X axis data (cumulative distance) and Y axis data (elevation)
    let cumulativeDist = 0;
    const chartLabels = [0];
    const chartData = [coords[0].elevation];
    
    // Keep reference to segment mappings for hover slope lookup
    const hoverMappings = [{
        dist: 0,
        coords: coords[0],
        slope: 0
    }];
    
    segments.forEach(seg => {
        cumulativeDist += seg.distance;
        chartLabels.push(Math.round(cumulativeDist));
        chartData.push(seg.p2.elevation);
        hoverMappings.push({
            dist: cumulativeDist,
            coords: seg.p2,
            slope: seg.slope
        });
    });
    
    // Clear old chart if exists
    if (appState.elevationChart) {
        appState.elevationChart.destroy();
    }
    
    const ctx = document.getElementById('elevation-chart').getContext('2d');
    
    // Premium theme chart gradients
    const gradient = ctx.createLinearGradient(0, 0, 0, 180);
    gradient.addColorStop(0, 'rgba(59, 130, 246, 0.4)');
    gradient.addColorStop(1, 'rgba(59, 130, 246, 0.0)');
    
    appState.elevationChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: chartLabels,
            datasets: [{
                label: 'Yükseklik (m)',
                data: chartData,
                borderColor: '#3b82f6',
                borderWidth: 2,
                fill: true,
                backgroundColor: gradient,
                tension: 0.3,
                pointRadius: 0,
                pointHoverRadius: 6,
                pointHoverBackgroundColor: '#ffffff',
                pointHoverBorderColor: '#3b82f6',
                pointHoverBorderWidth: 3
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    mode: 'index',
                    intersect: false,
                    backgroundColor: 'rgba(21, 24, 33, 0.95)',
                    titleColor: '#fff',
                    bodyColor: '#e5e7eb',
                    borderColor: 'rgba(255, 255, 255, 0.08)',
                    borderWidth: 1,
                    padding: 10,
                    callbacks: {
                        title: (items) => `Mesafe: ${items[0].label} m`,
                        label: (item) => {
                            const index = item.dataIndex;
                            const elev = item.parsed.y;
                            const slope = hoverMappings[index].slope;
                            return [
                                `Yükseklik: ${elev.toFixed(1)} m`,
                                `Anlık Eğim: %${slope.toFixed(1)}`
                            ];
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(255, 255, 255, 0.02)' },
                    ticks: {
                        color: '#6b7280',
                        font: { size: 9 },
                        maxRotation: 0,
                        callback: function(value) {
                            return this.getLabelForValue(value) + " m";
                        }
                    }
                },
                y: {
                    grid: { color: 'rgba(255, 255, 255, 0.04)' },
                    ticks: { color: '#6b7280', font: { size: 9 } }
                }
            },
            // Hover sync logic
            onHover: (event, chartElements) => {
                if (chartElements.length > 0) {
                    const idx = chartElements[0].index;
                    const coord = hoverMappings[idx].coords;
                    updateChartHoverMarker(coord.lat, coord.lng);
                } else {
                    removeChartHoverMarker();
                }
            }
        }
    });
}

function updateChartHoverMarker(lat, lng) {
    removeChartHoverMarker();
    
    if (appState.provider === 'google' && appState.googleMapInstance) {
        const marker = new google.maps.Marker({
            position: { lat, lng },
            map: appState.googleMapInstance,
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                scale: 7,
                fillColor: '#ffffff',
                fillOpacity: 1.0,
                strokeColor: '#3b82f6',
                strokeWeight: 3,
            }
        });
        appState.chartHoverMarker = marker;
    } else if (appState.leafletMapInstance) {
        const marker = L.circleMarker([lat, lng], {
            radius: 7,
            fillColor: '#ffffff',
            color: '#3b82f6',
            weight: 3,
            fillOpacity: 1
        }).addTo(appState.leafletMapInstance);
        appState.chartHoverMarker = marker;
    }
}

function removeChartHoverMarker() {
    if (appState.chartHoverMarker) {
        if (appState.provider === 'google') {
            appState.chartHoverMarker.setMap(null);
        } else {
            appState.chartHoverMarker.remove();
        }
        appState.chartHoverMarker = null;
    }
}

function hideBottomSheet() {
    document.getElementById('bottom-sheet').style.display = 'none';
}

// -------------------------------------------------------------
// LOADING SPINNER FOR ROUTE GENERATION
// -------------------------------------------------------------

function showFullscreenLoader() {
    // Generate fullscreen overlay loading spinner dynamically
    let loader = document.getElementById('app-loader');
    if (!loader) {
        loader = document.createElement('div');
        loader.id = 'app-loader';
        loader.style = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100vw;
            height: 100vh;
            background-color: rgba(13, 14, 18, 0.8);
            backdrop-filter: blur(5px);
            z-index: 2000;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            color: white;
            font-family: 'Inter', sans-serif;
            gap: 16px;
        `;
        loader.innerHTML = `
            <div class="spinner" style="
                border: 4px solid rgba(255,255,255,0.1);
                width: 50px;
                height: 50px;
                border-radius: 50%;
                border-left-color: #3b82f6;
                animation: spin 1s linear infinite;
            "></div>
            <div style="font-weight: 500; font-size: 0.95rem;">Rota ve Eğim Analizi Yapılıyor...</div>
            <style>
                @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
            </style>
        `;
        document.body.appendChild(loader);
    }
    loader.style.display = 'flex';
}

function hideFullscreenLoader() {
    const loader = document.getElementById('app-loader');
    if (loader) {
        loader.style.display = 'none';
    }
}

// -------------------------------------------------------------
// NARROW ROADS VIEWPORT ANALYSIS
// -------------------------------------------------------------

function clearNarrowRoadsAnalysis() {
    clearPolylines();
    clearMarkers();
    const resetState = resetNarrowRoadResults(appState);
    appState.narrowRoadsData = resetState.narrowRoadsData;
    if (appState.narrowRoadInfoWindow) {
        appState.narrowRoadInfoWindow.close();
    }
    document.getElementById('narrow-roads-container').style.display = 'none';
    document.getElementById('narrow-roads-list').replaceChildren();
    const summary = document.getElementById('narrow-roads-summary');
    if (summary) summary.replaceChildren();
}

function formatNarrowRoadWidth(width) {
    return Number.isFinite(width) && width > 0 ? `${formatProfileNumber(width)} m` : 'Veri yok';
}

function getNarrowRoadEvaluation(road) {
    return evaluateNarrowRoadAccessibility({
        profile: getActiveAccessibilityProfile(),
        width: road && road.width,
        widthConfidence: road && road.widthConfidence,
        widthSource: road && road.widthSource
    });
}

function createNarrowRoadTooltipElement(road, evaluation) {
    const tooltip = document.createElement('div');
    tooltip.className = 'narrow-road-tooltip';
    tooltip.appendChild(createSafeTextElement(document, 'strong', road.name || 'İsimsiz Yol'));
    tooltip.appendChild(createSafeTextElement(document, 'div', `Genişlik: ${formatNarrowRoadWidth(road.width)}`));
    tooltip.appendChild(createSafeTextElement(
        document,
        'div',
        `Profil: ${ACCESSIBILITY_STATUS_LABELS[evaluation.status] || ACCESSIBILITY_STATUS_LABELS.unknown}`
    ));
    return tooltip;
}

function showNarrowRoadGoogleTooltip(position, road, evaluation) {
    if (!window.google || !google.maps || !appState.googleMapInstance) return;
    if (!appState.narrowRoadInfoWindow) appState.narrowRoadInfoWindow = new google.maps.InfoWindow();
    appState.narrowRoadInfoWindow.setContent(createNarrowRoadTooltipElement(road, evaluation));
    appState.narrowRoadInfoWindow.setPosition(position);
    appState.narrowRoadInfoWindow.open(appState.googleMapInstance);
}

function renderNarrowRoadMapGraphics(roads = []) {
    clearPolylines();
    clearMarkers();
    if (appState.narrowRoadInfoWindow) appState.narrowRoadInfoWindow.close();

    const safeRoads = Array.isArray(roads) ? roads : [];
    safeRoads.forEach((road, index) => {
        const evaluation = getNarrowRoadEvaluation(road);
        const color = NARROW_ROAD_STATUS_COLORS[evaluation.status] || NARROW_ROAD_STATUS_COLORS.unknown;
        const weight = 6;
        const segments = Array.isArray(road.segments) ? road.segments : [];

        if (appState.provider === 'google' && appState.googleMapInstance) {
            segments.forEach(segment => {
                const poly = new google.maps.Polyline({
                    path: [
                        { lat: segment.p1.lat, lng: segment.p1.lng },
                        { lat: segment.p2.lat, lng: segment.p2.lng }
                    ],
                    strokeColor: color,
                    strokeOpacity: 0.9,
                    strokeWeight: weight,
                    map: appState.googleMapInstance
                });
                poly.addListener('click', () => showNarrowRoadGoogleTooltip(segment.p2, road, evaluation));
                appState.mapPolylines.push(poly);
            });

            const centerIndex = Math.floor((road.coordinates || []).length / 2);
            const centerCoord = (road.coordinates || [])[centerIndex];
            if (!centerCoord) return;
            const marker = new google.maps.Marker({
                position: centerCoord,
                map: appState.googleMapInstance,
                label: { text: String(index + 1), color: 'white', fontWeight: 'bold' },
                title: `${road.name || 'İsimsiz Yol'} · ${formatNarrowRoadWidth(road.width)} · ${ACCESSIBILITY_STATUS_LABELS[evaluation.status]}`
            });
            marker.addListener('click', () => showNarrowRoadGoogleTooltip(centerCoord, road, evaluation));
            appState.mapMarkers.push(marker);
        } else if (appState.leafletMapInstance) {
            segments.forEach(segment => {
                const poly = L.polyline([
                    [segment.p1.lat, segment.p1.lng],
                    [segment.p2.lat, segment.p2.lng]
                ], {
                    color,
                    weight,
                    opacity: 0.95,
                    dashArray: '5, 8'
                }).addTo(appState.leafletMapInstance);

                poly.bindTooltip(createNarrowRoadTooltipElement(road, evaluation), { sticky: true });
                appState.mapPolylines.push(poly);
            });

            const centerIndex = Math.floor((road.coordinates || []).length / 2);
            const centerCoord = (road.coordinates || [])[centerIndex];
            if (!centerCoord) return;
            const marker = L.circleMarker([centerCoord.lat, centerCoord.lng], {
                radius: 12,
                fillColor: color,
                color: '#fff',
                weight: 2,
                fillOpacity: 1
            }).addTo(appState.leafletMapInstance);

            marker.bindTooltip(String(index + 1), {
                permanent: true,
                direction: 'center',
                className: 'leaflet-marker-label'
            }).openTooltip();
            marker.bindPopup(createNarrowRoadTooltipElement(road, evaluation));
            appState.mapMarkers.push(marker);
        }
    });
}

function renderNarrowRoadResults(roads = []) {
    const listContainer = document.getElementById('narrow-roads-list');
    const container = document.getElementById('narrow-roads-container');
    if (!listContainer || !container) return;

    const safeRoads = Array.isArray(roads) ? roads : [];
    const evaluations = safeRoads.map(getNarrowRoadEvaluation);
    const summary = summarizeAccessibilityStatuses(evaluations);
    const summaryElement = document.getElementById('narrow-roads-summary');

    listContainer.replaceChildren();
    if (summaryElement) {
        summaryElement.textContent = `${summary.fail} Geçmez · ${summary.risk} Riskli · ${summary.unknown} Yetersiz Veri`;
    }

    const profile = getActiveAccessibilityProfile();
    safeRoads.forEach((road, index) => {
        const evaluation = evaluations[index];
        const status = evaluation.status;
        const color = NARROW_ROAD_STATUS_COLORS[status] || NARROW_ROAD_STATUS_COLORS.unknown;
        const card = document.createElement('article');
        card.className = `route-card narrow-road-card ${getAccessibilityStatusClass(status)}`;
        card.style.borderLeftColor = color;

        const header = document.createElement('div');
        header.className = 'route-card-header';
        const rankBadge = createRouteBadge(`#${index + 1}`, 'narrow-road-rank');
        rankBadge.style.color = color;
        rankBadge.style.backgroundColor = `${color}22`;
        const roadName = createSafeTextElement(document, 'span', road.name || 'İsimsiz Yol', 'route-name');
        header.appendChild(rankBadge);
        header.appendChild(roadName);
        card.appendChild(header);

        const statusRow = document.createElement('div');
        statusRow.className = `narrow-road-status ${getAccessibilityStatusClass(status)}`;
        statusRow.appendChild(createLucideIcon(ACCESSIBILITY_STATUS_ICONS[status] || ACCESSIBILITY_STATUS_ICONS.unknown));
        statusRow.appendChild(createSafeTextElement(
            document,
            'span',
            `${ACCESSIBILITY_STATUS_LABELS[status] || ACCESSIBILITY_STATUS_LABELS.unknown} · ${profile.name}`
        ));
        card.appendChild(statusRow);

        const meta = document.createElement('div');
        meta.className = 'route-card-meta narrow-road-meta';
        meta.appendChild(createNarrowRoadMetric(
            'scaling',
            'Genişlik',
            formatNarrowRoadWidth(road.width),
            color
        ));
        meta.appendChild(createNarrowRoadMetric(
            'database',
            'Kaynak',
            NARROW_ROAD_WIDTH_SOURCE_LABELS[evaluation.widthSource] || NARROW_ROAD_WIDTH_SOURCE_LABELS.unknown,
            '#e5e7eb'
        ));
        card.appendChild(meta);

        const reasons = document.createElement('ul');
        reasons.className = 'narrow-road-reasons';
        (Array.isArray(evaluation.reasons) ? evaluation.reasons : []).slice(0, 2).forEach(reason => {
            reasons.appendChild(createSafeTextElement(document, 'li', reason));
        });
        card.appendChild(reasons);

        const focusButton = document.createElement('button');
        focusButton.type = 'button';
        focusButton.className = 'btn btn-secondary narrow-road-focus-button';
        focusButton.appendChild(createLucideIcon('eye'));
        focusButton.appendChild(document.createTextNode(' Haritada Odaklan'));
        focusButton.addEventListener('click', event => {
            event.stopPropagation();
            fitMapBounds(Array.isArray(road.coordinates) ? road.coordinates : []);
        });
        card.appendChild(focusButton);

        card.addEventListener('click', event => {
            if (event.target.closest('button')) return;
            event.stopPropagation();
            fitMapBounds(Array.isArray(road.coordinates) ? road.coordinates : []);
        });
        listContainer.appendChild(card);
    });

    container.style.display = 'block';
    if (window.lucide) window.lucide.createIcons();
}

async function findNarrowRoadsInViewport() {
    clearNarrowRoadsAnalysis();

    if (!appState.map) {
        alert("Harita hazır değil.");
        return;
    }

    let zoom = 15;
    let south, west, north, east;

    if (appState.provider === 'google' && appState.googleMapInstance) {
        zoom = appState.googleMapInstance.getZoom();
        const bounds = appState.googleMapInstance.getBounds();
        if (!bounds) {
            alert("Harita sınırları alınamadı.");
            return;
        }
        south = bounds.getSouthWest().lat();
        west = bounds.getSouthWest().lng();
        north = bounds.getNorthEast().lat();
        east = bounds.getNorthEast().lng();
    } else if (appState.leafletMapInstance) {
        zoom = appState.leafletMapInstance.getZoom();
        const bounds = appState.leafletMapInstance.getBounds();
        south = bounds.getSouth();
        west = bounds.getWest();
        north = bounds.getNorth();
        east = bounds.getEast();
    }

    if (zoom < 14) {
        alert("Lütfen dar yolları analiz etmek için haritaya biraz daha yakınlaşın (en az sokak düzeyinde).");
        return;
    }

    const analyzeBtn = document.getElementById('find-narrow-roads-btn');
    const originalHtml = analyzeBtn.innerHTML;
    analyzeBtn.disabled = true;
    analyzeBtn.innerHTML = `<i class="animate-spin" data-lucide="loader" style="animation: spin 1s linear infinite;"></i> Analiz Ediliyor...`;
    if (window.lucide) window.lucide.createIcons();

    try {
        // Keep the existing viewport query and the six narrowest result approach.
        const query = `[out:json][timeout:25];(way(${south},${west},${north},${east})["highway"~"^tertiary$|^residential$|^living_street$|^service$|^unclassified$"];);out geom;`;
        const data = await fetchFromOverpass(query);

        if (!data.elements || data.elements.length === 0) {
            alert("Bu bölgede analiz edilebilecek yol bulunamadı.");
            analyzeBtn.disabled = false;
            analyzeBtn.innerHTML = originalHtml;
            return;
        }

        const roadsMap = {};
        data.elements.forEach(way => {
            if (way.type !== 'way' || !way.geometry || way.geometry.length < 2) return;

            const tags = way.tags || {};
            const highway = typeof tags.highway === 'string' ? tags.highway : 'unknown';
            if (highway.includes('_link') || ['motorway', 'trunk', 'primary', 'secondary'].includes(highway)) return;

            const name = tags.name || tags.ref || "İsimsiz Yol";
            const highwayConfig = CONFIG.HIGHWAY_WIDTHS[highway] || null;
            const widthInfo = resolveNarrowRoadWidth({
                widthTag: tags.width,
                lanesTag: tags.lanes,
                highwayConfig
            });
            const coords = way.geometry.map(point => ({ lat: point.lat, lng: point.lon }));
            const widthKey = widthInfo.width === null ? 'unknown' : widthInfo.width.toFixed(1);
            const key = `${name}_${widthKey}_${widthInfo.widthSource}`;

            if (!roadsMap[key]) {
                roadsMap[key] = {
                    id: way.id,
                    name,
                    width: widthInfo.width,
                    widthConfidence: widthInfo.widthConfidence,
                    widthSource: widthInfo.widthSource,
                    lanes: widthInfo.lanes,
                    highway,
                    highwayLabel: highwayConfig && highwayConfig.label ? highwayConfig.label : 'Bilinmeyen yol sınıfı',
                    surface: tags.surface || "Belirtilmemiş",
                    maxspeed: tags.maxspeed || "Belirtilmemiş",
                    slopeAvailable: false,
                    maxAbsSlope: null,
                    segments: [],
                    coordinates: []
                };
            }

            for (let i = 0; i < coords.length - 1; i++) {
                roadsMap[key].segments.push({
                    p1: coords[i],
                    p2: coords[i + 1],
                    distance: haversineDistance(coords[i], coords[i + 1]),
                    slope: null
                });
            }
            roadsMap[key].coordinates.push(...coords);
        });

        const sortedRoads = Object.values(roadsMap).sort((first, second) => {
            if (first.width === null && second.width !== null) return 1;
            if (first.width !== null && second.width === null) return -1;
            return (first.width ?? Infinity) - (second.width ?? Infinity);
        });
        const narrowestRoads = sortedRoads.slice(0, 6);

        if (narrowestRoads.length === 0) {
            alert("Bölgede yol tespit edilemedi.");
            analyzeBtn.disabled = false;
            analyzeBtn.innerHTML = originalHtml;
            return;
        }

        appState.narrowRoadsData = narrowestRoads;
        renderNarrowRoadMapGraphics(appState.narrowRoadsData);
        renderNarrowRoadResults(appState.narrowRoadsData);
    } catch (err) {
        console.error(err);
        alert("Dar yollar analiz edilirken hata oluştu: " + err.message);
    } finally {
        analyzeBtn.disabled = false;
        analyzeBtn.innerHTML = originalHtml;
        if (window.lucide) window.lucide.createIcons();
    }
}

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(reg => console.log('Service Worker registered:', reg.scope))
            .catch(err => console.log('Service Worker registration failed:', err));
    });
}
