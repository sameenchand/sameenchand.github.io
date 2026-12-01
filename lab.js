// Lab page: risk attribution and a Monte Carlo option pricer.
// The maths sits in LabMath as pure functions so test/lab.test.js can run it under node.

const LabMath = (() => {
    // small seeded generator, same one the hero chart uses
    function mulberry32(seed) {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // standard normal draws by Box–Muller, two per pair of uniforms
    function normalSource(seed) {
        const uniform = mulberry32(seed);
        let spare = null;
        return () => {
            if (spare !== null) { const z = spare; spare = null; return z; }
            let u = 0;
            while (u === 0) u = uniform();
            const r = Math.sqrt(-2 * Math.log(u));
            const theta = 2 * Math.PI * uniform();
            spare = r * Math.sin(theta);
            return r * Math.cos(theta);
        };
    }

    // Abramowitz & Stegun 7.1.26, absolute error under 1.5e-7
    function erf(x) {
        const sign = x < 0 ? -1 : 1;
        const ax = Math.abs(x);
        const t = 1 / (1 + 0.3275911 * ax);
        const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
        return sign * (1 - poly * Math.exp(-ax * ax));
    }

    const normCdf = x => 0.5 * (1 + erf(x / Math.SQRT2));

    // ── portfolio risk ──────────────────────────────────────────────────────

    function covariance(vols, corr) {
        return vols.map((vi, i) => vols.map((vj, j) => corr[i][j] * vi * vj));
    }

    const matVec = (m, v) => m.map(row => row.reduce((sum, x, j) => sum + x * v[j], 0));
    const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

    function portfolioVol(weights, cov) {
        return Math.sqrt(Math.max(dot(weights, matVec(cov, weights)), 0));
    }

    // share of portfolio variance each holding supplies: w_i (Σw)_i / wᵀΣw
    function riskShares(weights, cov) {
        const marginal = matVec(cov, weights);
        const variance = dot(weights, marginal);
        if (variance <= 0) return weights.map(() => 0);
        return weights.map((w, i) => w * marginal[i] / variance);
    }

    // Euclidean projection onto {w >= 0, sum w = 1}
    function projectToSimplex(v) {
        const sorted = [...v].sort((a, b) => b - a);
        let running = 0;
        let shift = 0;
        for (let i = 0; i < sorted.length; i++) {
            running += sorted[i];
            const candidate = (running - 1) / (i + 1);
            if (sorted[i] - candidate > 0) shift = candidate;
        }
        return v.map(x => Math.max(x - shift, 0));
    }

    // long-only minimum variance by projected gradient descent
    function minVolWeights(cov, iterations = 4000) {
        const n = cov.length;
        // the largest absolute row sum bounds the top eigenvalue, which gives a safe step
        const bound = Math.max(...cov.map(row => row.reduce((s, x) => s + Math.abs(x), 0)));
        const step = 1 / (2 * bound);
        let w = new Array(n).fill(1 / n);
        for (let k = 0; k < iterations; k++) {
            const grad = matVec(cov, w).map(g => 2 * g);
            w = projectToSimplex(w.map((x, i) => x - step * grad[i]));
        }
        return w;
    }

    // weights whose risk shares are all 1/n, by a damped multiplicative update
    function riskParityWeights(cov, iterations = 3000) {
        const n = cov.length;
        let w = cov.map((row, i) => 1 / Math.sqrt(row[i]));
        let total = w.reduce((s, x) => s + x, 0);
        w = w.map(x => x / total);
        for (let k = 0; k < iterations; k++) {
            const shares = riskShares(w, cov);
            w = w.map((x, i) => x * Math.sqrt((1 / n) / Math.max(shares[i], 1e-12)));
            total = w.reduce((s, x) => s + x, 0);
            w = w.map(x => x / total);
        }
        return w;
    }

    // ── option pricing ──────────────────────────────────────────────────────

    function blackScholes({ spot, strike, rate, vol, years, type = 'call' }) {
        const sd = vol * Math.sqrt(years);
        const d1 = (Math.log(spot / strike) + (rate + vol * vol / 2) * years) / sd;
        const d2 = d1 - sd;
        const discount = Math.exp(-rate * years);
        const call = spot * normCdf(d1) - strike * discount * normCdf(d2);
        const price = type === 'call' ? call : call - spot + strike * discount; // put by parity
        const delta = type === 'call' ? normCdf(d1) : normCdf(d1) - 1;
        return { price, delta, d1, d2 };
    }

    // European option under geometric Brownian motion. Only the terminal price matters,
    // so each sample is one normal draw. With antithetic on, a sample is the mean payoff
    // of z and -z. Returns the running estimate at log-spaced checkpoints for the chart.
    function monteCarlo({ spot, strike, rate, vol, years, type = 'call', samples, seed = 1, antithetic = false }) {
        const draw = normalSource(seed);
        const drift = (rate - vol * vol / 2) * years;
        const sd = vol * Math.sqrt(years);
        const discount = Math.exp(-rate * years);
        const payoff = z => {
            const terminal = spot * Math.exp(drift + sd * z);
            return discount * Math.max(type === 'call' ? terminal - strike : strike - terminal, 0);
        };

        const checkpoints = [];
        let next = 10;
        let sum = 0;
        let sumSquares = 0;
        for (let n = 1; n <= samples; n++) {
            const z = draw();
            const x = antithetic ? (payoff(z) + payoff(-z)) / 2 : payoff(z);
            sum += x;
            sumSquares += x * x;
            if (n >= next || n === samples) {
                const mean = sum / n;
                const variance = n > 1 ? Math.max((sumSquares - n * mean * mean) / (n - 1), 0) : 0;
                checkpoints.push({ n, mean, stderr: Math.sqrt(variance / n) });
                next = Math.ceil(next * 1.12);
            }
        }
        const last = checkpoints[checkpoints.length - 1];
        return { price: last.mean, stderr: last.stderr, checkpoints };
    }

    return {
        mulberry32, normalSource, erf, normCdf,
        covariance, portfolioVol, riskShares, projectToSimplex, minVolWeights, riskParityWeights,
        blackScholes, monteCarlo,
    };
})();

if (typeof module === 'object' && module.exports) module.exports = LabMath;

// ── Page ───────────────────────────────────────────────────────────────────────
if (typeof document !== 'undefined') (() => {
    const pct = (x, digits = 1) => (x * 100).toFixed(digits) + '%';
    const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

    // ── fig. 1: risk attribution ────────────────────────────────────────────
    // Round, made-up inputs. They are in the right neighbourhood for each asset class
    // but they are not estimated from any price history.
    const ASSETS = [
        { name: 'Broad equity', vol: 0.16 },
        { name: 'Tech equity',  vol: 0.26 },
        { name: 'Treasuries',   vol: 0.07 },
        { name: 'Gold',         vol: 0.15 },
        { name: 'Crypto',       vol: 0.60 },
    ];
    const CORR = [
        [ 1.00,  0.85, -0.10, 0.05, 0.35],
        [ 0.85,  1.00, -0.05, 0.05, 0.40],
        [-0.10, -0.05,  1.00, 0.25, 0.00],
        [ 0.05,  0.05,  0.25, 1.00, 0.10],
        [ 0.35,  0.40,  0.00, 0.10, 1.00],
    ];
    const START = [40, 25, 20, 5, 10];
    const COV = LabMath.covariance(ASSETS.map(a => a.vol), CORR);

    const rowsEl = document.getElementById('risk-rows');
    if (rowsEl) {
        const volEl      = document.getElementById('risk-vol');
        const naiveEl    = document.getElementById('risk-naive');
        const topEl      = document.getElementById('risk-top');
        const sentenceEl = document.getElementById('risk-sentence');

        rowsEl.innerHTML = ASSETS.map((a, i) => `
            <div class="risk-row">
                <label class="risk-name" for="risk-w-${i}">${a.name}<small>σ ${pct(a.vol, 0)}</small></label>
                <input type="range" id="risk-w-${i}" min="0" max="100" step="0.1" value="${START[i]}">
                <div class="risk-bars">
                    <div class="risk-bar"><span class="bar bar-capital"></span><output></output></div>
                    <div class="risk-bar"><span class="bar bar-risk"></span><output></output></div>
                </div>
            </div>`).join('');

        const sliders = [...rowsEl.querySelectorAll('input')];
        const rows    = [...rowsEl.querySelectorAll('.risk-row')];

        // a loaded preset keeps its exact weights until a slider moves; the sliders only hold one decimal
        let loaded = null;

        function weights() {
            if (loaded) return loaded;
            const raw = sliders.map(s => Number(s.value));
            const total = raw.reduce((s, x) => s + x, 0);
            return total > 0 ? raw.map(x => x / total) : raw.map(() => 1 / raw.length);
        }

        function update() {
            const w = weights();
            const shares = LabMath.riskShares(w, COV);
            const vol = LabMath.portfolioVol(w, COV);
            const naive = w.reduce((s, x, i) => s + x * ASSETS[i].vol, 0);
            // bars share one scale so capital and risk can be compared by eye
            const scale = Math.max(...w, ...shares.map(Math.abs), 0.01);

            rows.forEach((row, i) => {
                const [capital, risk] = row.querySelectorAll('.risk-bar');
                capital.querySelector('.bar').style.width = (w[i] / scale * 100) + '%';
                capital.querySelector('output').textContent = pct(w[i]);
                risk.querySelector('.bar').style.width = (Math.max(shares[i], 0) / scale * 100) + '%';
                risk.querySelector('output').textContent = pct(shares[i]);
                row.classList.toggle('is-hedge', shares[i] < 0);
            });

            let top = 0;
            shares.forEach((s, i) => { if (s > shares[top]) top = i; });
            volEl.textContent = pct(vol);
            naiveEl.textContent = pct(naive);
            topEl.textContent = ASSETS[top].name;
            sentenceEl.textContent =
                `${ASSETS[top].name} is ${pct(w[top], 0)} of the capital and ${pct(shares[top], 0)} of the risk. ` +
                `Diversification takes volatility from ${pct(naive)} (the weighted average) down to ${pct(vol)}.`;
        }

        function load(w) {
            sliders.forEach((s, i) => { s.value = (w[i] * 100).toFixed(1); });
            loaded = w;
            update();
        }

        const presets = {
            start:  () => START.map(x => x / 100),
            equal:  () => ASSETS.map(() => 1 / ASSETS.length),
            minvol: () => LabMath.minVolWeights(COV),
            parity: () => LabMath.riskParityWeights(COV),
        };
        document.querySelectorAll('[data-preset]').forEach(button => {
            button.addEventListener('click', () => load(presets[button.dataset.preset]()));
        });
        sliders.forEach(s => s.addEventListener('input', () => { loaded = null; update(); }));

        // inputs table, so nobody has to read the source to see what was assumed
        const corrEl = document.getElementById('risk-corr');
        if (corrEl) {
            const short = ['Eq', 'Tech', 'Tsy', 'Gold', 'Cry'];
            corrEl.innerHTML =
                '<tr><th></th>' + short.map(s => `<th scope="col">${s}</th>`).join('') + '</tr>' +
                CORR.map((row, i) =>
                    `<tr><th scope="row">${ASSETS[i].name}</th>` +
                    row.map(x => `<td>${x.toFixed(2)}</td>`).join('') + '</tr>').join('');
        }

        update();
    }

    // ── fig. 2: Monte Carlo against the closed form ─────────────────────────
    const form = document.getElementById('opt-form');
    const canvas = document.getElementById('opt-chart');
    if (form && canvas) {
        const ctx = canvas.getContext('2d');
        const out = id => document.getElementById(id);
        let seed = 1;
        let result = null;
        let exact = null;

        function read() {
            const value = name => Number(form.elements[name].value);
            return {
                spot: value('spot'),
                strike: value('strike'),
                vol: value('vol') / 100,
                rate: value('rate') / 100,
                years: value('years'),
                samples: Math.round(value('samples')),
                type: form.elements.type.value,
                antithetic: form.elements.antithetic.checked,
            };
        }

        function valid(p) {
            return p.spot > 0 && p.strike > 0 && p.vol > 0 && p.years > 0 &&
                   Number.isFinite(p.rate) && p.samples >= 100 && p.samples <= 1000000;
        }

        function run() {
            const p = read();
            if (!valid(p)) {
                out('opt-note').textContent = 'Spot, strike, volatility and maturity must be positive; samples between 100 and 1,000,000.';
                return;
            }
            exact = LabMath.blackScholes(p);
            result = LabMath.monteCarlo({ ...p, seed });

            const error = result.price - exact.price;
            out('opt-exact').textContent = exact.price.toFixed(4);
            out('opt-mc').textContent = result.price.toFixed(4);
            out('opt-se').textContent = '± ' + (1.96 * result.stderr).toFixed(4);
            out('opt-err').textContent = (error >= 0 ? '+' : '−') + Math.abs(error).toFixed(4);
            out('opt-delta').textContent = exact.delta.toFixed(3);
            out('opt-seed').textContent = seed;
            const z = result.stderr > 0 ? Math.abs(error) / result.stderr : 0;
            out('opt-note').textContent =
                `The estimate is ${z.toFixed(1)} standard errors from the closed form. ` +
                `About one run in twenty should land more than 1.96 away.`;
            draw();
        }

        function draw() {
            if (!result) return;
            const dpr = window.devicePixelRatio || 1;
            const width = canvas.clientWidth;
            const height = canvas.clientHeight;
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);

            const ink = css('--ink'), faint = css('--ink-3'), rule = css('--rule'), accent = css('--accent');
            const pad = { left: 52, right: 14, top: 14, bottom: 30 };
            const points = result.checkpoints;
            const maxN = points[points.length - 1].n;

            // frame the y axis on the band once it has settled a little, so early noise does not flatten the rest
            const settled = points.filter(pt => pt.n >= 50);
            const reach = Math.max(...settled.map(pt => Math.abs(pt.mean - exact.price) + 1.96 * pt.stderr), exact.price * 0.002, 1e-6);
            const yMin = exact.price - reach * 1.1;
            const yMax = exact.price + reach * 1.1;

            const x = n => pad.left + (Math.log10(n) - 1) / (Math.log10(maxN) - 1) * (width - pad.left - pad.right);
            const y = v => pad.top + (yMax - v) / (yMax - yMin) * (height - pad.top - pad.bottom);
            const clampY = v => Math.min(Math.max(y(v), pad.top), height - pad.bottom);

            ctx.font = '11px ' + css('--mono');
            ctx.lineWidth = 1;

            // x grid at powers of ten
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            for (let e = 1; Math.pow(10, e) <= maxN; e++) {
                const gx = Math.round(x(Math.pow(10, e))) + 0.5;
                ctx.strokeStyle = rule;
                ctx.beginPath(); ctx.moveTo(gx, pad.top); ctx.lineTo(gx, height - pad.bottom); ctx.stroke();
                ctx.fillStyle = faint;
                ctx.fillText('10' + '⁰¹²³⁴⁵⁶'[e], gx, height - pad.bottom + 8);
            }

            // y labels: top, exact, bottom
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = faint;
            [yMax, exact.price, yMin].forEach(v => ctx.fillText(v.toFixed(2), pad.left - 8, y(v)));

            // 95% band
            ctx.beginPath();
            points.forEach((pt, i) => { const px = x(pt.n), py = clampY(pt.mean + 1.96 * pt.stderr); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
            for (let i = points.length - 1; i >= 0; i--) ctx.lineTo(x(points[i].n), clampY(points[i].mean - 1.96 * points[i].stderr));
            ctx.closePath();
            ctx.globalAlpha = 0.13;
            ctx.fillStyle = ink;
            ctx.fill();
            ctx.globalAlpha = 1;

            // closed form
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = accent;
            ctx.beginPath(); ctx.moveTo(pad.left, y(exact.price)); ctx.lineTo(width - pad.right, y(exact.price)); ctx.stroke();
            ctx.setLineDash([]);

            // running estimate
            ctx.strokeStyle = ink;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            points.forEach((pt, i) => { const px = x(pt.n), py = clampY(pt.mean); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
            ctx.stroke();
        }

        form.addEventListener('submit', event => { event.preventDefault(); run(); });
        form.addEventListener('change', run);
        out('opt-reseed').addEventListener('click', () => { seed = seed % 999 + 1; run(); });
        window.addEventListener('resize', draw);
        new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
        // the mono face changes the label metrics once it loads
        document.fonts?.ready.then(draw);

        run();
    }
})();
