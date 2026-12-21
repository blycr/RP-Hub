'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const rootDir = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(rootDir, 'assets/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
const uiSrc = fs.readFileSync(path.join(rootDir, 'assets/js/ui-components.js'), 'utf8').replace(/\r\n/g, '\n');
const htmlSrc = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8').replace(/\r\n/g, '\n');

const extract = (src, start, end) => {
    const from = src.indexOf(start);
    const to = src.indexOf(end, from + start.length);
    assert.ok(from >= 0 && to > from, `Cannot find block: ${start} .. ${end}`);
    return src.slice(from, to);
};

test('importCharacterData passes fromSquare flag on embedded import and normalizes title suffixes safely', () => {
    assert.match(appSrc, /importCharacterData\(data,\s*avatar,\s*\{\s*activate:\s*false,\s*fromSquare:\s*true\s*\}\)/);
    assert.match(appSrc, /const importCharacterData = async \(rawData,\s*avatarUrl,\s*\{\s*askImageGeneration = true,\s*activate = true,\s*fromSquare = false\s*\} = \{\}\)/);
    assert.match(appSrc, /const isImmediateSquareImport = fromSquare === true && ageMs >= 0 && ageMs < 30000;/);
    assert.match(appSrc, /if \(isRecent && \(matchExact \|\| matchNormalized \|\| isImmediateSquareImport\)\)/);
    assert.match(uiSrc, /const DuplicateImportModal = \{/);
    assert.match(htmlSrc, /<duplicate-import-modal\s+:state="duplicateImportModal"\s+@decide="resolveDuplicateImportDecision">/);
});

test('importCharacterData detects duplicates by plazaId or name and supports update, copy, cancel, and atomic rollback', async () => {
    const block = extract(
        appSrc,
        '        const normalizeImportName = (raw) =>',
        '        const importCharacter = (event) => {',
    );

    const createHarness = ({ initialCharacters = [], currentIndex = -1, decision = 'cancel', saveShouldFail = false, pendingPlaza = null } = {}) => {
        let uuidSeq = 1;
        const prompts = [];
        const toasts = [];
        const runtimeHooks = [];
        const selectedCalls = [];
        const characters = { value: JSON.parse(JSON.stringify(initialCharacters)) };
        const sandbox = {
            characters,
            currentCharacterIndex: { value: currentIndex },
            currentView: { value: 'square' },
            useCharacterDeck: { value: false },
            characterDeck: { value: null },
            characterSearchQuery: { value: '' },
            showAddCharacterMenu: { value: false },
            defaultAvatar: 'data:image/png;base64,DEFAULT',
            systemRegexNames: new Set(),
            window: { __rphub_pending_plaza_card__: pendingPlaza },
            Date, Math, Number, String, Boolean, JSON, Array, Object, Set, console,
            generateUUID: () => `uuid-new-${uuidSeq++}`,
            cloneForStorage: (v) => JSON.parse(JSON.stringify(v)),
            normalizeWorldInfoEntry: (e) => ({ ...e, normalized: true }),
            normalizeUiTemplate: (t) => ({ ...t, normalizedUi: true }),
            sanitizeUiTemplateImportEntry: (t) => ({ ...t }),
            cardUtils: {
                parseImportedCharacterCard: (raw) => ({
                    name: raw.name,
                    description: raw.description || '',
                    first_mes: raw.first_mes || '',
                    personality: raw.personality || '',
                    creator_notes: raw.creator_notes || '',
                    worldInfoEntries: raw.worldInfoEntries || [],
                    regexScripts: raw.regexScripts || [],
                    uiTemplates: raw.uiTemplates || [],
                }),
                normalizeImportedRegexScript: (s) => ({ ...s, normalizedRegex: true }),
            },
            promptDuplicateImportDecision: async (info) => {
                prompts.push(info);
                return decision;
            },
            saveCharactersNow: async () => {
                if (saveShouldFail) throw new Error('disk full');
            },
            applyCharacterScopedResources: (c) => runtimeHooks.push(['resources', c.uuid]),
            loadGlobalUiTemplateRuntimeForCharacter: (c) => runtimeHooks.push(['uiRuntime', c.uuid]),
            ensureInitialUiTemplateBlocks: () => runtimeHooks.push(['uiBlocks']),
            enforceSpecialRules: () => runtimeHooks.push(['rules']),
            selectCharacter: async (idx, ask) => { selectedCalls.push({ idx, ask }); return true; },
            nextTick: async () => {},
            showToast: (msg, type) => toasts.push({ msg, type }),
        };
        const api = vm.runInNewContext(`${block}\n({ importCharacterData, findDuplicateImportCharacter, applyCharacterInPlaceUpdate })`, sandbox);
        return { api, sandbox, characters, prompts, toasts, runtimeHooks, selectedCalls };
    };

    // 1. plazaId match (even when author renamed title) + 'update': preserves uuid/createdAt/chat stats, updates UI templates & worldInfo, refreshes active runtime
    const hUpdate = createHarness({
        initialCharacters: [{
            uuid: 'orig-uuid-1',
            name: '旧标题卡 v1',
            description: '旧设定',
            avatar: 'data:image/png;base64,OLD',
            plazaId: 'plaza-123',
            plazaLastKnownUpdatedAt: '2026-11-01T00:00:00Z',
            __rphubSyncPlazaDeleted__: true,
            createdAt: 1000,
            recentGenerationTimes: [1200],
            worldInfo: [],
            regexScripts: [],
            uiTemplates: [],
        }],
        currentIndex: 0,
        decision: 'update',
        pendingPlaza: { cardId: 'plaza-123', name: '新标题卡 v2', updatedAt: '2026-12-21T00:00:00Z', receivedAt: Date.now() },
    });
    const updated = await hUpdate.api.importCharacterData(
        {
            name: '新标题卡 v2',
            description: '新设定',
            worldInfoEntries: [{ keys: ['世界'], content: '新条目' }],
            regexScripts: [{ name: 'r1', findRegex: 'a', replaceString: 'b' }],
            uiTemplates: [{ name: '状态栏 v2', html: '<div/>' }],
        },
        'data:image/png;base64,NEW',
        { activate: false, fromSquare: true },
    );
    assert.equal(hUpdate.prompts.length, 1);
    assert.equal(hUpdate.prompts[0].matchBy, 'plazaId');
    assert.equal(hUpdate.characters.value.length, 1, 'in-place update must not duplicate character');
    assert.equal(updated.uuid, 'orig-uuid-1');
    assert.equal(updated.createdAt, 1000);
    assert.deepEqual(updated.recentGenerationTimes, [1200]);
    assert.equal(updated.name, '新标题卡 v2');
    assert.equal(updated.avatar, 'data:image/png;base64,NEW');
    assert.equal(updated.worldInfo.length, 1);
    assert.equal(updated.worldInfo[0].normalized, true);
    assert.equal(updated.regexScripts[0].normalizedRegex, true);
    assert.equal(updated.uiTemplates[0].normalizedUi, true);
    assert.equal(updated.plazaLastKnownUpdatedAt, '2026-12-21T00:00:00Z');
    assert.equal(updated.__rphubSyncPlazaDeleted__, undefined);
    assert.deepEqual(hUpdate.runtimeHooks, [['resources', 'orig-uuid-1'], ['uiRuntime', 'orig-uuid-1'], ['uiBlocks'], ['rules']]);

    // 2. 'copy' explicitly creates a new independent character
    const hCopy = createHarness({
        initialCharacters: [{ uuid: 'orig-uuid-1', name: '同卡', plazaId: 'plaza-123', avatar: 'data:image/png;base64,OLD' }],
        decision: 'copy',
        pendingPlaza: { cardId: 'plaza-123', name: '同卡', updatedAt: '2026-12-21T00:00:00Z', receivedAt: Date.now() },
    });
    const copied = await hCopy.api.importCharacterData({ name: '同卡' }, 'data:image/png;base64,NEW', { activate: false, fromSquare: true });
    assert.equal(hCopy.characters.value.length, 2);
    assert.notEqual(copied.uuid, 'orig-uuid-1');

    // 3. 'cancel' leaves character list untouched and clears pending plaza metadata
    const hCancel = createHarness({
        initialCharacters: [{ uuid: 'orig-uuid-1', name: '同卡', plazaId: 'plaza-123' }],
        decision: 'cancel',
        pendingPlaza: { cardId: 'plaza-123', name: '同卡', receivedAt: Date.now() },
    });
    const cancelled = await hCancel.api.importCharacterData({ name: '同卡' }, 'data:image/png;base64,NEW', { activate: false, fromSquare: true });
    assert.equal(cancelled, null);
    assert.equal(hCancel.characters.value.length, 1);
    assert.equal(hCancel.sandbox.window.__rphub_pending_plaza_card__, null);

    // 4. Local JSON import without avatar matches by exact name and preserves existing avatar on 'update'
    const hJson = createHarness({
        initialCharacters: [{ uuid: 'local-1', name: '本地角色', description: '旧', avatar: 'data:image/png;base64,KEEP_ME' }],
        decision: 'update',
    });
    const jsonUpdated = await hJson.api.importCharacterData({ name: '本地角色', description: '新' }, null, { activate: true });
    assert.equal(hJson.prompts[0].matchBy, 'name');
    assert.equal(jsonUpdated.avatar, 'data:image/png;base64,KEEP_ME');
    assert.equal(jsonUpdated.description, '新');
    assert.equal(hJson.selectedCalls.length, 1);

    // 5. Save failure rolls back in-place update atomically
    const hFail = createHarness({
        initialCharacters: [{ uuid: 'orig-1', name: '原名', description: '原设定', avatar: 'data:image/png;base64,OLD' }],
        decision: 'update',
        saveShouldFail: true,
    });
    await assert.rejects(
        () => hFail.api.importCharacterData({ name: '原名', description: '损坏更新' }, 'data:image/png;base64,NEW', { activate: false }),
        /disk full/,
    );
    assert.equal(hFail.characters.value[0].description, '原设定');
    assert.equal(hFail.characters.value[0].avatar, 'data:image/png;base64,OLD');
});
