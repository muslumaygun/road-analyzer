const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
    ACCESSIBILITY_PROFILES,
    calculateSlopeStats,
    calculateAccessibilityScore,
    createSafeTextElement,
    createNominatimRequestManager,
    createRateLimitedRequestQueue,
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
} = require('../analysis-utils.js');

function accessibilityInput(overrides = {}) {
    return {
        profile: getAccessibilityProfile('caravan'),
        minWidth: 3.5,
        maxAbsSlope: 5,
        widthConfidence: 'measured',
        ...overrides
    };
}

function createFakeClock() {
    let current = 0;

    return {
        now: () => current,
        wait: async milliseconds => {
            current += milliseconds;
        },
        advance: milliseconds => {
            current += milliseconds;
        },
        value: () => current
    };
}

function loadReverseGeocode(fetchImpl) {
    const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    const context = {
        ...require('../analysis-utils.js'),
        console,
        document: { addEventListener() {} },
        fetch: fetchImpl,
        navigator: {},
        window: {}
    };

    vm.runInNewContext(`${appSource}\nthis.__reverseGeocode = reverseGeocode;`, context);
    return context.__reverseGeocode;
}

test('flattest route uses maximum absolute slope', () => {
    const routes = [
        { maxAbsSlope: calculateSlopeStats([{ slope: -18, distance: 100 }]).maxAbsSlope },
        { maxAbsSlope: calculateSlopeStats([{ slope: 5, distance: 100 }]).maxAbsSlope }
    ];

    assert.equal(findFlattestRouteIndex(routes), 1);
});

test('negative segment slope fails a maximum absolute slope filter', () => {
    const maxAbsSlope = calculateSlopeStats([{ slope: -20, distance: 100 }]).maxAbsSlope;
    assert.equal(maxAbsSlope > 10, true);
});

test('calculates a length-weighted average slope', () => {
    const stats = calculateSlopeStats([
        { slope: 2, distance: 100 },
        { slope: 10, distance: 300 }
    ]);

    assert.equal(stats.weightedAverageSlope, 8);
});

test('returns zero average slope for zero total distance', () => {
    const stats = calculateSlopeStats([
        { slope: 20, distance: 0 },
        { slope: -10, distance: 0 }
    ]);

    assert.equal(stats.weightedAverageSlope, 0);
});

test('parses comma decimal road widths', () => {
    assert.equal(parseRoadWidth('3,5'), 3.5);
});

test('parses centimeters as meters', () => {
    assert.equal(parseRoadWidth('350 cm'), 3.5);
});

test('parses metric units with a suffix', () => {
    assert.equal(parseRoadWidth('3.5 m'), 3.5);
});

test('parses imperial road widths', () => {
    assert.equal(parseRoadWidth('12 ft'), 12 * 0.3048);
    assert.equal(parseRoadWidth('12\'6"'), 12 * 0.3048 + 6 * 0.0254);
});

test('parses feet-only and approximate metric widths', () => {
    assert.equal(parseRoadWidth("12'"), 12 * 0.3048);
    assert.equal(parseRoadWidth('approx 4'), 4);
});

test('uses the minimum valid value for semicolon-separated widths', () => {
    assert.equal(parseRoadWidth('3.5;4'), 3.5);
});

test('rejects invalid, zero, negative, and unrealistic widths', () => {
    assert.equal(parseRoadWidth('not a width'), null);
    assert.equal(parseRoadWidth('0'), null);
    assert.equal(parseRoadWidth('-3'), null);
    assert.equal(parseRoadWidth('1000 m'), null);
});

test('safe text helper keeps HTML input as text', () => {
    const fakeDocument = {
        createElement() {
            return { className: '', textContent: '' };
        }
    };
    const element = createSafeTextElement(fakeDocument, 'span', '<img src=x onerror=alert(1)>');

    assert.equal(element.textContent, '<img src=x onerror=alert(1)>');
});

test('forward and reverse keys share one global Nominatim queue', async () => {
    const clock = createFakeClock();
    const starts = [];
    const manager = createNominatimRequestManager({
        now: clock.now,
        wait: clock.wait,
        minIntervalMs: 1000
    });

    const forward = manager.enqueueNominatimRequest(
        `search:${normalizeGeocodingQuery('Istanbul')}`,
        () => {
            starts.push({ type: 'forward', at: clock.value() });
            return 'forward';
        }
    );
    const reverse = manager.enqueueNominatimRequest(
        getReverseGeocodingCacheKey(41.0082, 28.9784),
        () => {
            starts.push({ type: 'reverse', at: clock.value() });
            return 'reverse';
        }
    );

    assert.deepEqual(await Promise.all([forward, reverse]), ['forward', 'reverse']);
    assert.deepEqual(starts, [
        { type: 'forward', at: 0 },
        { type: 'reverse', at: 1000 }
    ]);
});

test('different queued requests obey the injected minimum interval', async () => {
    const clock = createFakeClock();
    const starts = [];
    const queue = createRateLimitedRequestQueue({
        minIntervalMs: 500,
        now: clock.now,
        wait: clock.wait
    });

    await Promise.all([
        queue.enqueue(() => starts.push(clock.value())),
        queue.enqueue(() => starts.push(clock.value())),
        queue.enqueue(() => starts.push(clock.value()))
    ]);

    assert.deepEqual(starts, [0, 500, 1000]);
});

test('concurrent requests with the same cache key run only once', async () => {
    const clock = createFakeClock();
    const manager = createNominatimRequestManager({ now: clock.now, wait: clock.wait });
    let calls = 0;

    const first = manager.enqueueNominatimRequest('search:same', async () => {
        calls += 1;
        return 'result';
    });
    const second = manager.enqueueNominatimRequest('search:same', async () => {
        calls += 1;
        return 'unexpected';
    });

    assert.deepEqual(await Promise.all([first, second]), ['result', 'result']);
    assert.equal(calls, 1);
});

test('successful Nominatim results are served from the cache', async () => {
    const clock = createFakeClock();
    const manager = createNominatimRequestManager({ now: clock.now, wait: clock.wait });
    let calls = 0;

    const first = await manager.enqueueNominatimRequest('search:cached', () => {
        calls += 1;
        return { value: 'cached' };
    });
    const second = await manager.enqueueNominatimRequest('search:cached', () => {
        calls += 1;
        return { value: 'new' };
    });

    assert.equal(second, first);
    assert.equal(calls, 1);
});

test('expired Nominatim cache entries trigger a new request', async () => {
    const clock = createFakeClock();
    const manager = createNominatimRequestManager({
        cacheTtlMs: 1000,
        now: clock.now,
        wait: clock.wait
    });
    let calls = 0;

    await manager.enqueueNominatimRequest('search:expired', () => ++calls);
    clock.advance(1001);
    await manager.enqueueNominatimRequest('search:expired', () => ++calls);

    assert.equal(calls, 2);
});

test('a failed request does not stop the shared queue', async () => {
    const clock = createFakeClock();
    const starts = [];
    const manager = createNominatimRequestManager({ now: clock.now, wait: clock.wait });
    let attempts = 0;

    await assert.rejects(
        manager.enqueueNominatimRequest('search:failure', () => {
            attempts += 1;
            starts.push(clock.value());
            throw new Error('simulated failure');
        }),
        /simulated failure/
    );

    const retry = await manager.enqueueNominatimRequest('search:failure', () => {
        attempts += 1;
        starts.push(clock.value());
        return 'recovered';
    });
    const next = await manager.enqueueNominatimRequest('reverse:next', () => {
        starts.push(clock.value());
        return 'next';
    });

    assert.equal(retry, 'recovered');
    assert.equal(next, 'next');
    assert.equal(attempts, 2);
    assert.deepEqual(starts, [0, 1000, 2000]);
});

test('reverse cache keys normalize coordinates to five decimals', () => {
    const first = getReverseGeocodingCacheKey(41.123456, 28.987654);
    const second = getReverseGeocodingCacheKey(41.123459, 28.987651);

    assert.equal(first, 'reverse:41.12346:28.98765');
    assert.equal(second, first);
});

test('missing reverse display_name returns the coordinate fallback', async () => {
    const fallback = formatCoordinateFallback(41, 29);
    const result = await parseNominatimReverseResponse({
        ok: true,
        async json() {
            return { address: {} };
        }
    }, fallback);

    assert.equal(result, fallback);
});

test('malformed reverse JSON produces a coordinate fallback', async () => {
    const fallback = formatCoordinateFallback(41, 29);
    const reverseGeocode = loadReverseGeocode(async () => ({
        ok: true,
        async json() {
            throw new Error('malformed JSON');
        }
    }));

    assert.equal(await reverseGeocode(41, 29), fallback);
});

test('reverse HTTP errors produce a safe coordinate fallback', async () => {
    const fallback = formatCoordinateFallback(41, 29);
    const reverseGeocode = loadReverseGeocode(async () => ({
        ok: false,
        status: 503,
        async json() {
            return {};
        }
    }));

    assert.equal(await reverseGeocode(41, 29), fallback);
});

test('ready accessibility profile is returned with its product assumptions', () => {
    const profile = getAccessibilityProfile('wheelchair');

    assert.equal(profile.id, 'wheelchair');
    assert.equal(profile.requiredWidth, ACCESSIBILITY_PROFILES.wheelchair.requiredWidth);
    assert.equal(profile.maxSlope, 6);
});

test('unknown accessibility profile falls back to caravan', () => {
    assert.equal(getAccessibilityProfile('does-not-exist').id, 'caravan');
});

test('valid custom accessibility profile is accepted', () => {
    const custom = {
        id: 'custom',
        name: 'Küçük araç',
        requiredWidth: 2.1,
        riskWidthMargin: 0.4,
        maxSlope: 10,
        riskSlopeMargin: 2
    };

    assert.equal(validateAccessibilityProfile(custom), true);
    assert.equal(getAccessibilityProfile('custom', custom).name, 'Küçük araç');
});

test('negative custom width is rejected', () => {
    assert.equal(validateAccessibilityProfile({
        id: 'custom',
        name: 'Geçersiz',
        requiredWidth: -1,
        riskWidthMargin: 0.5,
        maxSlope: 10,
        riskSlopeMargin: 2
    }), false);
});

test('zero and excessive custom slope values are rejected safely', () => {
    const base = {
        id: 'custom',
        name: 'Eğim testi',
        requiredWidth: 2,
        riskWidthMargin: 0.5,
        riskSlopeMargin: 2
    };

    assert.equal(validateAccessibilityProfile({ ...base, maxSlope: 0 }), false);
    assert.equal(validateAccessibilityProfile({ ...base, maxSlope: 101 }), false);
});

test('broken custom profile data returns a safe default without throwing', () => {
    assert.doesNotThrow(() => getAccessibilityProfile('custom', parseAccessibilityProfileJson('{bad json')));
    assert.equal(getAccessibilityProfile('custom', parseAccessibilityProfileJson('{bad json')).id, 'custom');
});

test('width below the required threshold is fail', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ minWidth: 2.7 })).status, 'fail');
});

test('width exactly at the requirement is risk while the margin is positive', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ minWidth: 2.8 })).status, 'risk');
});

test('width inside the risk margin remains risk', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ minWidth: 3.0 })).status, 'risk');
});

test('measured width with the full safety margin passes', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ minWidth: 3.3 })).status, 'pass');
});

test('mathematically sufficient estimated width is downgraded to risk', () => {
    const result = evaluateAccessibility(accessibilityInput({
        minWidth: 3.5,
        widthConfidence: 'estimated'
    }));

    assert.equal(result.status, 'risk');
    assert.equal(result.reasons.includes('Genişlik gerçek ölçüm değil, yol sınıfından tahmin edildi.'), true);
});

test('unknown width leaves the decision to the available slope and adds a reason', () => {
    const result = evaluateAccessibility(accessibilityInput({
        minWidth: null,
        widthConfidence: 'unknown',
        maxAbsSlope: 5
    }));

    assert.equal(result.status, 'pass');
    assert.equal(result.reasons.includes('Genişlik verisi yok.'), true);
});

test('slope below the profile limit is pass', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ maxAbsSlope: 12 })).status, 'pass');
});

test('slope between the limit and risk boundary is risk', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ maxAbsSlope: 13 })).status, 'risk');
});

test('slope beyond the risk boundary is fail', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ maxAbsSlope: 16 })).status, 'fail');
});

test('signed negative slope is evaluated by absolute value', () => {
    const result = evaluateAccessibility(accessibilityInput({ maxAbsSlope: -16 }));

    assert.equal(result.status, 'fail');
    assert.equal(result.metrics.slopeClearance, -4);
});

test('width pass and slope pass produce pass', () => {
    assert.equal(evaluateAccessibility(accessibilityInput()).status, 'pass');
});

test('width risk and slope pass produce risk', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ minWidth: 2.8 })).status, 'risk');
});

test('risk score stays within the declared score range', () => {
    const result = evaluateAccessibility(accessibilityInput({ minWidth: 2.8, maxAbsSlope: 15 }));

    assert.equal(result.status, 'risk');
    assert.ok(result.score >= 30 && result.score <= 79);
});

test('width pass and slope fail produce fail', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ maxAbsSlope: 16 })).status, 'fail');
});

test('width fail and slope risk still produce fail', () => {
    assert.equal(evaluateAccessibility(accessibilityInput({ minWidth: 2.7, maxAbsSlope: 13 })).status, 'fail');
});

test('missing width and slope produce unknown', () => {
    const result = evaluateAccessibility(accessibilityInput({
        minWidth: null,
        maxAbsSlope: null,
        widthConfidence: 'unknown'
    }));

    assert.equal(result.status, 'unknown');
    assert.equal(result.score, 0);
});

test('accessibility reasons are deterministic', () => {
    const first = evaluateAccessibility(accessibilityInput({ minWidth: 2.8, maxAbsSlope: 13 }));
    const second = evaluateAccessibility(accessibilityInput({ minWidth: 2.8, maxAbsSlope: 13 }));

    assert.deepEqual(second.reasons, first.reasons);
});

test('accessibility score never falls below zero', () => {
    const score = calculateAccessibilityScore(accessibilityInput({ minWidth: 0, maxAbsSlope: 100 }));

    assert.ok(score >= 0);
});

test('accessibility score never exceeds one hundred', () => {
    const score = calculateAccessibilityScore(accessibilityInput());

    assert.ok(score <= 100);
});

test('fail result cannot produce a misleadingly high score', () => {
    const result = evaluateAccessibility(accessibilityInput({ minWidth: 2, maxAbsSlope: 16 }));

    assert.equal(result.status, 'fail');
    assert.ok(result.score <= 49);
});

test('estimated width scores lower than measured width', () => {
    const measured = calculateAccessibilityScore(accessibilityInput({ widthConfidence: 'measured' }));
    const estimated = calculateAccessibilityScore(accessibilityInput({ widthConfidence: 'estimated' }));

    assert.ok(estimated < measured);
});

test('identical accessibility inputs produce an identical score', () => {
    const first = calculateAccessibilityScore(accessibilityInput({ minWidth: 3.1, maxAbsSlope: 12.5 }));
    const second = calculateAccessibilityScore(accessibilityInput({ minWidth: 3.1, maxAbsSlope: 12.5 }));

    assert.equal(second, first);
});

test('valid custom profile storage serializes and loads', () => {
    const custom = {
        id: 'custom',
        name: 'Özel Karavan',
        requiredWidth: 2.4,
        riskWidthMargin: 0.5,
        maxSlope: 11,
        riskSlopeMargin: 3
    };
    const stored = serializeAccessibilityProfile(custom);
    const loaded = parseAccessibilityProfileJson(stored);

    assert.equal(typeof stored, 'string');
    assert.equal(loaded.name, 'Özel Karavan');
    assert.equal(loaded.requiredWidth, 2.4);
    assert.equal(getAccessibilityProfile('custom', loaded).maxSlope, 11);
    assert.equal(getAccessibilityProfile('custom', loaded).riskWidthMargin, 0.5);
});

test('malformed accessibility JSON returns null', () => {
    assert.equal(parseAccessibilityProfileJson('{not-json'), null);
});

test('unknown stored profile id resolves to the safe default', () => {
    const validIds = [...Object.keys(ACCESSIBILITY_PROFILES), 'custom'];

    assert.equal(parseAccessibilityProfileId('old-profile', validIds, 'caravan'), 'caravan');
    assert.equal(parseAccessibilityProfileId('custom', validIds, 'caravan'), 'custom');
});

test('route mode refresh target wins over a stale selected road', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasSelectedRoad: true,
        hasRoutes: true,
        hasRouteStart: true,
        hasRouteEnd: true
    }), 'routes');
});

test('click mode refresh target selects a valid road over route data', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'click',
        hasSelectedRoad: true,
        hasRoutes: true
    }), 'road');
});

test('narrow mode does not refresh a stale road or route result', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'narrow',
        hasSelectedRoad: true,
        hasRoutes: true
    }), 'none');
});

test('both advanced route filters at their unlimited values are inactive', () => {
    assert.deepEqual(evaluateAdvancedRouteFilters({
        minWidth: 1,
        maxAbsSlope: 100,
        minWidthFilter: 2,
        maxSlopeFilter: 25
    }), { status: 'inactive', reasons: [] });
});

test('active width filter passes when route width is sufficient', () => {
    assert.equal(evaluateAdvancedRouteFilters({
        minWidth: 4,
        maxAbsSlope: 100,
        minWidthFilter: 3,
        maxSlopeFilter: 25
    }).status, 'pass');
});

test('active slope filter is unknown when route slope data is missing', () => {
    const result = evaluateAdvancedRouteFilters({
        minWidth: 4,
        maxAbsSlope: null,
        minWidthFilter: 2,
        maxSlopeFilter: 10
    });

    assert.equal(result.status, 'unknown');
    assert.deepEqual(result.reasons, ['eğim verisi yok']);
});

test('active slope filter fails when route slope exceeds the limit', () => {
    assert.equal(evaluateAdvancedRouteFilters({
        minWidth: 4,
        maxAbsSlope: 12,
        minWidthFilter: 2,
        maxSlopeFilter: 10
    }).status, 'fail');
});

test('one failed active advanced filter makes the combined result fail', () => {
    const result = evaluateAdvancedRouteFilters({
        minWidth: 2.5,
        maxAbsSlope: 5,
        minWidthFilter: 3,
        maxSlopeFilter: 10
    });

    assert.equal(result.status, 'fail');
    assert.equal(result.reasons.length, 1);
});

test('inactive advanced filters do not produce a green pass state for failing route data', () => {
    const result = evaluateAdvancedRouteFilters({
        minWidth: 1,
        maxAbsSlope: 100,
        minWidthFilter: 2,
        maxSlopeFilter: 25
    });

    assert.equal(result.status, 'inactive');
});

test('measured width confidence text uses the OSM label', () => {
    assert.equal(formatWidthConfidenceText({
        widthConfidence: 'measured',
        width: 3.5,
        minWidth: 3.5,
        maxWidth: 3.5
    }), 'OSM genişlik etiketi: 3,5 m');
});

test('estimated width confidence text uses the estimated range', () => {
    assert.equal(formatWidthConfidenceText({
        widthConfidence: 'estimated',
        minWidth: 4.5,
        maxWidth: 10
    }), 'Tahmini aralık: 4,5 m - 10,0 m');
});

test('unknown width confidence text does not invent a measurement', () => {
    assert.equal(formatWidthConfidenceText({
        widthConfidence: 'unknown',
        width: null,
        minWidth: null,
        maxWidth: null
    }), 'Genişlik verisi yok');
});

test('route refresh target is none when the start point is missing', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasRoutes: true,
        hasRouteStart: false,
        hasRouteEnd: true
    }), 'none');
});

test('route refresh target is none when the end point is missing', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasRoutes: true,
        hasRouteStart: true,
        hasRouteEnd: false
    }), 'none');
});

test('route refresh target is routes only with both route points', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasRoutes: true,
        hasRouteStart: true,
        hasRouteEnd: true
    }), 'routes');
});

test('stale route data without a current route context is not refreshed', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasRoutes: true,
        hasRouteStart: false,
        hasRouteEnd: false
    }), 'none');
});

test('route result reset clears calculated routes', () => {
    const reset = resetCalculatedRouteResults({
        routesData: [{ name: 'old route' }],
        selectedRouteIndex: 2
    });

    assert.deepEqual(reset.routesData, []);
});

test('route result reset returns the selected route index to zero', () => {
    const reset = resetCalculatedRouteResults({
        routesData: [{ name: 'old route' }],
        selectedRouteIndex: 3
    });

    assert.equal(reset.selectedRouteIndex, 0);
});

test('route result reset preserves route start and end points', () => {
    const routeStart = { lat: 41, lng: 29 };
    const routeEnd = { lat: 41.1, lng: 29.1 };
    const reset = resetCalculatedRouteResults({
        routesData: [{ name: 'old route' }],
        selectedRouteIndex: 1,
        routeStart,
        routeEnd
    });

    assert.equal(reset.routeStart, routeStart);
    assert.equal(reset.routeEnd, routeEnd);
});

test('active route refresh context keeps route data available', () => {
    const routesData = [{ name: 'active route' }];
    const state = {
        routesData,
        routeStart: { lat: 41, lng: 29 },
        routeEnd: { lat: 41.1, lng: 29.1 }
    };

    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasRoutes: state.routesData.length > 0,
        hasRouteStart: Boolean(state.routeStart),
        hasRouteEnd: Boolean(state.routeEnd)
    }), 'routes');
    assert.equal(state.routesData, routesData);
});

test('click mode still selects the current road assessment', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'click',
        hasSelectedRoad: true,
        hasRoutes: true,
        hasRouteStart: false,
        hasRouteEnd: false
    }), 'road');
});

test('narrow mode never selects a stale route assessment', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'narrow',
        hasRoutes: true,
        hasRouteStart: true,
        hasRouteEnd: true
    }), 'none');
});

test('valid OSM narrow-road width is measured from the width tag', () => {
    assert.deepEqual(resolveNarrowRoadWidth({ widthTag: '3.5', lanesTag: '2' }), {
        width: 3.5,
        lanes: 2,
        widthConfidence: 'measured',
        widthSource: 'osm_width_tag'
    });
});

test('comma decimal narrow-road width is parsed correctly', () => {
    assert.equal(resolveNarrowRoadWidth({ widthTag: '3,5' }).width, 3.5);
});

test('invalid width falls back to a valid positive lanes estimate', () => {
    assert.deepEqual(resolveNarrowRoadWidth({ widthTag: 'unknown', lanesTag: '2' }), {
        width: 6.5,
        lanes: 2,
        widthConfidence: 'estimated',
        widthSource: 'lanes'
    });
});

test('invalid or negative lanes fall back to the highway class', () => {
    const result = resolveNarrowRoadWidth({
        widthTag: 'not-a-width',
        lanesTag: '-1',
        highwayConfig: { width: 4, lanes: 1 }
    });

    assert.equal(result.widthConfidence, 'estimated');
    assert.equal(result.widthSource, 'highway_class');
    assert.equal(result.width, 4);
});

test('highway class fallback is estimated and source-labelled', () => {
    assert.deepEqual(resolveNarrowRoadWidth({
        highwayConfig: { width: 5.5, lanes: 2 }
    }), {
        width: 5.5,
        lanes: 2,
        widthConfidence: 'estimated',
        widthSource: 'highway_class'
    });
});

test('missing narrow-road width data returns unknown', () => {
    assert.deepEqual(resolveNarrowRoadWidth(), {
        width: null,
        lanes: null,
        widthConfidence: 'unknown',
        widthSource: 'unknown'
    });
});

test('invalid OSM width is never labelled as measured', () => {
    const result = resolveNarrowRoadWidth({ widthTag: '0', lanesTag: '0' });

    assert.notEqual(result.widthConfidence, 'measured');
    assert.equal(result.widthSource, 'unknown');
});

test('measured narrow road below the profile requirement fails', () => {
    const result = evaluateNarrowRoadAccessibility({
        profile: 'caravan',
        width: 2.4,
        widthConfidence: 'measured',
        widthSource: 'osm_width_tag'
    });

    assert.equal(result.status, 'fail');
    assert.equal(Number(result.metrics.widthClearance.toFixed(1)), -0.4);
});

test('measured narrow road in the width risk margin is risk', () => {
    assert.equal(evaluateNarrowRoadAccessibility({
        profile: 'caravan',
        width: 3,
        widthConfidence: 'measured',
        widthSource: 'osm_width_tag'
    }).status, 'risk');
});

test('sufficient estimated narrow-road width remains risk', () => {
    const result = evaluateNarrowRoadAccessibility({
        profile: 'caravan',
        width: 3.5,
        widthConfidence: 'estimated',
        widthSource: 'highway_class'
    });

    assert.equal(result.status, 'risk');
    assert.equal(result.reasons.includes('Genişlik yol sınıfından tahmin edildi.'), true);
});

test('sufficient measured width is unknown when narrow-road slope is unavailable', () => {
    const result = evaluateNarrowRoadAccessibility({
        profile: 'caravan',
        width: 3.5,
        widthConfidence: 'measured',
        widthSource: 'osm_width_tag'
    });

    assert.equal(result.status, 'unknown');
    assert.equal(result.reasons.includes('OSM genişlik etiketi profil ihtiyacını karşılıyor.'), true);
});

test('missing narrow-road width is unknown', () => {
    const result = evaluateNarrowRoadAccessibility({
        profile: 'caravan',
        width: null,
        widthConfidence: 'unknown',
        widthSource: 'unknown'
    });

    assert.equal(result.status, 'unknown');
    assert.equal(result.metrics.widthClearance, null);
});

test('narrow-road width failure stays fail despite missing slope', () => {
    const result = evaluateNarrowRoadAccessibility({
        profile: getAccessibilityProfile('caravan'),
        width: 2.4,
        widthConfidence: 'measured',
        widthSource: 'osm_width_tag'
    });

    assert.equal(result.status, 'fail');
    assert.equal(result.reasons.includes('Eğim bu taramada değerlendirilmedi.'), true);
});

test('unknown narrow-road result has no user-facing score', () => {
    const result = evaluateNarrowRoadAccessibility({ width: 3.5, widthConfidence: 'measured' });

    assert.equal(result.status, 'unknown');
    assert.equal(result.score, null);
});

test('narrow-road reasons are deterministic', () => {
    const input = {
        profile: 'caravan',
        width: 3,
        widthConfidence: 'estimated',
        widthSource: 'lanes'
    };

    assert.deepEqual(
        evaluateNarrowRoadAccessibility(input).reasons,
        evaluateNarrowRoadAccessibility(input).reasons
    );
});

test('narrow-road evaluation does not mutate its input', () => {
    const input = {
        profile: { ...getAccessibilityProfile('caravan') },
        width: 3.5,
        widthConfidence: 'measured',
        widthSource: 'osm_width_tag'
    };
    const before = JSON.stringify(input);

    evaluateNarrowRoadAccessibility(input);

    assert.equal(JSON.stringify(input), before);
});

test('narrow mode refreshes stored road assessments', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'narrow',
        hasNarrowRoads: true
    }), 'narrowRoads');
});

test('narrow mode does not refresh without stored road data', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'narrow',
        hasNarrowRoads: false
    }), 'none');
});

test('route refresh rules remain unchanged when narrow data also exists', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'route',
        hasRoutes: true,
        hasRouteStart: true,
        hasRouteEnd: true,
        hasNarrowRoads: true
    }), 'routes');
});

test('click refresh rules remain unchanged when narrow data also exists', () => {
    assert.equal(getAccessibilityRefreshTarget({
        mode: 'click',
        hasSelectedRoad: true,
        hasNarrowRoads: true
    }), 'road');
});

test('narrow refresh target does not mutate stored road data', () => {
    const narrowRoadsData = [{ id: 1, width: 3.5 }];
    const state = { narrowRoadsData };

    assert.equal(getAccessibilityRefreshTarget({
        mode: 'narrow',
        hasNarrowRoads: state.narrowRoadsData.length > 0
    }), 'narrowRoads');
    assert.equal(state.narrowRoadsData, narrowRoadsData);
});

test('narrow-road reset helper clears stored results', () => {
    const reset = resetNarrowRoadResults({
        narrowRoadsData: [{ id: 1 }],
        routeStart: { lat: 41, lng: 29 }
    });

    assert.deepEqual(reset.narrowRoadsData, []);
    assert.deepEqual(reset.routeStart, { lat: 41, lng: 29 });
});

test('narrow-road status summary counts fail risk and unknown', () => {
    assert.deepEqual(summarizeAccessibilityStatuses([
        { status: 'fail' },
        { status: 'risk' },
        { status: 'risk' },
        { status: 'unknown' }
    ]), { fail: 1, risk: 2, unknown: 1, pass: 0 });
});

test('empty narrow-road status summary contains only zeroes', () => {
    assert.deepEqual(summarizeAccessibilityStatuses([]), { fail: 0, risk: 0, unknown: 0, pass: 0 });
});

test('unexpected summary status is handled as unknown', () => {
    assert.equal(summarizeAccessibilityStatuses([{ status: 'not-a-status' }]).unknown, 1);
});

test('identical narrow-road evaluations produce an identical summary', () => {
    const evaluations = [{ status: 'fail' }, { status: 'risk' }, { status: 'unknown' }];

    assert.deepEqual(summarizeAccessibilityStatuses(evaluations), summarizeAccessibilityStatuses(evaluations));
});
