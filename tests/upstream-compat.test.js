'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('the public repository carries product code, not internal process docs', () => {
    // This repo is public and is served by GitHub Pages. Agent instructions and
    // maintenance/release records belong to the private maintenance repository;
    // they were published here until 2026-11-13 and must not return.
    const repoRoot = path.join(__dirname, '..');
    for (const internal of ['AGENTS.md', 'MAINTENANCE.md', 'HANDOFF.md']) {
        assert.equal(
            fs.existsSync(path.join(repoRoot, internal)),
            false,
            `${internal} is an internal process document and must not live in the public repo`,
        );
    }
    const gitignore = read('.gitignore');
    for (const internal of ['AGENTS.md', 'MAINTENANCE.md', 'HANDOFF.md']) {
        assert.match(gitignore, new RegExp(`^${internal.replace('.', '\\.')}$`, 'm'));
    }
    // Product docs must not link to the removed files.
    for (const doc of ['README.md', 'README.en.md']) {
        assert.doesNotMatch(read(doc), /\(MAINTENANCE\.md|\(AGENTS\.md/);
    }
});

test('upstream 1a51cdb endpoint migration moves only the former host and keeps legacy lookup', () => {
    const app = read('assets/js/app.js');
    const start = app.indexOf('        const LEGACY_API_ORIGINS = Object.freeze(');
    const end = app.indexOf('        const normalizeApiProviderSettings = ', start);
    assert.ok(start >= 0 && end > start, 'migration block must exist');

    const makeSettings = () => ({
        apiUrl: 'https://sta1n.ai/v1',
        customApiProviders: [
            { id: 'sta1n-old', apiUrl: 'https://sta1n.ai/v1' },
            { id: 'other', apiUrl: 'https://api.deepseek.com/v1' },
            { id: 'lookalike', apiUrl: 'https://sta1n.ai.example.com/v1' },
            { id: 'bare', apiUrl: 'not a url' },
        ],
    });
    const run = (settings) => vm.runInNewContext(
        `(() => { ${app.slice(start, end)}; return migrateLegacyApiOrigins(); })()`,
        { settings, URL },
    );

    const settings = makeSettings();
    // URL is available in the sandbox, so the real function runs against it.
    const changed = run(settings);
    assert.equal(changed, true);
    assert.equal(settings.apiUrl, 'https://cdn.sta1n.cn/v1');
    assert.equal(settings.customApiProviders[0].apiUrl, 'https://cdn.sta1n.cn/v1');
    // Untouched: a different provider, a lookalike host, and an unparseable value.
    assert.equal(settings.customApiProviders[1].apiUrl, 'https://api.deepseek.com/v1');
    assert.equal(settings.customApiProviders[2].apiUrl, 'https://sta1n.ai.example.com/v1');
    assert.equal(settings.customApiProviders[3].apiUrl, 'not a url');
    // Provider ids own the API keys, so they must never change.
    assert.deepEqual(
        settings.customApiProviders.map(provider => provider.id),
        ['sta1n-old', 'other', 'lookalike', 'bare'],
    );

    // A second run is a no-op, so reloading does not re-save.
    assert.equal(run(settings), false);

    // Nothing to migrate: already-new endpoints stay untouched.
    const clean = { apiUrl: 'https://cdn.sta1n.cn/v1', customApiProviders: [{ id: 'x', apiUrl: 'https://cdn.sta1n.cn/v1' }] };
    assert.equal(run(clean), false);
    assert.equal(clean.apiUrl, 'https://cdn.sta1n.cn/v1');

    // getApiProviderByUrl recognizes the former sta1n.ai endpoint as the built-in sta1n provider.
    const lookupStart = app.indexOf('        const getApiProviderByUrl = (url) => {');
    const lookupEnd = app.indexOf('        const getProviderDisplayName = ', lookupStart);
    assert.ok(lookupStart >= 0 && lookupEnd > lookupStart, 'getApiProviderByUrl must exist');
    const builtInSta1n = { id: 'sta1n', apiUrl: 'https://cdn.sta1n.cn/v1' };
    const otherProvider = { id: 'other', apiUrl: 'https://api.deepseek.com/v1' };
    const lookup = (url) => vm.runInNewContext(
        `(() => { ${app.slice(lookupStart, lookupEnd)}; return getApiProviderByUrl(targetUrl); })()`,
        {
            targetUrl: url,
            normalizeApiProviderUrl: (value) => String(value || '').trim().replace(/\/+$/, ''),
            allApiProviderOptions: { value: [builtInSta1n, otherProvider] },
            getApiProviderById: (id) => id === 'sta1n' ? builtInSta1n : undefined,
        },
    );
    assert.equal(lookup('https://sta1n.ai/v1')?.id, 'sta1n');
    assert.equal(lookup('https://cdn.sta1n.cn/v1')?.id, 'sta1n');
    assert.equal(lookup('https://api.deepseek.com/v1')?.id, 'other');

    // The former host must not reappear as a code default.
    assert.doesNotMatch(app, /apiUrl: 'https:\/\/sta1n\.ai/);
    const core = read('assets/js/core-utils.js');
    assert.doesNotMatch(core, /https:\/\/sta1n\.ai/);
});

test('manual model controls bind the active quick slot to its provider', () => {
    const source = read('assets/js/ui-components.js');
    const start = source.indexOf('    const ModelSelectorModal = {');
    const end = source.indexOf('    const PaginationControls = {', start);
    assert.ok(start >= 0 && end > start);
    const component = vm.runInNewContext(`${source.slice(start, end)}\nModelSelectorModal`);
    assert.match(component.template, /@click="selectManual\(\)"/);
    assert.match(component.template, /@keydown.enter.prevent="selectManual\(\)"/);
    const events = [];
    const state = {
        target: 'quickModels', manualModelId: ' custom-model ', manualModelProviderId: 'provider-b',
        activeSlot: 1, draftSlotModels: ['old', '', ''], draftSlotProviderIds: ['provider-a', '', ''],
        $emit: (...args) => events.push(args),
    };
    state.chooseModel = component.methods.chooseModel.bind(state);
    component.methods.selectManual.call(state);
    assert.equal(events.length, 1);
    assert.equal(events[0][0], 'select-slots');
    assert.deepEqual(JSON.parse(JSON.stringify(events[0][1])), [
        { model: 'old', providerId: 'provider-a' },
        { model: 'custom-model', providerId: 'provider-b' },
        { model: '', providerId: '' },
    ]);
    state.target = 'model';
    component.methods.selectManual.call(state);
    assert.equal(events[1][0], 'select-manual');
});

test('numbering old and compressed memories preserves stored references across reloads', () => {
    const source = read('assets/js/data-services.js');
    const start = source.indexOf('// --- Shared summary memory utilities ---');
    const end = source.indexOf('// --- Context utilities ---', start);
    assert.ok(start >= 0 && end > start);
    const window = {};
    vm.runInNewContext(source.slice(start, end), { window, Vue: { markRaw: value => value } });
    const { numberClassicMemories, getNextClassicMemoryNo, flattenClassicMemories } = window.RPHubMemoryUtils;
    const memories = [
        { no: 7, turn: 3, summary: 'Previously cited fact' },
        { secondaryCompressed: true, turnStart: 1, turnEnd: 2,
            sourceMemories: [{ turn: 2, summary: 'Second turn' }, { turn: 1, summary: 'First turn' }] },
    ];
    numberClassicMemories(memories);
    assert.equal(memories[0].no, 7);
    assert.equal(memories[1].sourceMemories[1].no, 8);
    assert.equal(memories[1].sourceMemories[0].no, 9);
    assert.equal(memories[1].no, 10);
    const restored = JSON.parse(JSON.stringify(memories));
    numberClassicMemories(restored);
    assert.deepEqual(restored, memories);
    assert.equal(getNextClassicMemoryNo(restored), 11);
    assert.equal(new Set(flattenClassicMemories(restored).map(memory => memory.no)).size, 4);
});

test('new model filters retain provider capability, same-model identity and original list order', () => {
    const source = read('assets/js/app.js');
    const start = source.indexOf('        const selectableModels = computed(');
    const end = source.indexOf('        const getCharacterWICount =', start);
    assert.ok(start >= 0 && end > start);
    const models = [
        { id: 'same-model', providerId: 'b' },
        { id: 'text-embedding-3-small', providerId: 'a' },
        { id: 'same-model', providerId: 'a' },
        { id: 'bge-m3', providerId: 'a' },
    ];
    const originalOrder = [...models];
    const context = {
        computed: fn => ({ get value() { return fn(); } }),
        availableModels: { value: models }, modelSelectionTarget: { value: 'model' },
        activeModelTag: { value: 'all' }, modelSearchQuery: { value: '' },
        settings: { apiProviderId: 'a' }, popularModelFamilies: ['gpt', 'gemini'],
        getProviderDisplayName: id => id === 'a' ? 'Alpha' : 'Beta',
        isProviderEmbeddingEnabled: id => id === 'a',
    };
    const { filteredModels, modelTags } = vm.runInNewContext(
        `${source.slice(start, end)}\n({filteredModels, modelTags})`, context);
    assert.equal(filteredModels.value.filter(model => model.id === 'same-model').length, 2);
    assert.deepEqual(models, originalOrder, 'sorting must not mutate the shared model list');
    context.modelSelectionTarget.value = 'quickModels';
    assert.equal(filteredModels.value.some(model => /embedding/i.test(model.id)), false);
    context.modelSelectionTarget.value = 'memoryEmbeddingModel';
    assert.equal(filteredModels.value.every(model => model.providerId === 'a'), true);
    assert.equal(filteredModels.value.some(model => model.id === 'bge-m3'), true);
    assert.equal(modelTags.value[0].count, 3);
    context.modelSearchQuery.value = 'alpha';
    assert.equal(filteredModels.value.length, 3);
});

test('upstream 2.0.2 performance and embedded-page additions remain wired', () => {
    const app = read('assets/js/app.js');
    const index = read('index.html');
    const novel = read('novel/index.html');
    assert.match(app, /const historyStyleCache = new WeakMap\(\)/);
    assert.match(app, /const currentCharacterAvatar = computed\(\(\) =>/);
    assert.match(app, /const SUMMARY_KEEP_FLOORS_MAX = 50/);
    assert.match(app, /await yieldToUi\(\)/);
    assert.match(app, /type: 'RPHUB_THEME'/);
    assert.match(app, /RPH_FORUM_THEME_REQUEST/);
    assert.match(app, /window\.addEventListener\('rphub-theme-change'/);
    assert.match(app, /char\.plazaId = pending\.cardId/);
    assert.match(index, /currentCharacterAvatar/);
    assert.match(novel, /书评团/);
    assert.match(novel, /const startBookReview = async/);
    assert.match(novel, /marked\.parse/);
});

test('upstream 2.0.5 Gemini input obfuscation runs automatically with a fresh request prefix', () => {
    const apiSource = read('assets/js/api-utils.js');
    const window = {
        RPHubUtils: {
            extractApiErrorMessage: () => '',
            formatApiErrorMessage: () => '',
            getApiUsagePayload: () => null,
        },
        RPHubCardUtils: {
            extractNativeReasoning: () => '',
            isNativeReasoningPart: () => false,
        },
    };
    vm.runInNewContext(apiSource, {
        window, TextDecoder, AbortController,
        fetch: () => { throw new Error('unused'); },
        setTimeout, clearTimeout, setInterval, clearInterval,
    });
    assert.deepEqual(JSON.parse(JSON.stringify(window.RPHubApiUtils.buildUserInputToolMessages('真实输入', 'call_test'))), [
        {
            role: 'assistant',
            content: null,
            tool_calls: [{
                id: 'call_test',
                type: 'function',
                function: { name: 'read_user_input', arguments: '{}' },
            }],
        },
        {
            role: 'tool',
            tool_call_id: 'call_test',
            content: JSON.stringify({ source: 'user_input', text: '真实输入' }),
        },
    ]);
    const app = read('assets/js/app.js');
    const index = read('index.html');
    assert.match(app, /const obfuscateInput = \/gemini\/i\.test\(String\(requestModel \|\| ''\)\)/);
    assert.match(app, /buildUserInputToolMessages\(inputMessage\.content/);
    assert.match(app, /const prepareRequest = \(\) =>/);
    assert.match(app, /onBeforeRequest: prepareRequest/);
    assert.match(app, /prefix \+ inputPrompt/);
    assert.match(apiSource, /options\.onBeforeRequest\?\.\(\)/);
    assert.doesNotMatch(app, /settings\.inputObfuscation/);
    assert.doesNotMatch(index, /v-model="settings\.inputObfuscation"/);
    assert.doesNotMatch(index, /模型请求网关/);
    assert.doesNotMatch(index, /rphub-native-sync/);
    // The retired in-page sync experiment must not come back: cross-device
    // sync belongs to the installed userscript, and these modules were removed.
    for (const file of [
        'rphub-sync-native.js', 'rphub-sync-snapshot.js',
        'rphub-sync-crypto.js', 'rphub-sync-github.js',
    ]) {
        assert.equal(fs.existsSync(path.join(__dirname, '..', 'assets', 'js', file)), false, `${file} must stay removed`);
        assert.doesNotMatch(index, new RegExp(file.replace('.', '\\.')));
    }
    assert.match(index, /enterkeyhint="enter"/);
    assert.doesNotMatch(index, /@keydown\.enter\.exact\.prevent="sendMessage"/);
});

test('upstream 2.0.5 secret inputs, context markers and long durations are retained', () => {
    const ui = read('assets/js/ui-components.js');
    const index = read('index.html');
    const data = read('assets/js/data-services.js');
    assert.match(ui, /const SecretInput = \{/);
    assert.match(ui, /navigator\.clipboard\.writeText/);
    assert.match(ui, /`\$\{Math\.floor\(seconds \/ 60\)\}m\$\{seconds % 60\}s`/);
    assert.match(index, /<secret-input v-model="settings\.apiKey"/);
    assert.match(index, /<secret-input v-model="settings\.imageGenKey"/);
    assert.match(data, /const isMemory = message\.role !== 'system' && isRoleMemoryContextContent\(message\.content\);/);
    assert.match(data, /if \(isMemory \|\| recallCount > 0\)/);
});

test('upstream 2.0.6 sends images to the chat model instead of a vision model', () => {
    const app = read('assets/js/app.js');
    const index = read('index.html');
    const content = read('assets/js/built-in-content.js');
    // The standalone vision model and its recognition round trip are gone.
    assert.doesNotMatch(app, /visionModelProviderId/);
    assert.doesNotMatch(app, /settings\.visionModel/);
    assert.doesNotMatch(app, /recognizeChatImage/);
    assert.doesNotMatch(app, /image_recognition/);
    assert.doesNotMatch(app, /isRecognizingImages/);
    assert.doesNotMatch(index, /openModelSelector\('visionModel'\)/);
    assert.doesNotMatch(index, /image\.status/);
    // Images ride on the user message as image_url parts.
    assert.match(app, /const buildChatMessageContent = \(message, content\) => \{/);
    assert.match(app, /type: 'image_url', image_url: \{ url: image\.dataUrl, detail: 'high' \}/);
    assert.match(app, /content: buildChatMessageContent\(\{ role, _sourceIndexes \}, content\)/);
    assert.match(app, /pendingChatImages\.value\.map\(\(\{ dataUrl \}\) => \(\{ dataUrl \}\)\)/);
    // Pending-image reads still gate sending, and the 2.0.7 announcement is loaded.
    assert.match(index, /pendingChatImageReadCount > 0/);
    assert.match(content, /### RP-Hub 2\.0\.7/);
});

test('2.0.6 model settings list keeps every model entry in one place', () => {
    const index = read('index.html');
    const ui = read('assets/js/ui-components.js');
    const app = read('assets/js/app.js');
    assert.match(index, /<!-- Model Configuration Inputs -->[\s\S]*?v-for="item in \[[\s\S]*?target: 'quickModels'/);
    assert.match(index, /target: 'memoryClassicModel', label: '记忆总结模型'/);
    assert.match(index, /target: 'memoryEmbeddingModel', label: '记忆向量模型'/);
    assert.match(index, /target: 'uiTemplateModel', label: '变量分析模型'/);
    assert.match(ui, /target === 'quickModels' \? '聊天主模型' : '选择模型'/);
    // The consolidated list must be wired to real handlers, not a static list.
    assert.match(index, /@click="openModelSelector\(item\.target\)"/);
    assert.ok(app.includes("if (target === 'memoryClassicModel')"));
});

test('image messages never take the Gemini obfuscation prefix', () => {
    const app = read('assets/js/app.js');
    // The read_user_input swap must skip image-bearing messages: their content
    // becomes an array, and prepareRequest concatenates a string prefix onto it.
    const swap = app.match(/const inputIndex = obfuscateInput \? messages\.findIndex\([^;]*?\) : -1;/);
    assert.ok(swap, 'read_user_input swap index lookup must exist');
    assert.match(swap[0], /getMessageImages\(message\)\.length === 0/);
    // The prefix write still targets the same index that was excluded above.
    assert.match(app, /messages\[inputIndex\]\.content = apiMessages\[inputIndex\]\.content = prefix \+ inputPrompt/);
    assert.match(app, /const buildChatMessageContent = /);
});

test('buildChatMessageContent only adds image parts for user messages with data', () => {
    const app = read('assets/js/app.js');
    const start = app.indexOf('        const getMessageImages = (message) => {');
    const end = app.indexOf('        const clearPendingChatImages = ', start);
    assert.ok(start >= 0 && end > start);
    const chatHistory = {
        value: [
            { role: 'user', content: 'hi', imageAttachments: [{ dataUrl: 'data:image/png;base64,a' }, { dataUrl: '' }] },
            { role: 'assistant', content: 'reply', imageAttachments: [{ dataUrl: 'data:image/png;base64,b' }] },
        ],
    };
    const factory = vm.runInNewContext(
        `(() => { ${app.slice(start, end)}; return { getMessageImages, buildChatMessageContent }; })()`,
        { chatHistory },
    );
    assert.equal(factory.buildChatMessageContent({ role: 'user' }, 'hello'), 'hello');
    assert.deepEqual(
        JSON.parse(JSON.stringify(factory.buildChatMessageContent(
            { role: 'user', _sourceIndexes: [0] }, 'look'
        ))),
        [
            { type: 'text', text: 'look' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,a', detail: 'high' } },
        ],
    );
    assert.equal(factory.buildChatMessageContent({ role: 'assistant', _sourceIndexes: [1] }, 'reply'), 'reply');
    assert.deepEqual(
        JSON.parse(JSON.stringify(factory.buildChatMessageContent({ role: 'user', _sourceIndexes: [0] }, ''))),
        [{ type: 'image_url', image_url: { url: 'data:image/png;base64,a', detail: 'high' } }],
    );
});

test('upstream 2.0.7 chunked IndexedDB storage, parseMessage, getChatStats and plaza migration work cleanly', async () => {
    const builtinContentSrc = read('assets/js/built-in-content.js');
    const coreUtilsSrc = read('assets/js/core-utils.js');
    const dataServicesSrc = read('assets/js/data-services.js');
    const appSrc = read('assets/js/app.js');
    const indexHtml = read('index.html');
    const novelHtml = read('novel/index.html');

    // 1. Real behavioral test of parseMessage, getChatStats, and chunked list storage in data-services.js
    const storeMap = new Map();
    const keyTypeRank = (v) => (typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : Array.isArray(v) ? 3 : 4);
    const compareKeys = (a, b) => {
        const ra = keyTypeRank(a);
        const rb = keyTypeRank(b);
        if (ra !== rb) return ra - rb;
        if (ra === 1) return a - b;
        if (ra === 2) return a < b ? -1 : a > b ? 1 : 0;
        if (ra === 3) {
            for (let i = 0; i < Math.min(a.length, b.length); i++) {
                const cmp = compareKeys(a[i], b[i]);
                if (cmp !== 0) return cmp;
            }
            return a.length - b.length;
        }
        return 0;
    };
    const keyInRange = (key, range) => {
        if (!range) return true;
        if (range.lower !== undefined) {
            const cmp = compareKeys(key, range.lower);
            if (cmp < 0 || (cmp === 0 && range.lowerOpen)) return false;
        }
        if (range.upper !== undefined) {
            const cmp = compareKeys(key, range.upper);
            if (cmp > 0 || (cmp === 0 && range.upperOpen)) return false;
        }
        return true;
    };
    const makeReq = (executor) => {
        const req = {};
        queueMicrotask(() => {
            try {
                req.result = executor();
                req.onsuccess?.({ target: req });
            } catch (err) {
                req.error = err;
                req.onerror?.({ target: req });
            }
        });
        return req;
    };
    const fakeStore = {
        get: (key) => makeReq(() => {
            for (const [k, v] of storeMap.entries()) {
                if (compareKeys(k, key) === 0) return structuredClone(v);
            }
            return undefined;
        }),
        getAll: (range) => makeReq(() => {
            const entries = [...storeMap.entries()]
                .filter(([k]) => keyInRange(k, range))
                .sort((a, b) => compareKeys(a[0], b[0]));
            return entries.map(([, v]) => structuredClone(v));
        }),
        getAllKeys: (range) => makeReq(() => (
            [...storeMap.keys()]
                .filter(k => keyInRange(k, range))
                .sort(compareKeys)
        )),
        put: (val, key) => makeReq(() => {
            for (const k of [...storeMap.keys()]) {
                if (compareKeys(k, key) === 0) storeMap.delete(k);
            }
            storeMap.set(key, structuredClone(val));
            return key;
        }),
        delete: (keyOrRange) => makeReq(() => {
            const isRange = keyOrRange && typeof keyOrRange === 'object' && !Array.isArray(keyOrRange) && keyOrRange._isRange;
            for (const k of [...storeMap.keys()]) {
                if (isRange ? keyInRange(k, keyOrRange) : compareKeys(k, keyOrRange) === 0) {
                    storeMap.delete(k);
                }
            }
        }),
    };
    const fakeDb = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => fakeStore,
        transaction: () => {
            const tx = {
                objectStore: () => fakeStore,
                abort: () => setTimeout(() => tx.onabort?.(), 0),
            };
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
        },
        close: () => {},
    };
    const sandbox = {
        window: {},
        document: { currentScript: null },
        console,
        Vue: { toRaw: (v) => v },
        IDBKeyRange: {
            bound: (lower, upper, lowerOpen = false, upperOpen = false) => ({ _isRange: true, lower, upper, lowerOpen, upperOpen }),
        },
        indexedDB: {
            open: () => makeReq(() => fakeDb),
            databases: async () => [{ name: 'RPHubDB', version: 1 }],
        },
        DOMException,
        structuredClone,
        queueMicrotask,
        setTimeout,
        clearTimeout,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(builtinContentSrc, sandbox);
    vm.runInContext(coreUtilsSrc, sandbox);
    vm.runInContext(dataServicesSrc, sandbox);

    const { parseMessage } = sandbox.window.RPHubUtils;
    const { getChatStats } = sandbox.window.RPHubContextUtils;
    const storage = sandbox.window.RPHubStorage;

    const msgObj = { role: 'assistant', content: '<thinking>plan</thinking>Hello world' };
    const parsed1 = parseMessage(msgObj);
    const parsed2 = parseMessage(msgObj);
    assert.equal(parsed1, parsed2, 'parseMessage must cache result per object+content');
    assert.equal(parsed1.main, 'Hello world');
    assert.equal(parsed1.rawCot, 'plan');

    const stats = getChatStats([
        { role: 'assistant', content: 'Opening' },
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hey' },
        { role: 'user', content: 'Next' },
    ]);
    assert.equal(stats.floors, 4);
    assert.equal(stats.turns, 1);
    assert.equal(stats.messageCount, 4);

    // Chunked chat list save (initial + incremental chunk), read back, and delete behavior
    await storage.initDB();
    const list1 = [
        { id: 'm1', role: 'assistant', content: 'Opening' },
        { id: 'm2', role: 'user', content: 'Hello' },
    ];
    await storage.prepareListSave('chat', 'char-1', list1)();
    const loaded1 = await storage.getScopedStoredValue('chat', 'char-1', { track: true });
    assert.equal(loaded1.length, 2);
    assert.equal(loaded1[1].content, 'Hello');

    const list2 = [...loaded1, { id: 'm3', role: 'assistant', content: 'Reply' }];
    await storage.prepareListSave('chat', 'char-1', list2)();
    const loaded2 = await storage.getScopedStoredValue('chat', 'char-1', { track: true });
    assert.equal(loaded2.length, 3);
    assert.equal(loaded2[2].content, 'Reply');

    // Verify chunked header + page array keys were written in IndexedDB
    const arrayKeys = [...storeMap.keys()].filter(Array.isArray);
    assert.ok(arrayKeys.some(k => k[0] === 'rp_hub_chat_char-1' && k[1] === 0), 'header key [key, 0] must exist');
    assert.ok(arrayKeys.some(k => k[0] === 'rp_hub_chat_char-1' && k[1] === 1), 'incremental page key [key, 1] must exist');

    await storage.deleteScopedStoredValue('chat', 'char-1');
    const loadedAfterDelete = await storage.getScopedStoredValue('chat', 'char-1');
    assert.equal(loadedAfterDelete, undefined);

    // 2. Plaza domain migration + preserved custom features
    assert.match(appSrc, /const squareBaseUrl = 'https:\/\/rphforum\.sta1n\.cn\/'/);
    assert.match(appSrc, /allowedSquareOrigins = new Set\(\[new URL\(squareBaseUrl\)\.origin, 'https:\/\/rphforum\.zeabur\.app'\]\)/);
    assert.match(indexHtml, /<chat-message-row\b/);
    assert.match(indexHtml, /v-model\.number="settings\.temperature"/, 'quick-panel temperature slider must stay available');
    assert.doesNotMatch(indexHtml, /<meta\s+name="rphub-update-api"/i, 'update-check meta must stay disabled');
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'assets', 'js', 'presence.js')), false, 'deprecated presence.js must stay removed');
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'assets', 'js', 'cloud-backup.js')), false, 'plaintext cloud-backup.js must stay omitted');
    assert.match(novelHtml, /const NOVEL_LIBRARY_STORAGE_KEY = 'rp_hub_novel_library'/);
    assert.match(novelHtml, /version: 2/);
});
