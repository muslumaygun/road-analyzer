const test = require('node:test');
const assert = require('node:assert/strict');

const {
    calculateSlopeStats,
    createSafeTextElement,
    findFlattestRouteIndex,
    parseRoadWidth
} = require('../analysis-utils.js');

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
