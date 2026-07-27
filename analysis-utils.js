// Pure analysis helpers shared by the browser app and Node's built-in tests.

const MAX_ROAD_WIDTH_METERS = 100;

function toLocalizedNumber(value) {
    const normalized = String(value).trim().replace(',', '.');
    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
}

function isValidRoadWidth(width) {
    return Number.isFinite(width) && width > 0 && width <= MAX_ROAD_WIDTH_METERS;
}

function parseRoadWidthPart(value) {
    const part = value
        .trim()
        .toLowerCase()
        .replace(/^(?:approx(?:imately)?|about|~|ca\.)\s*/i, '');

    // Handle feet and optional inches before the generic numeric parser so
    // 12'6" is treated as one measurement rather than two values.
    const imperialMatch = part.match(
        /^([+-]?\d+(?:[.,]\d+)?)\s*(?:ft|feet|foot|'|′)\s*(?:(\d+(?:[.,]\d+)?)\s*(?:in|inch(?:es)?|"|″))?$/i
    );
    if (imperialMatch) {
        const feet = toLocalizedNumber(imperialMatch[1]);
        const inches = imperialMatch[2] === undefined ? 0 : toLocalizedNumber(imperialMatch[2]);
        if (feet === null || inches === null || feet < 0 || inches < 0 || inches >= 12) return null;

        const meters = feet * 0.3048 + inches * 0.0254;
        return isValidRoadWidth(meters) ? meters : null;
    }

    const metricMatch = part.match(
        /^([+-]?\d+(?:[.,]\d+)?)\s*(m|meter|meters|metre|metres|cm|centimeter|centimeters|centimetre|centimetres)?$/i
    );
    if (!metricMatch) return null;

    const numericValue = toLocalizedNumber(metricMatch[1]);
    if (numericValue === null || numericValue <= 0) return null;

    const unit = metricMatch[2] || 'm';
    const meters = unit.startsWith('cm') || unit.startsWith('centi')
        ? numericValue / 100
        : numericValue;

    return isValidRoadWidth(meters) ? meters : null;
}

function parseRoadWidth(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;

    const parts = String(value).split(';');
    const validValues = parts
        .map(parseRoadWidthPart)
        .filter(width => width !== null);

    return validValues.length > 0 ? Math.min(...validValues) : null;
}

function calculateSlopeStats(segments) {
    let totalDistance = 0;
    let weightedSlopeTotal = 0;
    let maxAbsSlope = 0;
    let totalClimb = 0;
    let totalDescent = 0;

    for (const segment of Array.isArray(segments) ? segments : []) {
        const distance = Number.isFinite(segment.distance) && segment.distance > 0
            ? segment.distance
            : 0;
        const slope = Number.isFinite(segment.slope) ? segment.slope : 0;
        const absSlope = Math.abs(slope);

        totalDistance += distance;
        weightedSlopeTotal += absSlope * distance;
        maxAbsSlope = Math.max(maxAbsSlope, absSlope);

        const p1Elevation = segment.p1 && segment.p1.elevation;
        const p2Elevation = segment.p2 && segment.p2.elevation;
        if (Number.isFinite(p1Elevation) && Number.isFinite(p2Elevation)) {
            const elevationDifference = p2Elevation - p1Elevation;
            if (elevationDifference > 0) totalClimb += elevationDifference;
            if (elevationDifference < 0) totalDescent += Math.abs(elevationDifference);
        }
    }

    return {
        maxAbsSlope,
        weightedAverageSlope: totalDistance > 0 ? weightedSlopeTotal / totalDistance : 0,
        totalDistance,
        totalClimb,
        totalDescent
    };
}

function findFlattestRouteIndex(routes) {
    if (!Array.isArray(routes) || routes.length === 0) return -1;

    let flattestIndex = 0;
    let minimumSlope = Number.isFinite(routes[0].maxAbsSlope) ? routes[0].maxAbsSlope : Infinity;

    routes.forEach((route, index) => {
        const routeSlope = Number.isFinite(route.maxAbsSlope) ? route.maxAbsSlope : Infinity;
        if (routeSlope < minimumSlope) {
            minimumSlope = routeSlope;
            flattestIndex = index;
        }
    });

    return flattestIndex;
}

function createSafeTextElement(documentRef, tagName, text, className = '') {
    const element = documentRef.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text === undefined || text === null ? '' : String(text);
    return element;
}

function normalizeGeocodingQuery(query) {
    return String(query).trim().toLocaleLowerCase('en-US');
}

function getReverseGeocodingCacheKey(lat, lng) {
    return `reverse:${Number(lat).toFixed(5)}:${Number(lng).toFixed(5)}`;
}

function formatCoordinateFallback(lat, lng) {
    return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

function createRateLimitedRequestQueue({
    minIntervalMs = 1000,
    now = () => Date.now(),
    wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
} = {}) {
    let queueTail = Promise.resolve();
    let lastStartedAt = null;

    function enqueue(requestFactory) {
        const request = queueTail.then(async () => {
            const elapsed = lastStartedAt === null ? minIntervalMs : now() - lastStartedAt;
            const waitTime = Math.max(0, minIntervalMs - elapsed);
            if (waitTime > 0) await wait(waitTime);

            lastStartedAt = now();
            return requestFactory();
        });

        // Preserve the original rejection while keeping later requests runnable.
        queueTail = request.catch(() => {});
        return request;
    }

    return { enqueue };
}

function createNominatimRequestManager({
    cacheTtlMs = 60 * 1000,
    minIntervalMs = 1000,
    now = () => Date.now(),
    wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
} = {}) {
    const queue = createRateLimitedRequestQueue({ minIntervalMs, now, wait });
    const cache = new Map();
    const inFlight = new Map();

    function enqueueNominatimRequest(cacheKey, requestFactory) {
        const key = String(cacheKey);
        const cached = cache.get(key);
        if (cached && now() - cached.timestamp < cacheTtlMs) {
            return Promise.resolve(cached.value);
        }

        if (inFlight.has(key)) {
            return inFlight.get(key);
        }

        const request = queue.enqueue(async () => {
            const value = await requestFactory();
            cache.set(key, { timestamp: now(), value });
            return value;
        });

        inFlight.set(key, request);
        request.finally(() => inFlight.delete(key)).catch(() => {});
        return request;
    }

    return { enqueueNominatimRequest };
}

async function parseNominatimReverseResponse(response, fallback) {
    if (!response || !response.ok) {
        const status = response && response.status ? ` ${response.status}` : '';
        throw new Error(`Nominatim reverse HTTP Error${status}`);
    }

    const data = await response.json();
    if (!data || typeof data.display_name !== 'string' || !data.display_name.trim()) {
        return String(fallback);
    }

    return data.display_name;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        calculateSlopeStats,
        createSafeTextElement,
        createNominatimRequestManager,
        createRateLimitedRequestQueue,
        formatCoordinateFallback,
        findFlattestRouteIndex,
        getReverseGeocodingCacheKey,
        normalizeGeocodingQuery,
        parseNominatimReverseResponse,
        parseRoadWidth
    };
} else {
    Object.assign(globalThis, {
        calculateSlopeStats,
        createSafeTextElement,
        createNominatimRequestManager,
        createRateLimitedRequestQueue,
        formatCoordinateFallback,
        findFlattestRouteIndex,
        getReverseGeocodingCacheKey,
        normalizeGeocodingQuery,
        parseNominatimReverseResponse,
        parseRoadWidth
    });
}
