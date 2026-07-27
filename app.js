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
    
    // Calculated Routes
    routesData: [],
    selectedRouteIndex: 0,
    
    // Active selection metadata
    selectedRoadInfo: null
};

const NOMINATIM_CACHE_TTL_MS = 60 * 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1000;
const nominatimCache = new Map();
const nominatimInFlight = new Map();
let nominatimQueue = Promise.resolve();
let lastNominatimRequestAt = 0;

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

// Load settings from localStorage
function loadSettings() {
    let savedProvider = localStorage.getItem('ra_provider');
    // Migrate old 'osm' value to 'osm_standard' to ensure immediate loading
    if (savedProvider === 'osm' || !savedProvider) {
        savedProvider = 'osm_standard';
        localStorage.setItem('ra_provider', 'osm_standard');
    }
    appState.provider = savedProvider;
    appState.googleApiKey = localStorage.getItem('ra_google_api_key') || '';
    appState.defaultLoc = localStorage.getItem('ra_default_loc') || 'istanbul';
    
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
    
    localStorage.setItem('ra_provider', provider);
    localStorage.setItem('ra_google_api_key', key);
    localStorage.setItem('ra_default_loc', defLoc);
    
    // Reload page to apply new settings and reload maps
    window.location.reload();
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

function normalizeGeocodingQuery(query) {
    return query.trim().toLocaleLowerCase('en-US');
}

function wait(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function fetchNominatimResults(query) {
    const cacheKey = normalizeGeocodingQuery(query);
    const cached = nominatimCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < NOMINATIM_CACHE_TTL_MS) {
        return Promise.resolve(cached.results);
    }

    if (nominatimInFlight.has(cacheKey)) {
        return nominatimInFlight.get(cacheKey);
    }

    const request = nominatimQueue.then(async () => {
        const waitTime = Math.max(0, lastNominatimRequestAt + NOMINATIM_MIN_INTERVAL_MS - Date.now());
        if (waitTime > 0) await wait(waitTime);
        lastNominatimRequestAt = Date.now();

        const response = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1`
        );
        if (!response.ok) throw new Error(`Nominatim HTTP Error ${response.status}`);

        const data = await response.json();
        const results = data.map(item => ({
            name: item.display_name,
            lat: parseFloat(item.lat),
            lng: parseFloat(item.lon)
        }));
        nominatimCache.set(cacheKey, { timestamp: Date.now(), results });
        return results;
    });

    // Keep the queue alive after a failed request while still propagating the
    // original error to the caller.
    nominatimQueue = request.catch(() => {});
    nominatimInFlight.set(cacheKey, request);
    request.finally(() => nominatimInFlight.delete(cacheKey)).catch(() => {});
    return request;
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
        localStorage.removeItem('ra_provider');
        localStorage.removeItem('ra_google_api_key');
        localStorage.removeItem('ra_default_loc');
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
    try {
        if (appState.provider === 'google' && appState.googleApiKey && window.google) {
            const geocoder = new google.maps.Geocoder();
            const res = await new Promise((resolve) => {
                geocoder.geocode({ location: { lat, lng } }, (results, status) => {
                    if (status === 'OK' && results[0]) {
                        resolve(results[0].formatted_address);
                    } else {
                        resolve(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
                    }
                });
            });
            return res;
        } else {
            const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18`);
            const data = await res.json();
            return data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        }
    } catch (err) {
        return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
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
        
        if (tags.width) {
            width = parseRoadWidth(tags.width);
        }
        if (tags.lanes) {
            lanes = parseInt(tags.lanes);
        }
        
        // Fallback defaults from configuration
        const widthConfig = CONFIG.HIGHWAY_WIDTHS[highwayType] || CONFIG.HIGHWAY_WIDTHS.residential;
        if (width === null) {
            width = lanes ? lanes * 3.25 : widthConfig.width;
        }
        if (!lanes) {
            lanes = widthConfig.lanes;
        }
        
        // Fetch elevations from Open-Meteo
        const latsStr = closestWay.geometry.map(p => p.lat).join(',');
        const lnsStr = closestWay.geometry.map(p => p.lon).join(',');
        const elevRes = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${latsStr}&longitude=${lnsStr}`);
        const elevData = await elevRes.json();
        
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
            segments: processedSegments,
            coordinates
        };
        
        // Render road colored segments on map
        drawColoredSegments(processedSegments, width);
        
        // Show panel details & statistics
        displayStats(processedSegments, {
            title: name,
            width,
            lanes,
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
                    maxWidth: widthAnalysis.max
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
                    maxWidth: 10.0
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
            
            if (elevData.elevation) {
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
                maxAbsSlope: slopeStats.maxAbsSlope,
                avgSlope: slopeStats.weightedAverageSlope,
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

function classifyAndLabelRoutes() {
    const listContainer = document.getElementById('alternatives-list');
    listContainer.replaceChildren();
    
    if (appState.routesData.length === 0) return;
    
    // Compare routes by maximum absolute slope, estimated width, and distance.
    const flattestIndex = findFlattestRouteIndex(appState.routesData);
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
        const maxAbsSlope = Number.isFinite(route.maxAbsSlope) ? route.maxAbsSlope : 0;
        const avgSlope = Number.isFinite(route.avgSlope) ? route.avgSlope : 0;

        const header = document.createElement('div');
        header.className = 'route-card-header';
        const nameTag = createSafeTextElement(document, 'span', route.name, 'route-name-tag');
        const duration = createSafeTextElement(document, 'span', `${Math.round(route.duration / 60)} dk`, 'route-duration');
        
        if (idx === 0) {
            card.classList.add('route-default');
            nameTag.appendChild(createRouteBadge('En Hızlı', 'badge-default'));
        }
        if (idx === flattestIndex && idx !== 0) {
            card.classList.add('route-flat');
            nameTag.appendChild(createRouteBadge(`En Düz (%${maxAbsSlope.toFixed(1)})`, 'badge-flat'));
        } else if (idx === flattestIndex) {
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
        metaRow.appendChild(createRouteMetaItem('trending-up', `Max: %${maxAbsSlope.toFixed(1)}`));
        metaRow.appendChild(createRouteMetaItem('activity', `Ort: %${avgSlope.toFixed(1)}`));
        metaRow.appendChild(createRouteMetaItem('scaling', `Tahmini Gen: ${route.avgWidth.toFixed(1)}m`));
        card.appendChild(metaRow);
        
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
        
        const isTooNarrow = minWidthFilter > 2 && route.minWidth < minWidthFilter;
        const isTooSteep = maxSlopeFilter < 25 && route.maxAbsSlope > maxSlopeFilter;
        
        const badgeSpan = document.createElement('span');
        badgeSpan.className = 'route-badge constraint-badge';
        
        if (isTooNarrow || isTooSteep) {
            card.style.opacity = '0.55';
            card.style.borderLeft = '4px solid #ef4444';
            
            let reason = [];
            if (isTooNarrow) reason.push(`Dar (${route.minWidth.toFixed(1)}m)`);
            if (isTooSteep) reason.push(`Dik (%${route.maxAbsSlope.toFixed(1)})`);
            
            badgeSpan.style.backgroundColor = 'rgba(239, 68, 68, 0.15)';
            badgeSpan.style.color = '#f87171';
            badgeSpan.textContent = `⚠️ Uygun Değil (${reason.join(', ')})`;
        } else {
            card.style.opacity = '1';
            card.style.borderLeft = '4px solid #10b981';
            
            badgeSpan.style.backgroundColor = 'rgba(16, 185, 129, 0.15)';
            badgeSpan.style.color = '#34d399';
            badgeSpan.textContent = '✓ Kriterlere Uygun';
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
        lanes: Math.round(selectedRoute.avgWidth / 3.25),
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
    widthVal.textContent = metadata.width.toFixed(1);
    widthDetail.textContent = `Şerit sayısı: ${metadata.lanes}`;
    
    const minW = metadata.minWidth !== undefined ? metadata.minWidth : metadata.width;
    const maxW = metadata.maxWidth !== undefined ? metadata.maxWidth : metadata.width;
    const rangeEl = document.getElementById('stat-width-range');
    if (rangeEl) {
        rangeEl.textContent = `Tahmini aralık: ${minW.toFixed(1)}m - ${maxW.toFixed(1)}m`;
    }
    
    // 3. Slope stats
    const maxSlope = slopeStats.maxAbsSlope;
    const avgSlope = slopeStats.weightedAverageSlope;
    
    maxSlopeVal.textContent = maxSlope.toFixed(1);
    maxSlopeDesc.textContent = `Yükseklik Farkı: ${Math.round(slopeStats.totalClimb)}m ▲ | ${Math.round(slopeStats.totalDescent)}m ▼`;
    
    avgSlopeVal.textContent = avgSlope.toFixed(1);
    avgSlopeDesc.textContent = getSlopeCategoryText(avgSlope);
    
    // 4. Metadata
    titleElement.textContent = metadata.title;
    typeVal.textContent = metadata.highwayLabel;
    surfaceVal.textContent = metadata.surface;
    speedVal.textContent = metadata.maxspeed;
    
    // Make dashboard container visible
    document.getElementById('stats-panel').style.display = 'block';
    
    // Sync Banner for mobile view
    const banner = document.getElementById('mobile-info-banner');
    document.getElementById('banner-title').textContent = metadata.title;
    document.getElementById('banner-desc').textContent = `Max Eğim: %${maxSlope.toFixed(1)} | Genişlik: ${metadata.width.toFixed(1)}m`;
    banner.style.display = 'flex';
}

function hideStats() {
    document.getElementById('stats-panel').style.display = 'none';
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
    document.getElementById('narrow-roads-container').style.display = 'none';
    document.getElementById('narrow-roads-list').innerHTML = '';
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
        // Query to get ways inside current bounding box
        // Limit query to standard residential, neighborhood, and service roads for cleaner results
        const query = `[out:json][timeout:25];(way(${south},${west},${north},${east})["highway"~"^tertiary$|^residential$|^living_street$|^service$|^unclassified$"];);out geom;`;
        
        const data = await fetchFromOverpass(query);
        
        if (!data.elements || data.elements.length === 0) {
            alert("Bu bölgede analiz edilebilecek yol bulunamadı.");
            analyzeBtn.disabled = false;
            analyzeBtn.innerHTML = originalHtml;
            return;
        }
        
        // Group ways by name and resolve their physical widths
        const roadsMap = {};
        
        data.elements.forEach(way => {
            if (way.type !== 'way' || !way.geometry || way.geometry.length < 2) return;
            
            const tags = way.tags || {};
            const highway = tags.highway || 'residential';
            
            // Skip link roads and major highways to focus on actual neighborhood/residential roads
            if (highway.includes('_link') || ['motorway', 'trunk', 'primary', 'secondary'].includes(highway)) return;
            
            const name = tags.name || tags.ref || "İsimsiz Yol";
            
            // Width resolution
            let width = 6.0; // Default
            let lanes = 1;
            
            const highwayConfig = CONFIG.HIGHWAY_WIDTHS[highway] || CONFIG.HIGHWAY_WIDTHS.residential;
            
            if (tags.width) {
                const parsedWidth = parseRoadWidth(tags.width);
                if (parsedWidth !== null) width = parsedWidth;
            } else if (tags.lanes) {
                const parsedLanes = parseInt(tags.lanes);
                if (!isNaN(parsedLanes)) {
                    lanes = parsedLanes;
                    width = lanes * 3.25;
                }
            } else {
                width = highwayConfig.width;
                lanes = highwayConfig.lanes;
            }
            
            // Format coordinates
            const coords = way.geometry.map(p => ({ lat: p.lat, lng: p.lon }));
            
            // Group segments by name (and width if we want to differentiate segments of same street)
            const key = `${name}_${width.toFixed(1)}`;
            
            if (!roadsMap[key]) {
                roadsMap[key] = {
                    name: name,
                    width: width,
                    highway: highway,
                    highwayLabel: highwayConfig.label,
                    surface: tags.surface || "Belirtilmemiş",
                    maxspeed: tags.maxspeed || "Belirtilmemiş",
                    segments: [],
                    coordinates: []
                };
            }
            
            // Add segments
            for (let i = 0; i < coords.length - 1; i++) {
                roadsMap[key].segments.push({
                    p1: coords[i],
                    p2: coords[i+1],
                    distance: haversineDistance(coords[i], coords[i+1]),
                    slope: 0 // Mock slope since we don't fetch elevation for all
                });
            }
            roadsMap[key].coordinates.push(...coords);
        });
        
        // Convert to array and sort by width ascending (narrowest first)
        const sortedRoads = Object.values(roadsMap).sort((a, b) => a.width - b.width);
        
        // Take top 6 narrowest roads
        const narrowestRoads = sortedRoads.slice(0, 6);
        
        if (narrowestRoads.length === 0) {
            alert("Bölgede yol tespit edilemedi.");
            analyzeBtn.disabled = false;
            analyzeBtn.innerHTML = originalHtml;
            return;
        }
        
        // Clear old graphics
        clearPolylines();
        
        // Draw narrow roads on map with a distinct pulsing style (bright violet/purple)
        narrowestRoads.forEach((road, index) => {
            // Draw path line on map
            const color = '#a855f7'; // Violet/Purple
            const weight = 6;
            
            if (appState.provider === 'google' && appState.googleMapInstance) {
                road.segments.forEach(seg => {
                    const poly = new google.maps.Polyline({
                        path: [
                            { lat: seg.p1.lat, lng: seg.p1.lng },
                            { lat: seg.p2.lat, lng: seg.p2.lng }
                        ],
                        strokeColor: color,
                        strokeOpacity: 0.9,
                        strokeWeight: weight,
                        map: appState.googleMapInstance
                    });
                    appState.mapPolylines.push(poly);
                });
                
                // Add marker with label in center
                const centerIdx = Math.floor(road.coordinates.length / 2);
                const centerCoord = road.coordinates[centerIdx];
                const marker = new google.maps.Marker({
                    position: centerCoord,
                    map: appState.googleMapInstance,
                    label: { text: (index + 1).toString(), color: 'white', fontWeight: 'bold' },
                    title: `${road.name} (${road.width.toFixed(1)}m)`
                });
                appState.mapMarkers.push(marker);
                
            } else if (appState.leafletMapInstance) {
                road.segments.forEach(seg => {
                    const poly = L.polyline([
                        [seg.p1.lat, seg.p1.lng],
                        [seg.p2.lat, seg.p2.lng]
                    ], {
                        color: color,
                        weight: weight,
                        opacity: 0.95,
                        dashArray: '5, 8'
                    }).addTo(appState.leafletMapInstance);
                    
                    poly.bindTooltip(createSafeTextElement(document, 'span', `${road.name} (${road.width.toFixed(1)}m)`), {
                        sticky: true
                    });
                    
                    appState.mapPolylines.push(poly);
                });
                
                // Add circle marker at the center
                const centerIdx = Math.floor(road.coordinates.length / 2);
                const centerCoord = road.coordinates[centerIdx];
                const marker = L.circleMarker([centerCoord.lat, centerCoord.lng], {
                    radius: 12,
                    fillColor: '#8b5cf6',
                    color: '#fff',
                    weight: 2,
                    fillOpacity: 1
                }).addTo(appState.leafletMapInstance);
                
                marker.bindTooltip((index + 1).toString(), {
                    permanent: true,
                    direction: 'center',
                    className: 'leaflet-marker-label'
                }).openTooltip();
                
                appState.mapMarkers.push(marker);
            }
        });
        
        // Generate list UI in sidebar
        const listContainer = document.getElementById('narrow-roads-list');
        listContainer.innerHTML = '';
        
        narrowestRoads.forEach((road, index) => {
            const card = document.createElement('div');
            card.className = 'route-card';
            card.style.cssText = 'border-left: 4px solid #a855f7; margin-bottom: 8px; cursor: pointer;';

            const header = document.createElement('div');
            header.className = 'route-card-header';
            const rankBadge = createRouteBadge(`#${index + 1}`);
            rankBadge.style.backgroundColor = 'rgba(168, 85, 247, 0.15)';
            rankBadge.style.color = '#c084fc';
            const roadName = createSafeTextElement(document, 'span', road.name, 'route-name');
            roadName.style.fontWeight = '600';
            header.appendChild(rankBadge);
            header.appendChild(roadName);
            card.appendChild(header);

            const meta = document.createElement('div');
            meta.className = 'route-card-meta';
            meta.style.cssText = 'margin-top: 6px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px;';
            meta.appendChild(createNarrowRoadMetric('scaling', 'Tahmini genişlik', `${road.width.toFixed(1)}m`, '#a855f7'));
            meta.appendChild(createNarrowRoadMetric('info', 'Tip', road.highwayLabel, '#fff'));
            card.appendChild(meta);

            const focusButton = document.createElement('button');
            focusButton.className = 'btn btn-secondary';
            focusButton.style.cssText = 'width: 100%; margin-top: 8px; padding: 6px; font-size: 0.8rem; display: flex; align-items: center; justify-content: center; gap: 4px;';
            focusButton.appendChild(createLucideIcon('eye'));
            focusButton.appendChild(document.createTextNode(' Haritada Odaklan'));
            card.appendChild(focusButton);
            
            // Add click event to focus
            card.addEventListener('click', (e) => {
                e.stopPropagation();
                fitMapBounds(road.coordinates);
            });
            
            listContainer.appendChild(card);
        });
        
        document.getElementById('narrow-roads-container').style.display = 'block';
        if (window.lucide) window.lucide.createIcons();
        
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
