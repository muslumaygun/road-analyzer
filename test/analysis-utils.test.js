const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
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
} = require('../analysis-utils.js');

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
