'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const rootDir = path.join(__dirname, '..');
const dataServicesSrc = fs.readFileSync(path.join(rootDir, 'assets/js/data-services.js'), 'utf8');
const runtimeServicesSrc = fs.readFileSync(path.join(rootDir, 'assets/js/runtime-services.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(rootDir, 'assets/js/app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

function extractSlice(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
    const end = source.indexOf(endMarker, start);
    assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
    return source.slice(start, end);
}

test('iframe height shim survives Firefox hidden getComputedStyle=null and binds ResizeObserver on DOMContentLoaded', () => {
    const windowObj = {
        RPHubBuiltinContent: { prompts: {} },
        RPHubUtils: { generateUUID: () => 'u', deepClone: (v) => JSON.parse(JSON.stringify(v)) },
        RPHubCardUtils: { findLastUnprotectedMatch: () => null },
        DOMPurify: { sanitize: (h) => String(h || '') },
        marked: { parse: (m) => String(m || '') },
    };
    const dsCtx = { window: windowObj, console, URL, Date, Math, JSON, Object, Array, Set, Map, RegExp, String, Number, Boolean, Error };
    vm.createContext(dsCtx);
    vm.runInContext(dataServicesSrc, dsCtx);

    const docHtml = windowObj.RPHubUiTemplateUtils.buildExecutableHtmlDocument(
        '<!DOCTYPE html><html><head><title>t</title></head><body><div class="root">hi</div></body></html>',
    );
    const scripts = [...docHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 1, 'expected inline scriptShim');
    const shimCode = scripts[0];

    let visible = false;
    const listeners = new Map();
    const observedByResize = [];
    let ioCallback = null;
    const frameElement = {
        style: { height: 'auto' },
        getBoundingClientRect: () => ({ width: visible ? 324 : 0, height: visible ? 200 : 0 }),
    };
    const childDiv = {
        tagName: 'DIV',
        offsetTop: 0,
        offsetHeight: 1536,
        getBoundingClientRect: () => ({ bottom: visible ? 1536 : 0 }),
    };
    const bodyEl = {
        children: [childDiv],
        get scrollHeight() { return visible ? 1540 : 0; },
    };
    const docEl = { tagName: 'HTML' };
    const doc = {
        readyState: 'loading',
        body: null, // <head> runs before <body> exists!
        documentElement: docEl,
        head: { appendChild: () => {} },
        querySelectorAll: () => [],
        addEventListener: () => {},
    };
    const iframeWindow = {
        frameElement,
        parent: {},
        ResizeObserver: class {
            constructor(cb) { this.cb = cb; }
            observe(target) { observedByResize.push(target); }
        },
        IntersectionObserver: class {
            constructor(cb) { ioCallback = cb; }
            observe() {}
        },
        getComputedStyle: () => (visible ? { position: 'static', marginBottom: '0px' } : null),
        addEventListener: (type, fn) => {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        requestAnimationFrame: (fn) => fn(),
        setTimeout: () => 0,
        setInterval: () => 0,
    };
    const shimSandbox = {
        window: iframeWindow,
        document: doc,
        ResizeObserver: iframeWindow.ResizeObserver,
        IntersectionObserver: iframeWindow.IntersectionObserver,
        requestAnimationFrame: iframeWindow.requestAnimationFrame,
        setTimeout: iframeWindow.setTimeout,
        setInterval: iframeWindow.setInterval,
        parseFloat,
        Math,
        Date,
    };
    vm.createContext(shimSandbox);
    vm.runInContext(shimCode, shimSandbox);

    // Body did not exist during <head> execution
    assert.equal(observedByResize.length, 0);

    // DOMContentLoaded fires while hidden in square view (Firefox returns getComputedStyle=null)
    doc.body = bodyEl;
    doc.readyState = 'interactive';
    assert.doesNotThrow(() => {
        (listeners.get('DOMContentLoaded') || []).forEach((fn) => fn());
        (listeners.get('load') || []).forEach((fn) => fn());
    });
    // Must attach ResizeObserver once body exists, and must NOT collapse height to 4px while hidden
    assert.ok(observedByResize.includes(bodyEl), 'ResizeObserver should observe document.body on DOMContentLoaded');
    assert.equal(frameElement.style.height, 'auto', 'hidden iframe must not be locked to 4px');

    // Switch to visible chat view -> IntersectionObserver or parent __rphubUpdateHeight(true) measures full height
    visible = true;
    assert.ok(typeof ioCallback === 'function', 'IntersectionObserver should be registered');
    ioCallback([{ isIntersecting: true }]);
    assert.equal(frameElement.style.height, '1544px');

    // Parent explicit refresh hook also works
    frameElement.style.height = 'auto';
    iframeWindow.__rphubUpdateHeight(true);
    assert.equal(frameElement.style.height, '1544px');
});

test('replaceUserNamePlaceholderInHtml escapes quotes and angle brackets inside srcdoc', () => {
    const fnSrc = extractSlice(
        appSrc,
        'const replaceUserNamePlaceholder = ',
        'const buildUserInfoPrompt = ',
    );
    const sandbox = {
        user: { name: '小"宝<测试>&1' },
        String,
        RegExp,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.replaceUserNamePlaceholderInHtml = replaceUserNamePlaceholderInHtml;`, sandbox);

    const frameHtml = '<div class="html-card-container"><iframe srcdoc="&lt;p&gt;你好，{{user}}&lt;/p&gt;"></iframe></div>';
    const out = sandbox.replaceUserNamePlaceholderInHtml(frameHtml);
    assert.match(out, /^<div class="html-card-container"><iframe srcdoc="[^"]+"><\/iframe><\/div>$/);
    assert.doesNotMatch(out, /\{\{user\}\}/);
    assert.ok(out.includes('&amp;quot;'), 'double quotes inside srcdoc must be double-escaped');
    assert.ok(out.includes('&amp;lt;'), 'angle brackets inside srcdoc must be double-escaped');

    const singleQuoteFrameHtml = "<iframe sandbox='allow-scripts' srcdoc='<p>{{user}}</p>'></iframe>";
    const sqOut = sandbox.replaceUserNamePlaceholderInHtml(singleQuoteFrameHtml);
    assert.doesNotMatch(sqOut, /\{\{user\}\}/);
    assert.ok(sqOut.includes('&amp;lt;'), 'single-quoted srcdoc must also double-escape angle brackets');
    assert.match(indexHtml, /replaceUserNamePlaceholderInHtml\(html\)/);
});

test('createMessageRenderer preserves iframe srcdoc (SAFE_FOR_XML:false), isolates direct-script HTML, honors depth, and substitutes post-regex {{user}}', () => {
    const coreUtilsSrc = fs.readFileSync(path.join(rootDir, 'assets/js/core-utils.js'), 'utf8');
    const seenSanitizeConfigs = [];
    const wrappedFrames = [];
    const windowObj = {
        RPHubBuiltinContent: { imageStyleArtists: {} },
    };
    const makeEl = (tag) => {
        const el = {
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            attrs: {},
            children: [],
            setAttribute(k, v) { this.attrs[k] = String(v); },
            getAttribute(k) { return this.attrs[k] ?? null; },
            appendChild(child) { this.children.push(child); return child; },
            get outerHTML() {
                const attrStr = Object.entries(this.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
                const cls = this.className ? ` class="${this.className}"` : '';
                const inner = this.children.map(c => c.outerHTML).join('');
                return `<${tag}${cls}${attrStr}>${inner}</${tag}>`;
            }
        };
        return el;
    };
    const sandbox = {
        window: windowObj,
        document: { createElement: makeEl },
        NodeFilter: { SHOW_TEXT: 4 },
        DOMParser: class {
            parseFromString(html) {
                return {
                    body: { childNodes: [], innerHTML: String(html || '') },
                    querySelectorAll: () => [],
                    createTreeWalker: () => ({ nextNode: () => false }),
                };
            }
        },
        Vue: { computed: () => ({}), reactive: (v) => v, ref: (v) => ({ value: v }), watch: () => {} },
        console,
        Map,
        Set,
        RegExp,
        String,
        Number,
        Boolean,
        Array,
        Object,
        Error,
        JSON,
    };
    vm.createContext(sandbox);
    vm.runInContext(coreUtilsSrc, sandbox);
    vm.runInContext(runtimeServicesSrc, sandbox);

    // 1. normalizeImportedRegexScript must preserve 0 for minDepth/maxDepth
    const importedReg = windowObj.RPHubCardUtils.normalizeImportedRegexScript({
        name: 'latest-only',
        regex: 'x',
        replacement: 'y',
        minDepth: 0,
        maxDepth: 0,
    });
    assert.equal(importedReg.minDepth, 0);
    assert.equal(importedReg.maxDepth, 0);

    // 2. Renderer tests
    const renderer = windowObj.RPHubMessageRenderer.createMessageRenderer({
        processRegex: (text, { depth }) => {
            if (text === '<TURN>') {
                return depth === 0
                    ? '<div class="latest">LATEST:{{user}}</div>'
                    : '<div class="old">OLD:{{user}}</div>';
            }
            if (text === '<SQ>') {
                return "[prefix]\n<iframe title='sq' sandbox='allow-scripts' srcdoc='<!DOCTYPE html><html><body>{{user}}</body></html>'></iframe>";
            }
            return text;
        },
        replaceUserPlaceholder: (t) => String(t).replace(/\{\{\s*user\s*\}\}/gi, 'Alice'),
        replaceUserPlaceholderInHtml: (t) => String(t).replace(/\{\{\s*user\s*\}\}/gi, 'Alice&amp;Bob'),
        createExecutableHtmlIframe: (html) => {
            wrappedFrames.push(html);
            const f = makeEl('iframe');
            f.setAttribute('data-wrapped', '1');
            f.setAttribute('srcdoc', html);
            return f;
        },
        marked: {
            Renderer: class {},
            parse: (s) => `<p>${s}</p>`,
        },
        DOMPurify: {
            sanitize: (html, cfg) => {
                if (cfg) seenSanitizeConfigs.push(cfg);
                return String(html || '');
            },
        },
    });

    // Display depth=0 vs depth=1 must produce distinct output & substitute post-regex {{user}}
    const d0 = renderer.renderMarkdown('<TURN>', 'assistant', false, true, 0);
    const d1 = renderer.renderMarkdown('<TURN>', 'assistant', false, true, 1);
    assert.match(d0, /LATEST:Alice&amp;Bob/);
    assert.match(d1, /OLD:Alice&amp;Bob/);

    // cleanConfig must disable SAFE_FOR_XML and allow form event attributes
    assert.ok(seenSanitizeConfigs.length > 0);
    assert.equal(seenSanitizeConfigs[0].SAFE_FOR_XML, false);
    assert.ok(seenSanitizeConfigs[0].ADD_ATTR.includes('srcdoc'));
    assert.ok(seenSanitizeConfigs[0].ADD_ATTR.includes('onchange'));
    assert.ok(seenSanitizeConfigs[0].ADD_ATTR.includes('oninput'));
    assert.ok(seenSanitizeConfigs[0].ADD_ATTR.includes('onsubmit'));

    // Single-quoted iframe[srcdoc='<!DOCTYPE html>...'] after text must NOT be mis-split as top-level HTML doc
    const wrappedBeforeSq = wrappedFrames.length;
    const sqHtml = renderer.renderMarkdown('<SQ>', 'assistant', false, true, 0);
    assert.equal(wrappedFrames.length, wrappedBeforeSq, 'iframe[srcdoc] must not trigger outer createExecutableHtmlIframe');
    assert.match(sqHtml, /title='sq'/);
    assert.match(sqHtml, /Alice&amp;Bob/);

    // Leading <style>+<div>+<script> without <html> must be isolated in createExecutableHtmlIframe
    const directScriptHtml = '<style>body{background:red!important}</style><div>hi</div><script>window.x=1;</script>';
    const isolatedOut = renderer.renderMarkdown(directScriptHtml, 'assistant', true, true, 0);
    assert.equal(wrappedFrames.length, wrappedBeforeSq + 1);
    assert.match(isolatedOut, /data-wrapped="1"/);
    assert.equal(renderer.contentUsesHtmlFrame(directScriptHtml, 'assistant', true, 0), true);

    // Leading HTML with iframe[srcdoc="...&lt;script&gt;..."] (no direct <script>) must NOT be double-wrapped
    const controllerHtml = '<style>.card{}</style><div class="card"><button>Open</button></div><div class="owner"><iframe srcdoc="&lt;!doctype html&gt;&lt;script&gt;1&lt;/script&gt;"></iframe></div>';
    const wrappedBeforeCtrl = wrappedFrames.length;
    const ctrlOut = renderer.renderMarkdown(controllerHtml, 'assistant', true, true, 0);
    assert.equal(wrappedFrames.length, wrappedBeforeCtrl, 'iframe[srcdoc] controller must stay in host DOM without double-wrapping');
    assert.match(ctrlOut, /class="card"/);

    // index.html must pass message depth into renderMarkdown and v-memo
    assert.match(indexHtml, /v-memo="\[msg, displayIndex % 5, getDisplayRegexDepthKey\(getMessageDisplayDepth\(index\), msg\.role\)\]"/);
    assert.match(indexHtml, /renderMarkdown\(stripUiTemplateUpdateBlock\(parseMessage\(msg\)\.main\), msg\.role, false, true, getMessageDisplayDepth\(index\)\)/);
});

test('evaluateInputAutoHideScroll hides on downward scroll, reveals on upward scroll or bottom reach, and respects locks', () => {
    const coreUtilsSrc = fs.readFileSync(path.join(rootDir, 'assets/js/core-utils.js'), 'utf8');
    const stylesCss = fs.readFileSync(path.join(rootDir, 'assets/css/styles.css'), 'utf8');
    const windowObj = { RPHubBuiltinContent: { imageStyleArtists: {} } };
    const sandbox = {
        window: windowObj,
        Vue: { computed: () => ({}), reactive: (v) => v, ref: (v) => ({ value: v }), watch: () => {} },
        console,
        Map,
        Set,
        RegExp,
        String,
        Number,
        Boolean,
        Array,
        Object,
        Math,
    };
    vm.createContext(sandbox);
    vm.runInContext(coreUtilsSrc, sandbox);
    vm.runInContext(runtimeServicesSrc, sandbox);

    const { evaluateInputAutoHideScroll } = windowObj.RPHubComposables;
    const baseMetrics = { scrollHeight: 2400, clientHeight: 800, enabled: true, locked: false }; // maxScroll = 1600

    // Short container (< 160px scrollable) never hides
    let state = evaluateInputAutoHideScroll(
        { hidden: false, lastScrollTop: 0, downAccum: 0, upAccum: 0 },
        { scrollTop: 90, scrollHeight: 920, clientHeight: 800, enabled: true, locked: false },
    );
    assert.equal(state.hidden, false);

    // Initialize anchor at top
    state = evaluateInputAutoHideScroll({ hidden: false, lastScrollTop: null, downAccum: 0, upAccum: 0 }, { ...baseMetrics, scrollTop: 0 });
    assert.equal(state.hidden, false);

    // Small downward jitter (< 48px) must not hide
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 30 });
    assert.equal(state.hidden, false);

    // Accumulated downward scroll (>= 48px) hides input
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 70 });
    assert.equal(state.hidden, true);

    // Small upward jitter (< 28px) must not reveal
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 55 });
    assert.equal(state.hidden, true);

    // Accumulated upward scroll (>= 28px) reveals input
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 35 });
    assert.equal(state.hidden, false);

    // Scroll down again to hide, then reach near bottom (<= 72px remaining) -> auto-reveals
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 120 });
    assert.equal(state.hidden, true);
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 1540 });
    assert.equal(state.hidden, false);

    // iOS / trackpad overscroll beyond maxScroll stays clamped and revealed
    state = evaluateInputAutoHideScroll(state, { ...baseMetrics, scrollTop: 1680 });
    assert.equal(state.hidden, false);
    assert.equal(state.lastScrollTop, 1600);

    // Locked (busy/focus/draft/popover) or disabled forces visible
    state = evaluateInputAutoHideScroll({ hidden: true, lastScrollTop: 400, downAccum: 0, upAccum: 0 }, { ...baseMetrics, scrollTop: 500, locked: true });
    assert.equal(state.hidden, false);
    state = evaluateInputAutoHideScroll({ hidden: true, lastScrollTop: 400, downAccum: 0, upAccum: 0 }, { ...baseMetrics, scrollTop: 500, enabled: false });
    assert.equal(state.hidden, false);

    // Template, toggle, and non-blocking GPU CSS wiring
    assert.match(indexHtml, /:class="\{ 'is-scroll-hidden': isChatInputScrollHidden \}"/);
    assert.match(indexHtml, /v-model="settings\.autoHideInputOnScroll"/);
    assert.match(stylesCss, /\.input-island\.is-scroll-hidden[\s\S]*?pointer-events:\s*none/);
    assert.match(stylesCss, /@media \(prefers-reduced-motion: reduce\)/);
});

test('filterBlockedStyleText preserves Markdown block prefixes and balanced emphasis markers', () => {
    const patternsSrc = extractSlice(
        appSrc,
        'const blockedStyleSentencePattern = ',
        'const loggedBlockedStyleFragments = ',
    );
    const filterSrc = extractSlice(
        appSrc,
        'const markdownBlockPrefixPattern = ',
        'const historyStyleCache = new WeakMap();',
    );
    const sandbox = {
        settings: { styleFilterEnabled: true },
        loggedBlockedStyleFragments: new Set(),
        findUiTemplateUpdateBlock: () => null,
        normalizeStyleFilterHit: (s) => String(s || '').trim(),
        cardUtils: { transformUnprotectedText: (text, fn) => fn(text) },
        console,
        Array,
        String,
        Set,
        RegExp,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${patternsSrc}\n${filterSrc}\nthis.filterBlockedStyleText = filterBlockedStyleText;`, sandbox);

    assert.equal(
        sandbox.filterBlockedStyleText('**不是他不想说，而是他说不出口。这是真正要加粗的后半句**'),
        '**这是真正要加粗的后半句**',
    );
    assert.equal(
        sandbox.filterBlockedStyleText('> 这不是偶然，而是必然。后面的引用内容'),
        '> 后面的引用内容',
    );
    assert.equal(
        sandbox.filterBlockedStyleText('第一句**极其**重要'),
        '第一句重要',
    );
    assert.equal(
        sandbox.filterBlockedStyleText('**她露出了一抹笑容。**下一句'),
        '下一句',
    );
    assert.equal(
        sandbox.filterBlockedStyleText('> 这不是偶然，而是必然。'),
        '',
    );
});

test('app lifecycle restores opening UI templates on mount, toggle, and view switch', () => {
    const selectCharApply = extractSlice(
        appSrc,
        '// Load Character Specific Data\n            applyCharacterScopedResources(char);',
        'if (char.recentGenerationTimes)',
    );
    assert.match(selectCharApply, /ensureInitialUiTemplateBlocks\(\);/);

    // 2.0.7 unified startup restore into selectCharacter(..., { silent: true })
    assert.match(
        appSrc,
        /if \(await selectCharacter\(index, false, \{ silent: true \}\)\) await scrollChatToBottom\(\);/,
    );

    const viewWatch = extractSlice(
        appSrc,
        'watch(currentView, (newView) => {',
        '// --- Character-scoped persistence ---',
    );
    assert.match(viewWatch, /if \(newView === 'chat'\) \{\s*refreshExecutableHtmlFrames\(\);/);

    assert.match(
        appSrc,
        /watch\(\(\) => settings\.uiTemplateEnabled,[\s\S]*?ensureInitialUiTemplateBlocks\(\)/,
    );
});
