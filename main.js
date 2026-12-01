// ── Setup ──────────────────────────────────────────────────────────────────────
const root = document.documentElement;
root.classList.add('js');

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
if (!isMac) document.querySelectorAll('.mod-key').forEach(el => { el.textContent = 'Ctrl+'; });

const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = new Date().getFullYear();

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── Palette preview ───────────────────────────────────────────────────────────
// ?palette=cobalt|forest|amber|mono tries another colour set; ?palette=default clears it
const PALETTES = ['cobalt', 'forest', 'amber', 'mono'];
function setPalette(name) {
    if (PALETTES.includes(name)) root.dataset.palette = name; else delete root.dataset.palette;
    try { name && name !== 'default' ? sessionStorage.setItem('palette', name) : sessionStorage.removeItem('palette'); } catch (e) {}
}
{
    let wanted = new URLSearchParams(window.location.search).get('palette');
    try { wanted = wanted || sessionStorage.getItem('palette'); } catch (e) {}
    if (wanted) setPalette(wanted);
}

// ── Toast ──────────────────────────────────────────────────────────────────────
const toast = document.getElementById('toast');
let toastTimer;
function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1800);
}

// ── Theme ──────────────────────────────────────────────────────────────────────
function currentTheme() {
    return root.dataset.theme
        || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

function applyTheme(next) {
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch (e) {}
}

// where supported, the new theme wipes outward in a circle from the toggle button
function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    if (!document.startViewTransition || prefersReducedMotion) { applyTheme(next); return; }

    const box = document.getElementById('theme-toggle').getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(cx, window.innerWidth - cx), Math.max(cy, window.innerHeight - cy));

    root.classList.add('theme-switch');
    const transition = document.startViewTransition(() => { clearTimeout(stalled); applyTheme(next); });
    // if the browser never gets a frame to take the snapshot, switch anyway
    const stalled = setTimeout(() => { transition.skipTransition(); applyTheme(next); }, 600);
    transition.ready.then(() => {
        root.animate(
            { clipPath: [`circle(0px at ${cx}px ${cy}px)`, `circle(${radius}px at ${cx}px ${cy}px)`] },
            { duration: 520, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' }
        );
    }).catch(() => {});
    transition.finished.finally(() => root.classList.remove('theme-switch'));
}

document.getElementById('theme-toggle').addEventListener('click', toggleTheme);

// ── Masthead: border on scroll + active section ───────────────────────────────
const masthead = document.querySelector('.masthead');
window.addEventListener('scroll', () => {
    masthead.classList.toggle('scrolled', window.scrollY > 8);
}, { passive: true });

const navLinks = [...document.querySelectorAll('.masthead-nav a, .dock a')];
const sectionObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        navLinks.forEach(a => a.classList.toggle('active', a.hash === '#' + entry.target.id));
        // keep the current section's dock button in view on phones
        const current = document.querySelector('.dock a.active');
        if (current && current.offsetParent) current.parentElement.scrollTo({ left: current.offsetLeft - 60, behavior: 'smooth' });
    });
}, { rootMargin: '-45% 0px -50% 0px' });
document.querySelectorAll('main section[id], footer[id]').forEach(s => sectionObserver.observe(s));

// ── Reveal on scroll ───────────────────────────────────────────────────────────
const revealTargets = document.querySelectorAll(
    '.section-head, .desk li, .feature, .work-row, .paper, .quant-card, .ledger li, .split > div, .writing-list li, .about-grid > div'
);
const revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            entry.target.classList.add('in');
            revealObserver.unobserve(entry.target);
        }
    });
}, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
revealTargets.forEach(el => {
    el.classList.add('reveal');
    revealObserver.observe(el);
});

// ── Feature card tilts toward the pointer ────────────────────────────────────
// only where there is a real hover, so touch screens keep the flat card
if (window.matchMedia('(hover: hover) and (pointer: fine)').matches && !prefersReducedMotion) {
    document.querySelectorAll('.feature').forEach(card => {
        const terminal = card.querySelector('.terminal');
        if (!terminal) return;
        card.addEventListener('pointermove', event => {
            const box = terminal.getBoundingClientRect();
            const dx = (event.clientX - (box.left + box.width / 2)) / box.width;
            const dy = (event.clientY - (box.top + box.height / 2)) / box.height;
            terminal.style.setProperty('--tilt-x', (Math.max(-1, Math.min(1, -dy)) * 5).toFixed(2) + 'deg');
            terminal.style.setProperty('--tilt-y', (Math.max(-1, Math.min(1, dx)) * 7).toFixed(2) + 'deg');
            terminal.style.setProperty('--glare-x', ((dx + 0.5) * 100).toFixed(1) + '%');
            terminal.style.setProperty('--glare-y', ((dy + 0.5) * 100).toFixed(1) + '%');
        });
        card.addEventListener('pointerleave', () => {
            ['--tilt-x', '--tilt-y'].forEach(name => terminal.style.removeProperty(name));
        });
    });
}

// ── A guitar lick, synthesised ────────────────────────────────────────────────
// Karplus–Strong: a burst of noise goes round a delay line one period long and is
// averaged on each pass, which decays the way a plucked string does.
(function lick() {
    const button = document.getElementById('lick');
    if (!button) return;
    const label = document.getElementById('lick-label');
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) { button.closest('.lick').hidden = true; return; }

    let ctx = null;
    let stopTimer = 0;
    let playing = [];

    function pluck(frequency, seconds) {
        const rate = ctx.sampleRate;
        const period = Math.round(rate / frequency);
        const buffer = ctx.createBuffer(1, Math.round(rate * seconds), rate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < period; i++) data[i] = Math.random() * 2 - 1;
        for (let i = period; i < data.length; i++) data[i] = 0.996 * 0.5 * (data[i - period] + data[i - period + 1]);
        return buffer;
    }

    // semitones from A4; A minor pentatonic is 0 3 5 7 10
    const hz = semitone => 440 * Math.pow(2, semitone / 12);
    const phrase = [
        [0, 0.18], [3, 0.18], [5, 0.18], [7, 0.36], [10, 0.18], [12, 0.36],
        [10, 0.18], [7, 0.18], [5, 0.18], [3, 0.18], [5, 0.36], [0, 0.54],
        [7, 0.18], [10, 0.18], [12, 0.18], [15, 0.18], [17, 0.36],
        [15, 1.6, 'bend'], // held note, bent up a whole tone with vibrato
    ];

    function stop() {
        clearTimeout(stopTimer);
        playing.forEach(node => { try { node.stop(); } catch (e) {} });
        playing = [];
        button.setAttribute('aria-pressed', 'false');
        button.classList.remove('playing');
        label.textContent = 'Play a lick';
    }

    function play() {
        ctx = ctx || new AudioCtx();
        ctx.resume();

        // a little drive, the top end rolled off, and one echo
        const drive = ctx.createWaveShaper();
        const curve = new Float32Array(1024);
        for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 512 - 1) * 2.4);
        drive.curve = curve;
        const tone = ctx.createBiquadFilter();
        tone.type = 'lowpass';
        tone.frequency.value = 3400;
        const echo = ctx.createDelay();
        echo.delayTime.value = 0.27;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.28;
        const out = ctx.createGain();
        out.gain.value = 0.22;
        drive.connect(tone);
        tone.connect(out);
        tone.connect(echo);
        echo.connect(feedback);
        feedback.connect(echo);
        echo.connect(out);
        out.connect(ctx.destination);

        let at = ctx.currentTime + 0.05;
        phrase.forEach(([semitone, length, bend]) => {
            const source = ctx.createBufferSource();
            source.buffer = pluck(hz(semitone), length + 0.5);
            if (bend) {
                source.detune.setValueAtTime(0, at);
                source.detune.linearRampToValueAtTime(200, at + 0.35);
                const wobble = ctx.createOscillator();
                const depth = ctx.createGain();
                wobble.frequency.value = 5.5;
                depth.gain.setValueAtTime(0, at + 0.35);
                depth.gain.linearRampToValueAtTime(28, at + 0.8);
                wobble.connect(depth);
                depth.connect(source.detune);
                wobble.start(at);
                wobble.stop(at + length + 0.5);
                playing.push(wobble);
            }
            source.connect(drive);
            source.start(at);
            playing.push(source);
            at += length;
        });

        button.setAttribute('aria-pressed', 'true');
        button.classList.add('playing');
        label.textContent = 'Stop';
        stopTimer = setTimeout(stop, (at - ctx.currentTime + 0.9) * 1000);
    }

    button.addEventListener('click', () => (button.classList.contains('playing') ? stop() : play()));
})();

// ── Hero figures count up once on load ────────────────────────────────────────
document.querySelectorAll('.figures dd[data-count]').forEach(el => {
    if (prefersReducedMotion) return;
    const target = Number(el.dataset.count);
    const decimals = Number(el.dataset.decimals || 0);
    const suffix = el.dataset.suffix || '';
    const format = v => v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
    const start = performance.now() + 250;
    const duration = 1100;
    el.textContent = format(0);
    const step = now => {
        const t = Math.min(Math.max((now - start) / duration, 0), 1);
        el.textContent = format(target * (1 - Math.pow(1 - t, 4)));
        if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    // frames stop in a background tab; never leave a half-counted number on the page
    setTimeout(() => { el.textContent = format(target); }, duration + 600);
});

// ── Hero figure: simulated price paths ────────────────────────────────────────
// Geometric Brownian motion, S(t+dt) = S(t) * exp((mu - sigma^2/2) dt + sigma sqrt(dt) Z).
// Purely decorative, and labelled as simulated in the caption.
(function simulatePaths() {
    const canvas = document.getElementById('sim');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const seedLabel = document.getElementById('sim-seed');

    const PATHS = 32, STEPS = 252, MU = 0.07, SIGMA = 0.18, DT = 1 / STEPS;
    let seed = 7;
    let paths = [];
    let frame = 0;

    // mulberry32: tiny seeded PRNG so a given seed always draws the same picture
    function rng(a) {
        return () => {
            a |= 0; a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    function build() {
        const rand = rng(seed);
        const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
        const drift = (MU - SIGMA * SIGMA / 2) * DT;
        const vol = SIGMA * Math.sqrt(DT);
        paths = Array.from({ length: PATHS }, () => {
            const p = [1];
            for (let i = 1; i <= STEPS; i++) p.push(p[i - 1] * Math.exp(drift + vol * normal()));
            return p;
        });
    }

    function draw(upTo) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const styles = getComputedStyle(root);
        const ink = styles.getPropertyValue('--ink').trim();
        const accent = styles.getPropertyValue('--accent').trim();

        let lo = Infinity, hi = -Infinity;
        paths.forEach(p => p.forEach(v => { if (v < lo) lo = v; if (v > hi) hi = v; }));
        const pad = 14;
        const x = i => (i / STEPS) * w;
        const y = v => h - pad - ((v - lo) / (hi - lo)) * (h - pad * 2);

        // starting level
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 5]);
        ctx.beginPath(); ctx.moveTo(0, y(1)); ctx.lineTo(w, y(1)); ctx.stroke();
        ctx.setLineDash([]);

        ctx.globalAlpha = 0.3;
        paths.forEach(p => {
            ctx.beginPath();
            for (let i = 0; i <= upTo; i++) i ? ctx.lineTo(x(i), y(p[i])) : ctx.moveTo(x(i), y(p[i]));
            ctx.stroke();
        });

        // cross-sectional mean
        ctx.globalAlpha = 1;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        for (let i = 0; i <= upTo; i++) {
            const mean = paths.reduce((sum, p) => sum + p[i], 0) / PATHS;
            i ? ctx.lineTo(x(i), y(mean)) : ctx.moveTo(x(i), y(mean));
        }
        ctx.stroke();

        // crosshair at the hovered day, with the cross-section marked on it
        if (hover !== null && hover <= upTo) {
            const column = paths.map(p => p[hover]).sort((a, b) => a - b);
            const hx = Math.round(x(hover)) + 0.5;
            ctx.strokeStyle = ink;
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(hx, 0); ctx.lineTo(hx, h); ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.fillStyle = ink;
            column.forEach(v => { ctx.beginPath(); ctx.arc(hx, y(v), 1.6, 0, Math.PI * 2); ctx.fill(); });
            const mean = column.reduce((sum, v) => sum + v, 0) / PATHS;
            ctx.fillStyle = accent;
            ctx.beginPath(); ctx.arc(hx, y(mean), 3.5, 0, Math.PI * 2); ctx.fill();
        }
    }

    // caption readout for the hovered day: mean and the middle 90% of the paths
    const readout = document.getElementById('sim-readout');
    let hover = null;
    function describe() {
        if (!readout) return;
        if (hover === null) { readout.textContent = ''; return; }
        const column = paths.map(p => p[hover]).sort((a, b) => a - b);
        const mean = column.reduce((sum, v) => sum + v, 0) / PATHS;
        const at = q => column[Math.round(q * (PATHS - 1))];
        const signed = v => (v >= 1 ? '+' : '−') + Math.abs((v - 1) * 100).toFixed(1) + '%';
        readout.textContent = `day ${hover} · mean ${signed(mean)} · 5–95% ${signed(at(0.05))} to ${signed(at(0.95))}`;
    }
    canvas.addEventListener('pointermove', event => {
        const box = canvas.getBoundingClientRect();
        hover = Math.min(STEPS, Math.max(0, Math.round((event.clientX - box.left) / box.width * STEPS)));
        describe();
        if (shown >= STEPS) draw(shown);
    });
    canvas.addEventListener('pointerleave', () => { hover = null; describe(); draw(shown); });

    let shown = STEPS;
    function play() {
        cancelAnimationFrame(frame);
        if (prefersReducedMotion) { shown = STEPS; draw(shown); return; }
        shown = 0;
        const tick = () => {
            shown = Math.min(STEPS, shown + 5);
            draw(shown);
            if (shown < STEPS) frame = requestAnimationFrame(tick);
        };
        tick();
    }

    function reseed() {
        seed = seed % 999 + 1;
        seedLabel.textContent = seed;
        build();
        describe();
        play();
    }

    build();
    play();
    canvas.addEventListener('click', reseed);
    document.getElementById('sim-reseed').addEventListener('click', reseed);
    window.addEventListener('resize', () => draw(shown));
    // repaint with the new ink colour when the theme flips
    new MutationObserver(() => draw(shown)).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => draw(shown));
})();

// ── Command palette ────────────────────────────────────────────────────────────
const palette      = document.getElementById('palette');
const paletteInput = document.getElementById('palette-input');
const paletteList  = document.getElementById('palette-list');
const openButton   = document.getElementById('palette-open');
const emailHref    = document.getElementById('email-link').getAttribute('href');

// sections live on the home page, so from a post we navigate there instead of scrolling
const go = hash => () => {
    const target = document.querySelector(hash);
    if (target) target.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    else window.location.href = 'index.html' + hash;
};
const open = url  => () => window.open(url, '_blank', 'noopener');
const nav  = url  => () => { window.location.href = url; };

const commands = [
    { group: 'Sections', label: 'On the desk — current work', hint: '§ 00', run: go('#now'), keywords: 'now current working' },
    { group: 'Sections', label: 'Selected work',  hint: '§ 01', run: go('#work') },
    { group: 'Sections', label: 'Research',       hint: '§ 02', run: go('#research'), keywords: 'papers posters' },
    { group: 'Sections', label: 'Markets & quantitative work', hint: '§ 03', run: go('#markets'), keywords: 'quant finance stocks risk' },
    { group: 'Sections', label: 'Experience',     hint: '§ 04', run: go('#experience') },
    { group: 'Sections', label: 'Writing',        hint: '§ 05', run: go('#writing'), keywords: 'blog posts' },
    { group: 'Sections', label: 'About',          hint: '§ 06', run: go('#about') },
    { group: 'Sections', label: 'Contact',        hint: '§ 07', run: go('#contact') },

    { group: 'Projects', label: 'MCP Playground — live',   hint: '↗', run: open('https://www.mcpplayground.tech/'), keywords: 'mcp mcpx' },
    { group: 'Projects', label: 'mcpx on npm',             hint: '↗', run: open('https://www.npmjs.com/package/@samsec/mcpx'), keywords: 'lint cli census' },
    { group: 'Projects', label: 'EDT platform — live',     hint: '↗', run: open('https://edtra.aquaview.org/'), keywords: 'noaa iaas agents' },
    { group: 'Projects', label: 'Portsight — live',        hint: '↗', run: open('https://portsight-sandy.vercel.app'), keywords: 'fog ports hatchathon' },
    { group: 'Projects', label: 'Transcript verification', hint: '↗', run: open('https://github.com/sameenchand/MSBON'), keywords: 'nursing fraud' },
    { group: 'Projects', label: 'Market Metrics — C++',    hint: '↗', run: open('https://github.com/sameenchand/Market-Metrics'), keywords: 'stocks avl tree finance' },
    { group: 'Projects', label: 'Equity DD',               hint: '↗', run: open('https://github.com/sameenchand/Equity-DD'), keywords: 'stocks due diligence finance' },
    { group: 'Projects', label: 'Stock Average Calculator — live', hint: '↗', run: open('https://stock-average-calculator-5mgs.onrender.com'), keywords: 'stocks finance' },

    { group: 'Lab', label: 'Risk attribution', hint: 'fig. 1', run: nav('lab.html'), keywords: 'quant portfolio risk parity minimum volatility lab' },
    { group: 'Lab', label: 'Efficient frontier', hint: 'fig. 2', run: nav('lab.html#plane-title'), keywords: 'quant markowitz mean variance risk return lab' },
    { group: 'Lab', label: 'Monte Carlo vs Black–Scholes', hint: 'fig. 3', run: nav('lab.html#opt-title'), keywords: 'quant option pricing simulation lab' },

    { group: 'Research', label: 'Micromobility poster (PDF)', hint: '↗', run: open('papers/micromobility-poster.pdf'), keywords: 'reu alabama yolo' },

    { group: 'Writing', label: 'Counting scooters with campus cameras', hint: 'post', run: nav('blog-micromobility.html'), keywords: 'reu yolo computer vision micromobility bytetrack' },
    { group: 'Writing', label: 'Building the quality layer for MCP', hint: 'post', run: nav('blog-mcp-playground.html') },
    { group: 'Writing', label: 'Detecting buggy code with ML',       hint: 'post', run: nav('blog-defect-detection.html'), keywords: 'codebert defect' },
    { group: 'Writing', label: 'Quick revision on Git and GitHub',   hint: 'post', run: nav('blog-git-github.html') },

    { group: 'Actions', label: 'Copy email address', hint: 'copy', keywords: 'contact mail', run: () => {
        const address = emailHref.replace('mailto:', '');
        navigator.clipboard?.writeText(address)
            .then(() => showToast('Email copied'))
            .catch(() => { window.location.href = emailHref; });
    } },
    { group: 'Palette preview', label: 'Vermilion on paper (current)', hint: 'colour', keywords: 'palette color theme', run: () => setPalette('default') },
    { group: 'Palette preview', label: 'Cobalt on cool white', hint: 'colour', keywords: 'palette color theme blue', run: () => setPalette('cobalt') },
    { group: 'Palette preview', label: 'Forest green on paper', hint: 'colour', keywords: 'palette color theme green', run: () => setPalette('forest') },
    { group: 'Palette preview', label: 'Amber terminal', hint: 'colour', keywords: 'palette color theme amber dark', run: () => setPalette('amber') },
    { group: 'Palette preview', label: 'Black and white with orange', hint: 'colour', keywords: 'palette color theme mono', run: () => setPalette('mono') },
    { group: 'Actions', label: 'Toggle dark mode', hint: 'theme', keywords: 'light dark theme', run: toggleTheme },
    { group: 'Actions', label: 'Reseed the hero simulation', hint: 'fig. 0', keywords: 'gbm random paths chart', run: () => {
        const reseed = document.getElementById('sim-reseed');
        if (!reseed) { window.location.href = 'index.html'; return; }
        go('#top')();
        reseed.click();
    } },
    { group: 'Actions', label: 'Play a guitar lick', hint: '♪', keywords: 'music guitar solo sound', run: () => {
        const lick = document.getElementById('lick');
        if (!lick) { window.location.href = 'index.html#about'; return; }
        go('#about')();
        lick.click();
    } },
    { group: 'Actions', label: 'GitHub profile',   hint: '↗', run: open('https://github.com/sameenchand') },
    { group: 'Actions', label: 'LinkedIn profile', hint: '↗', run: open('https://www.linkedin.com/in/sameenchand/') },
];

let filtered = commands;
let selected = 0;
let lastFocus = null;

function renderPalette() {
    const q = paletteInput.value.trim().toLowerCase();
    filtered = commands.filter(c =>
        !q || (c.label + ' ' + c.group + ' ' + (c.keywords || '')).toLowerCase().includes(q)
    );
    selected = Math.min(selected, Math.max(filtered.length - 1, 0));

    if (!filtered.length) {
        paletteList.innerHTML = '<li class="palette-empty">Nothing matches — try “mcp”, “email” or “dark”.</li>';
        paletteInput.removeAttribute('aria-activedescendant');
        return;
    }

    let html = '';
    let group = '';
    filtered.forEach((c, i) => {
        if (c.group !== group) {
            group = c.group;
            html += `<li class="palette-group" role="presentation">${group}</li>`;
        }
        html += `<li class="palette-item" id="cmd-${i}" role="option" data-index="${i}" aria-selected="${i === selected}">${c.label}<small>${c.hint}</small></li>`;
    });
    paletteList.innerHTML = html;
    paletteInput.setAttribute('aria-activedescendant', 'cmd-' + selected);
    document.getElementById('cmd-' + selected)?.scrollIntoView({ block: 'nearest' });
}

function openPalette() {
    lastFocus = document.activeElement;
    palette.hidden = false;
    paletteInput.value = '';
    selected = 0;
    renderPalette();
    paletteInput.focus();
    document.body.style.overflow = 'hidden';
}

function closePalette() {
    palette.hidden = true;
    document.body.style.overflow = '';
    lastFocus?.focus?.();
}

function runSelected(index = selected) {
    const cmd = filtered[index];
    if (!cmd) return;
    closePalette();
    cmd.run();
}

openButton.addEventListener('click', openPalette);
paletteInput.addEventListener('input', () => { selected = 0; renderPalette(); });

paletteInput.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        selected = (selected + 1) % filtered.length;
        renderPalette();
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selected = (selected - 1 + filtered.length) % filtered.length;
        renderPalette();
    } else if (e.key === 'Enter') {
        e.preventDefault();
        runSelected();
    } else if (e.key === 'Tab') {
        e.preventDefault(); // keep focus inside the dialog
    }
});

paletteList.addEventListener('mousemove', e => {
    const item = e.target.closest('.palette-item');
    if (!item || +item.dataset.index === selected) return;
    selected = +item.dataset.index;
    renderPalette();
});
paletteList.addEventListener('click', e => {
    const item = e.target.closest('.palette-item');
    if (item) runSelected(+item.dataset.index);
});
palette.addEventListener('click', e => { if (e.target.hasAttribute('data-close')) closePalette(); });

document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        palette.hidden ? openPalette() : closePalette();
    } else if (e.key === '/' && !typing && palette.hidden) {
        e.preventDefault();
        openPalette();
    } else if (e.key === 'Escape' && !palette.hidden) {
        closePalette();
    }
});
