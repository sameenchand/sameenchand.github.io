// node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const lab = require('../lab.js');

const close = (actual, expected, tolerance, label) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${label || 'value'}: got ${actual}, wanted ${expected} ± ${tolerance}`);

test('normal cdf matches table values', () => {
    close(lab.normCdf(0), 0.5, 1e-7);
    close(lab.normCdf(1.96), 0.9750021, 1e-6);
    close(lab.normCdf(-1), 0.1586553, 1e-6);
});

test('Black–Scholes reproduces the textbook at-the-money call', () => {
    // S = K = 100, r = 5%, sigma = 20%, T = 1
    const call = lab.blackScholes({ spot: 100, strike: 100, rate: 0.05, vol: 0.2, years: 1 });
    close(call.price, 10.4506, 1e-3, 'call');
    close(call.delta, 0.6368, 1e-3, 'delta');
});

test('put and call satisfy parity', () => {
    const p = { spot: 105, strike: 95, rate: 0.03, vol: 0.35, years: 0.5 };
    const call = lab.blackScholes({ ...p, type: 'call' }).price;
    const put = lab.blackScholes({ ...p, type: 'put' }).price;
    close(call - put, p.spot - p.strike * Math.exp(-p.rate * p.years), 1e-9);
});

test('Monte Carlo lands within three standard errors of the closed form', () => {
    const p = { spot: 100, strike: 110, rate: 0.04, vol: 0.25, years: 1 };
    for (const type of ['call', 'put']) {
        const exact = lab.blackScholes({ ...p, type }).price;
        const mc = lab.monteCarlo({ ...p, type, samples: 200000, seed: 7 });
        assert.ok(Math.abs(mc.price - exact) < 3 * mc.stderr, `${type}: ${mc.price} vs ${exact}, se ${mc.stderr}`);
    }
});

test('standard error shrinks like one over root n', () => {
    const p = { spot: 100, strike: 100, rate: 0.05, vol: 0.2, years: 1 };
    const small = lab.monteCarlo({ ...p, samples: 10000, seed: 3 });
    const large = lab.monteCarlo({ ...p, samples: 160000, seed: 3 });
    close(small.stderr / large.stderr, 4, 0.3, 'ratio');
});

test('antithetic sampling cuts the error for the same sample count', () => {
    const p = { spot: 100, strike: 100, rate: 0.05, vol: 0.2, years: 1, samples: 50000, seed: 11 };
    const plain = lab.monteCarlo(p);
    const paired = lab.monteCarlo({ ...p, antithetic: true });
    assert.ok(paired.stderr < plain.stderr * 0.75, `${paired.stderr} vs ${plain.stderr}`);
});

test('same seed gives the same estimate', () => {
    const p = { spot: 100, strike: 100, rate: 0.05, vol: 0.2, years: 1, samples: 5000, seed: 42 };
    assert.equal(lab.monteCarlo(p).price, lab.monteCarlo(p).price);
});

test('risk shares sum to one', () => {
    const cov = lab.covariance([0.2, 0.1, 0.4], [[1, 0.3, 0.5], [0.3, 1, -0.2], [0.5, -0.2, 1]]);
    const shares = lab.riskShares([0.5, 0.3, 0.2], cov);
    close(shares.reduce((s, x) => s + x, 0), 1, 1e-12);
});

test('two uncorrelated assets: portfolio vol and inverse-variance minimum', () => {
    const cov = lab.covariance([0.1, 0.2], [[1, 0], [0, 1]]);
    close(lab.portfolioVol([0.5, 0.5], cov), Math.sqrt(0.25 * 0.01 + 0.25 * 0.04), 1e-12);
    const w = lab.minVolWeights(cov);
    close(w[0], 0.8, 1e-4, 'low-vol weight'); // (1/0.01) / (1/0.01 + 1/0.04)
    close(w[1], 0.2, 1e-4, 'high-vol weight');
});

test('minimum volatility stays long-only when the unconstrained answer would short', () => {
    // highly correlated pair: the unconstrained minimum shorts the riskier one
    const cov = lab.covariance([0.1, 0.3], [[1, 0.9], [0.9, 1]]);
    const w = lab.minVolWeights(cov);
    close(w[0], 1, 1e-6);
    close(w[1], 0, 1e-6);
});

test('projection onto the simplex', () => {
    assert.deepEqual(lab.projectToSimplex([0.2, 0.3, 0.5]), [0.2, 0.3, 0.5]);
    const w = lab.projectToSimplex([2, -1, 0.5]);
    close(w.reduce((s, x) => s + x, 0), 1, 1e-12);
    assert.ok(w.every(x => x >= 0));
});

test('risk parity equalises risk shares', () => {
    const cov = lab.covariance(
        [0.16, 0.26, 0.07, 0.15, 0.60],
        [[1, 0.85, -0.10, 0.05, 0.35],
         [0.85, 1, -0.05, 0.05, 0.40],
         [-0.10, -0.05, 1, 0.25, 0],
         [0.05, 0.05, 0.25, 1, 0.10],
         [0.35, 0.40, 0, 0.10, 1]]);
    const w = lab.riskParityWeights(cov);
    close(w.reduce((s, x) => s + x, 0), 1, 1e-9);
    lab.riskShares(w, cov).forEach(share => close(share, 0.2, 1e-6, 'share'));
});

test('uncorrelated risk parity is inverse volatility', () => {
    const cov = lab.covariance([0.1, 0.2, 0.4], [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    const w = lab.riskParityWeights(cov);
    const expected = [10, 5, 2.5].map(x => x / 17.5);
    w.forEach((x, i) => close(x, expected[i], 1e-6));
});

test('efficient frontier runs from minimum volatility to the highest-return asset', () => {
    const vols = [0.16, 0.26, 0.07, 0.15, 0.60];
    const mu = [0.07, 0.09, 0.035, 0.04, 0.15];
    const cov = lab.covariance(vols,
        [[1, 0.85, -0.10, 0.05, 0.35],
         [0.85, 1, -0.05, 0.05, 0.40],
         [-0.10, -0.05, 1, 0.25, 0],
         [0.05, 0.05, 0.25, 1, 0.10],
         [0.35, 0.40, 0, 0.10, 1]]);
    const frontier = lab.efficientFrontier(cov, mu);
    const minVol = lab.portfolioVol(lab.minVolWeights(cov), cov);

    close(frontier[0].vol, minVol, 2e-4, 'left end');
    close(frontier[frontier.length - 1].weights[4], 1, 1e-6, 'right end is all in the 15% asset');
    for (let i = 1; i < frontier.length; i++) {
        assert.ok(frontier[i].vol >= frontier[i - 1].vol - 1e-9, 'volatility rises along the frontier');
        assert.ok(frontier[i].ret >= frontier[i - 1].ret - 1e-9, 'so does return');
    }
});

test('no random long-only portfolio beats the frontier', () => {
    const cov = lab.covariance([0.16, 0.26, 0.07], [[1, 0.85, -0.1], [0.85, 1, -0.05], [-0.1, -0.05, 1]]);
    const mu = [0.07, 0.09, 0.035];
    const frontier = lab.efficientFrontier(cov, mu, 200);
    const uniform = lab.mulberry32(5);
    for (let k = 0; k < 500; k++) {
        const w = lab.randomWeights(3, uniform);
        close(w.reduce((s, x) => s + x, 0), 1, 1e-12);
        const vol = lab.portfolioVol(w, cov);
        const ret = w.reduce((s, x, i) => s + x * mu[i], 0);
        if (vol < frontier[0].vol) continue;
        // the frontier is increasing, so its first point at or beyond this risk bounds what this risk can earn
        const ceiling = frontier.find(pt => pt.vol >= vol) || frontier[frontier.length - 1];
        assert.ok(ret <= ceiling.ret + 1e-6, `portfolio at ${vol} / ${ret} beats the frontier's ${ceiling.ret}`);
    }
});

test('frontier interpolation hits the solved points and stays between neighbours', () => {
    const cov = lab.covariance([0.16, 0.26, 0.07], [[1, 0.85, -0.1], [0.85, 1, -0.05], [-0.1, -0.05, 1]]);
    const frontier = lab.efficientFrontier(cov, [0.07, 0.09, 0.035], 60);
    close(lab.frontierReturnAt(frontier, frontier[20].vol), frontier[20].ret, 1e-12);
    const mid = (frontier[20].vol + frontier[21].vol) / 2;
    const value = lab.frontierReturnAt(frontier, mid);
    assert.ok(value >= frontier[20].ret && value <= frontier[21].ret);
    assert.equal(lab.frontierReturnAt(frontier, 0), frontier[0].ret);
    assert.equal(lab.frontierReturnAt(frontier, 9), frontier[59].ret);
});
