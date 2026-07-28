// Pure analysis helpers shared by the browser app and Node's built-in tests.

const MAX_ROAD_WIDTH_METERS = 100;
const MAX_ACCESSIBILITY_WIDTH_METERS = 100;
const MAX_ACCESSIBILITY_SLOPE_PERCENT = 100;

const ACCESSIBILITY_PROFILES = {
    caravan: {
        id: 'caravan',
        name: 'Karavan',
        icon: 'caravan',
        requiredWidth: 2.8,
        riskWidthMargin: 0.5,
        maxSlope: 12,
        riskSlopeMargin: 3
    },
    deliveryVan: {
        id: 'deliveryVan',
        name: 'Panelvan / Nakliye',
        icon: 'truck',
        requiredWidth: 2.7,
        riskWidthMargin: 0.5,
        maxSlope: 15,
        riskSlopeMargin: 3
    },
    wheelchair: {
        id: 'wheelchair',
        name: 'Tekerlekli Sandalye',
        icon: 'accessibility',
        requiredWidth: 1.2,
        riskWidthMargin: 0.3,
        maxSlope: 6,
        riskSlopeMargin: 2
    },
    stroller: {
        id: 'stroller',
        name: 'Bebek Arabası',
        icon: 'baby',
        requiredWidth: 1.2,
        riskWidthMargin: 0.3,
        maxSlope: 8,
        riskSlopeMargin: 2
    },
    bicycle: {
        id: 'bicycle',
        name: 'Bisiklet',
        icon: 'bike',
        requiredWidth: 1.5,
        riskWidthMargin: 0.4,
        maxSlope: 12,
        riskSlopeMargin: 4
    }
};

const DEFAULT_CUSTOM_ACCESSIBILITY_PROFILE = {
    id: 'custom',
    name: 'Özel Profil',
    icon: 'sliders-horizontal',
    requiredWidth: 2.8,
    riskWidthMargin: 0.5,
    maxSlope: 12,
    riskSlopeMargin: 3
};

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

function parsePositiveLaneCount(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;

    const lanes = Number(String(value).trim().replace(',', '.'));
    return Number.isFinite(lanes) && lanes > 0 && lanes <= 100 ? lanes : null;
}

function resolveNarrowRoadWidth({ widthTag, lanesTag, highwayConfig } = {}) {
    const taggedWidth = parseRoadWidth(widthTag);
    const taggedLanes = parsePositiveLaneCount(lanesTag);

    if (taggedWidth !== null) {
        return {
            width: taggedWidth,
            lanes: taggedLanes,
            widthConfidence: 'measured',
            widthSource: 'osm_width_tag'
        };
    }

    if (taggedLanes !== null) {
        const estimatedWidth = taggedLanes * 3.25;
        if (isValidRoadWidth(estimatedWidth)) {
            return {
                width: estimatedWidth,
                lanes: taggedLanes,
                widthConfidence: 'estimated',
                widthSource: 'lanes'
            };
        }
    }

    const configuredWidth = highwayConfig && typeof highwayConfig === 'object'
        ? parseRoadWidth(highwayConfig.width)
        : null;
    const configuredLanes = highwayConfig && typeof highwayConfig === 'object'
        ? parsePositiveLaneCount(highwayConfig.lanes)
        : null;

    if (configuredWidth !== null) {
        return {
            width: configuredWidth,
            lanes: configuredLanes,
            widthConfidence: 'estimated',
            widthSource: 'highway_class'
        };
    }

    return {
        width: null,
        lanes: null,
        widthConfidence: 'unknown',
        widthSource: 'unknown'
    };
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

function cloneAccessibilityProfile(profile) {
    return {
        id: profile.id,
        name: profile.name,
        icon: profile.icon,
        requiredWidth: profile.requiredWidth,
        riskWidthMargin: profile.riskWidthMargin,
        maxSlope: profile.maxSlope,
        riskSlopeMargin: profile.riskSlopeMargin
    };
}

function validateAccessibilityProfile(profile) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return false;

    const name = typeof profile.name === 'string' ? profile.name.trim() : '';
    const requiredWidth = Number(profile.requiredWidth);
    const riskWidthMargin = Number(profile.riskWidthMargin);
    const maxSlope = Number(profile.maxSlope);
    const riskSlopeMargin = Number(profile.riskSlopeMargin);

    return typeof profile.id === 'string' && profile.id.trim().length > 0 &&
        name.length > 0 && name.length <= 80 &&
        Number.isFinite(requiredWidth) && requiredWidth > 0 && requiredWidth <= MAX_ACCESSIBILITY_WIDTH_METERS &&
        Number.isFinite(riskWidthMargin) && riskWidthMargin >= 0 && riskWidthMargin <= MAX_ACCESSIBILITY_WIDTH_METERS &&
        Number.isFinite(maxSlope) && maxSlope > 0 && maxSlope <= MAX_ACCESSIBILITY_SLOPE_PERCENT &&
        Number.isFinite(riskSlopeMargin) && riskSlopeMargin >= 0 && riskSlopeMargin <= MAX_ACCESSIBILITY_SLOPE_PERCENT;
}

function getAccessibilityProfile(profileId, customProfile) {
    if (profileId === 'custom') {
        const candidate = customProfile && typeof customProfile === 'object' && !Array.isArray(customProfile)
            ? { ...DEFAULT_CUSTOM_ACCESSIBILITY_PROFILE, ...customProfile, id: 'custom' }
            : null;
        if (candidate && validateAccessibilityProfile(candidate)) {
            return cloneAccessibilityProfile(candidate);
        }
        return cloneAccessibilityProfile(DEFAULT_CUSTOM_ACCESSIBILITY_PROFILE);
    }

    const profile = ACCESSIBILITY_PROFILES[profileId] || ACCESSIBILITY_PROFILES.caravan;
    return cloneAccessibilityProfile(profile);
}

function parseAccessibilityProfileId(value, validIds = [...Object.keys(ACCESSIBILITY_PROFILES), 'custom'], fallback = 'caravan') {
    const allowedIds = Array.isArray(validIds) ? validIds.map(String) : [];
    const safeFallback = allowedIds.includes(fallback) ? fallback : allowedIds[0] || 'caravan';
    return allowedIds.includes(value) ? value : safeFallback;
}

function parseAccessibilityProfileJson(rawValue) {
    if (typeof rawValue !== 'string' || rawValue.trim() === '') return null;

    try {
        const parsed = JSON.parse(rawValue);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (error) {
        return null;
    }
}

function serializeAccessibilityProfile(profile) {
    if (!validateAccessibilityProfile(profile)) return null;

    return JSON.stringify({
        id: profile.id,
        name: profile.name.trim(),
        requiredWidth: Number(profile.requiredWidth),
        maxSlope: Number(profile.maxSlope)
    });
}

function finiteAccessibilityNumber(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function formatAccessibilityNumber(value) {
    return Number(value).toFixed(1).replace('.', ',');
}

function normalizeWidthConfidence(widthConfidence, hasWidth) {
    if (widthConfidence === 'measured' || widthConfidence === 'estimated' || widthConfidence === 'unknown') {
        return widthConfidence;
    }
    return hasWidth ? 'estimated' : 'unknown';
}

function getAccessibilityMetricStates({ profile, minWidth, maxAbsSlope, widthConfidence } = {}) {
    const safeProfile = getAccessibilityProfile(profile && profile.id, profile);
    const numericWidth = finiteAccessibilityNumber(minWidth);
    const numericSlope = finiteAccessibilityNumber(maxAbsSlope);
    const confidence = normalizeWidthConfidence(widthConfidence, numericWidth !== null && numericWidth > 0);
    const widthAvailable = numericWidth !== null && numericWidth > 0 && confidence !== 'unknown';
    const slopeAvailable = numericSlope !== null;
    const absoluteSlope = slopeAvailable ? Math.abs(numericSlope) : null;

    const widthClearance = numericWidth !== null ? numericWidth - safeProfile.requiredWidth : null;
    const slopeClearance = absoluteSlope !== null ? safeProfile.maxSlope - absoluteSlope : null;

    let widthStatus = 'unknown';
    if (widthAvailable) {
        if (widthClearance < 0) widthStatus = 'fail';
        else if (widthClearance < safeProfile.riskWidthMargin) widthStatus = 'risk';
        else widthStatus = 'pass';
    }

    let slopeStatus = 'unknown';
    if (slopeAvailable) {
        if (absoluteSlope > safeProfile.maxSlope + safeProfile.riskSlopeMargin) slopeStatus = 'fail';
        else if (absoluteSlope > safeProfile.maxSlope) slopeStatus = 'risk';
        else slopeStatus = 'pass';
    }

    return {
        profile: safeProfile,
        width: {
            value: numericWidth,
            available: widthAvailable,
            confidence,
            status: widthStatus,
            clearance: widthClearance
        },
        slope: {
            value: absoluteSlope,
            available: slopeAvailable,
            status: slopeStatus,
            clearance: slopeClearance
        }
    };
}

function getAccessibilityStatus(states) {
    const statuses = [states.width.status, states.slope.status];
    if (statuses.includes('fail')) return 'fail';
    if (statuses.includes('risk')) return 'risk';
    if (states.width.status === 'pass' && states.width.confidence === 'estimated') return 'risk';
    if (statuses.every(status => status === 'unknown')) return 'unknown';
    return 'pass';
}

function getAccessibilityRiskPenalty(clearance, margin, isSlope = false) {
    const difference = isSlope ? Math.max(0, -clearance) : Math.max(0, margin - clearance);
    const ratio = margin > 0 ? Math.min(1, difference / margin) : 1;
    return Math.round(15 + ratio * 25);
}

function calculateAccessibilityScore(input = {}) {
    const states = getAccessibilityMetricStates(input);
    const status = getAccessibilityStatus(states);
    if (status === 'unknown') return 0;

    let score = 100;

    if (!states.width.available) {
        score -= 25;
    } else if (states.width.status === 'fail') {
        score -= 60;
    } else if (states.width.status === 'risk') {
        score -= getAccessibilityRiskPenalty(
            states.width.clearance,
            states.profile.riskWidthMargin
        );
    }

    if (!states.slope.available) {
        score -= 25;
    } else if (states.slope.status === 'fail') {
        score -= 60;
    } else if (states.slope.status === 'risk') {
        score -= getAccessibilityRiskPenalty(
            states.slope.clearance,
            states.profile.riskSlopeMargin,
            true
        );
    }

    if (states.width.available && states.width.confidence === 'estimated') {
        score -= 15;
    }

    score = Math.max(0, Math.min(100, Math.round(score)));
    if (status === 'fail') return Math.min(score, 49);
    if (status === 'risk') return Math.max(30, Math.min(score, 79));
    return Math.max(70, score);
}

function evaluateAccessibility({ profile, minWidth, maxAbsSlope, widthConfidence } = {}) {
    const states = getAccessibilityMetricStates({ profile, minWidth, maxAbsSlope, widthConfidence });
    const reasons = [];

    if (!states.width.available) {
        reasons.push(states.width.confidence === 'unknown' && states.width.value !== null
            ? 'Genişlik güven seviyesi bilinmiyor.'
            : 'Genişlik verisi yok.');
    } else if (states.width.status === 'fail') {
        reasons.push(
            `Tahmini en dar nokta profil ihtiyacından ${formatAccessibilityNumber(Math.abs(states.width.clearance))} m daha dar.`
        );
    } else if (states.width.status === 'risk') {
        reasons.push(
            `Genişlik güvenlik payı yalnızca ${formatAccessibilityNumber(states.width.clearance)} m.`
        );
    }

    if (states.width.available && states.width.confidence === 'estimated') {
        reasons.push('Genişlik gerçek ölçüm değil, yol sınıfından tahmin edildi.');
    }

    if (!states.slope.available) {
        reasons.push('Eğim verisi yok.');
    } else if (states.slope.status === 'risk') {
        reasons.push(
            `Maksimum eğim %${formatAccessibilityNumber(states.slope.value)}; profil sınırı %${formatAccessibilityNumber(states.profile.maxSlope)}.`
        );
    } else if (states.slope.status === 'fail') {
        reasons.push(
            `Maksimum eğim %${formatAccessibilityNumber(states.slope.value)}; profil risk sınırı %${formatAccessibilityNumber(states.profile.maxSlope + states.profile.riskSlopeMargin)} aşıldı.`
        );
    }

    const status = getAccessibilityStatus(states);
    return {
        status,
        score: calculateAccessibilityScore({ profile: states.profile, minWidth, maxAbsSlope, widthConfidence }),
        reasons,
        metrics: {
            widthClearance: states.width.clearance,
            slopeClearance: states.slope.clearance
        },
        widthConfidence: states.width.confidence
    };
}

function normalizeNarrowRoadWidthSource(widthSource, widthConfidence) {
    const allowedSources = ['osm_width_tag', 'lanes', 'highway_class', 'unknown'];
    if (widthConfidence === 'measured') {
        return widthSource === 'osm_width_tag' ? widthSource : 'osm_width_tag';
    }
    if (widthConfidence === 'estimated') {
        return widthSource === 'lanes' || widthSource === 'highway_class'
            ? widthSource
            : 'highway_class';
    }
    return allowedSources.includes(widthSource) && widthSource === 'unknown' ? widthSource : 'unknown';
}

function getNarrowRoadWidthReasonPrefix(widthSource) {
    if (widthSource === 'osm_width_tag') return 'OSM genişlik etiketi';
    if (widthSource === 'lanes') return 'Şerit sayısından tahmin edilen genişlik';
    if (widthSource === 'highway_class') return 'Yol sınıfından tahmin edilen genişlik';
    return 'Genişlik';
}

function getNarrowRoadEstimatedWidthReason(widthSource) {
    if (widthSource === 'lanes') return 'Genişlik şerit sayısından tahmin edildi.';
    if (widthSource === 'highway_class') return 'Genişlik yol sınıfından tahmin edildi.';
    return 'Genişlik yol veya şerit bilgisinden tahmin edildi.';
}

function evaluateNarrowRoadAccessibility({ profile, width, widthConfidence, widthSource } = {}) {
    const profileId = typeof profile === 'string' ? profile : profile && profile.id;
    const profileObject = profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : undefined;
    const safeProfile = getAccessibilityProfile(profileId, profileObject);
    const numericWidth = finiteAccessibilityNumber(width);
    const validWidth = numericWidth !== null && isValidRoadWidth(numericWidth);
    const confidence = validWidth
        ? normalizeWidthConfidence(widthConfidence, true)
        : 'unknown';
    const source = normalizeNarrowRoadWidthSource(widthSource, confidence);
    const widthClearance = validWidth ? numericWidth - safeProfile.requiredWidth : null;
    const reasons = [];
    let status = 'unknown';

    if (!validWidth || confidence === 'unknown') {
        reasons.push('Genişlik verisi yok.');
    } else if (widthClearance < 0) {
        reasons.push(
            `${getNarrowRoadWidthReasonPrefix(source)} profil ihtiyacından ${formatAccessibilityNumber(Math.abs(widthClearance))} m daha dar.`
        );
        status = 'fail';
    } else if (widthClearance < safeProfile.riskWidthMargin) {
        reasons.push(`Genişlik güvenlik payı yalnızca ${formatAccessibilityNumber(widthClearance)} m.`);
        status = 'risk';
    } else if (confidence === 'estimated') {
        reasons.push(getNarrowRoadEstimatedWidthReason(source));
        status = 'risk';
    } else {
        reasons.push('OSM genişlik etiketi profil ihtiyacını karşılıyor.');
        status = 'unknown';
    }

    reasons.push('Eğim bu taramada değerlendirilmedi.');

    return {
        status,
        score: status === 'unknown'
            ? null
            : calculateAccessibilityScore({
                profile: safeProfile,
                minWidth: numericWidth,
                maxAbsSlope: null,
                widthConfidence: confidence
            }),
        reasons,
        widthConfidence: confidence,
        widthSource: source,
        metrics: {
            widthClearance
        }
    };
}

function summarizeAccessibilityStatuses(evaluations) {
    const summary = { fail: 0, risk: 0, unknown: 0, pass: 0 };
    for (const evaluation of Array.isArray(evaluations) ? evaluations : []) {
        if (!evaluation || typeof evaluation !== 'object') continue;
        const status = ['fail', 'risk', 'unknown', 'pass'].includes(evaluation.status)
            ? evaluation.status
            : 'unknown';
        summary[status] += 1;
    }
    return summary;
}

function getAccessibilityRefreshTarget({
    mode,
    hasSelectedRoad,
    hasRoutes,
    hasRouteStart,
    hasRouteEnd,
    hasNarrowRoads
} = {}) {
    if (mode === 'click' && hasSelectedRoad) return 'road';
    if (mode === 'route' && hasRoutes && hasRouteStart && hasRouteEnd) return 'routes';
    if (mode === 'narrow' && hasNarrowRoads) return 'narrowRoads';
    return 'none';
}

function resetCalculatedRouteResults(state = {}) {
    return {
        ...state,
        routesData: [],
        selectedRouteIndex: 0
    };
}

function resetNarrowRoadResults(state = {}) {
    return {
        ...state,
        narrowRoadsData: []
    };
}

function evaluateAdvancedRouteFilters({ minWidth, maxAbsSlope, minWidthFilter, maxSlopeFilter } = {}) {
    const widthLimit = finiteAccessibilityNumber(minWidthFilter);
    const slopeLimit = finiteAccessibilityNumber(maxSlopeFilter);
    const widthFilterActive = widthLimit !== null && widthLimit > 2;
    const slopeFilterActive = slopeLimit !== null && slopeLimit < 25;

    if (!widthFilterActive && !slopeFilterActive) {
        return { status: 'inactive', reasons: [] };
    }

    let hasFailure = false;
    let hasUnknown = false;
    const reasons = [];

    if (widthFilterActive) {
        const width = finiteAccessibilityNumber(minWidth);
        if (width === null || width <= 0) {
            hasUnknown = true;
            reasons.push('genişlik verisi yok');
        } else if (width < widthLimit) {
            hasFailure = true;
            reasons.push(`genişlik filtresi: ${formatAccessibilityNumber(widthLimit)} m altında`);
        }
    }

    if (slopeFilterActive) {
        const slope = finiteAccessibilityNumber(maxAbsSlope);
        if (slope === null) {
            hasUnknown = true;
            reasons.push('eğim verisi yok');
        } else if (Math.abs(slope) > slopeLimit) {
            hasFailure = true;
            reasons.push(`eğim filtresi: %${formatAccessibilityNumber(slopeLimit)} üzerinde`);
        }
    }

    return {
        status: hasFailure ? 'fail' : hasUnknown ? 'unknown' : 'pass',
        reasons
    };
}

function formatWidthConfidenceText({ widthConfidence, width, minWidth, maxWidth } = {}) {
    const numericWidth = finiteAccessibilityNumber(width);
    const numericMinWidth = finiteAccessibilityNumber(minWidth);
    const numericMaxWidth = finiteAccessibilityNumber(maxWidth);

    if (widthConfidence === 'measured') {
        const measuredWidth = numericWidth ?? numericMinWidth ?? numericMaxWidth;
        return measuredWidth === null
            ? 'Genişlik verisi yok'
            : `OSM genişlik etiketi: ${formatAccessibilityNumber(measuredWidth)} m`;
    }

    if (widthConfidence === 'estimated') {
        const lowerWidth = numericMinWidth ?? numericWidth ?? numericMaxWidth;
        const upperWidth = numericMaxWidth ?? numericWidth ?? numericMinWidth;
        return lowerWidth === null || upperWidth === null
            ? 'Genişlik verisi yok'
            : `Tahmini aralık: ${formatAccessibilityNumber(lowerWidth)} m - ${formatAccessibilityNumber(upperWidth)} m`;
    }

    return 'Genişlik verisi yok';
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
        ACCESSIBILITY_PROFILES,
        calculateSlopeStats,
        calculateAccessibilityScore,
        createSafeTextElement,
        createNominatimRequestManager,
        createRateLimitedRequestQueue,
        DEFAULT_CUSTOM_ACCESSIBILITY_PROFILE,
        evaluateAccessibility,
        evaluateAdvancedRouteFilters,
        evaluateNarrowRoadAccessibility,
        formatCoordinateFallback,
        formatWidthConfidenceText,
        findFlattestRouteIndex,
        getAccessibilityProfile,
        getAccessibilityRefreshTarget,
        getReverseGeocodingCacheKey,
        normalizeGeocodingQuery,
        parseAccessibilityProfileId,
        parseAccessibilityProfileJson,
        parseNominatimReverseResponse,
        parseRoadWidth,
        resetNarrowRoadResults,
        resetCalculatedRouteResults,
        resolveNarrowRoadWidth,
        serializeAccessibilityProfile,
        summarizeAccessibilityStatuses,
        validateAccessibilityProfile
    };
} else {
    Object.assign(globalThis, {
        ACCESSIBILITY_PROFILES,
        calculateSlopeStats,
        calculateAccessibilityScore,
        createSafeTextElement,
        createNominatimRequestManager,
        createRateLimitedRequestQueue,
        DEFAULT_CUSTOM_ACCESSIBILITY_PROFILE,
        evaluateAccessibility,
        evaluateAdvancedRouteFilters,
        evaluateNarrowRoadAccessibility,
        formatCoordinateFallback,
        formatWidthConfidenceText,
        findFlattestRouteIndex,
        getAccessibilityProfile,
        getAccessibilityRefreshTarget,
        getReverseGeocodingCacheKey,
        normalizeGeocodingQuery,
        parseAccessibilityProfileId,
        parseAccessibilityProfileJson,
        parseNominatimReverseResponse,
        parseRoadWidth,
        resetNarrowRoadResults,
        resetCalculatedRouteResults,
        resolveNarrowRoadWidth,
        serializeAccessibilityProfile,
        summarizeAccessibilityStatuses,
        validateAccessibilityProfile
    });
}
