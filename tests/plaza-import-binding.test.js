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

test('parseCharacterCardBuffer detects PNG and JSON character cards by content regardless of file extension', () => {
    const coreSrc = fs.readFileSync(path.join(rootDir, 'assets/js/core-utils.js'), 'utf8').replace(/\r\n/g, '\n');
    const win = {
        RPHubBuiltinContent: { imageStyleArtists: [], activeTools: [] },
        RPHubLatestUpdate: {},
    };
    const sandbox = {
        window: win,
        console,
        TextDecoder,
        TextEncoder,
        Uint8Array,
        DataView,
        ArrayBuffer,
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    };
    vm.runInNewContext(coreSrc, sandbox);
    const cardUtils = win.RPHubCardUtils;
    assert.equal(typeof cardUtils.isPngBuffer, 'function');
    assert.equal(typeof cardUtils.parseCharacterCardBuffer, 'function');

    const makeChunk = (type, data) => {
        const typeBuf = Buffer.from(type, 'ascii');
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(data.length, 0);
        const crcBuf = Buffer.alloc(4);
        return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
    };
    const pngSig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const cardPayload = { spec: 'chara_card_v2', data: { name: 'ContentDetected', description: 'desc' } };
    const charaB64 = Buffer.from(JSON.stringify(cardPayload), 'utf8').toString('base64');
    const validPng = Buffer.concat([
        pngSig,
        makeChunk('tEXt', Buffer.from(`chara\0${charaB64}`, 'utf8')),
        makeChunk('IEND', Buffer.alloc(0)),
    ]);
    const validArrBuf = validPng.buffer.slice(validPng.byteOffset, validPng.byteOffset + validPng.byteLength);
    const pngResult = cardUtils.parseCharacterCardBuffer(validArrBuf);
    assert.equal(pngResult.format, 'png');
    assert.equal(pngResult.data.data.name, 'ContentDetected');

    // PNG without character chunks preserves err.chunks diagnostics
    const emptyPng = Buffer.concat([pngSig, makeChunk('IEND', Buffer.alloc(0))]);
    const emptyArrBuf = emptyPng.buffer.slice(emptyPng.byteOffset, emptyPng.byteOffset + emptyPng.byteLength);
    assert.throws(
        () => cardUtils.parseCharacterCardBuffer(emptyArrBuf),
        (err) => err && typeof err.chunks === 'object' && /No character data found in PNG/.test(err.message),
    );

    // UTF-8 BOM-prefixed JSON buffer (V1 flat card with marker field)
    const bomJson = Buffer.from('\uFEFF' + JSON.stringify({ name: 'JsonCard', description: 'ok', first_mes: 'hi' }), 'utf8');
    const jsonArrBuf = bomJson.buffer.slice(bomJson.byteOffset, bomJson.byteOffset + bomJson.byteLength);
    const jsonResult = cardUtils.parseCharacterCardBuffer(jsonArrBuf);
    assert.equal(jsonResult.format, 'json');
    assert.equal(jsonResult.data.name, 'JsonCard');

    // Accepts V2/V3 spec, Pygmalion flat format, and RP-Hub empty self-export
    assert.equal(cardUtils.looksLikeCharacterCardData({ spec: 'chara_card_v2', data: {} }), true);
    assert.equal(cardUtils.looksLikeCharacterCardData({ spec: 'chara_card_v3', data: {} }), true);
    assert.equal(cardUtils.looksLikeCharacterCardData({ char_name: 'Legacy', char_persona: 'quiet' }), true);
    const selfExport = cardUtils.buildCharacterCardData({ name: '' });
    assert.equal(cardUtils.looksLikeCharacterCardData(selfExport), true);

    // Rejects unrelated JSON (e.g. package.json / empty object)
    for (const nonCard of [
        { name: 'rphub', version: '1.0.0', description: 'app' },
        {},
    ]) {
        const buf = Buffer.from(JSON.stringify(nonCard), 'utf8');
        const arrBuf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        assert.throws(
            () => cardUtils.parseCharacterCardBuffer(arrBuf),
            /无法识别为有效的 PNG 或 JSON 角色卡/,
        );
    }

    // Rejects PNG carrying ComfyUI-style workflow JSON in tEXt chunk (preserves err.chunks)
    const comfyJson = JSON.stringify({
        '1': { class_type: 'KSampler', inputs: { seed: 42, steps: 20, cfg: 7, sampler_name: 'euler' } },
    });
    const comfyPng = Buffer.concat([
        pngSig,
        makeChunk('tEXt', Buffer.from(`prompt\0${comfyJson}`, 'utf8')),
        makeChunk('IEND', Buffer.alloc(0)),
    ]);
    const comfyArrBuf = comfyPng.buffer.slice(comfyPng.byteOffset, comfyPng.byteOffset + comfyPng.byteLength);
    assert.throws(
        () => cardUtils.parseCharacterCardBuffer(comfyArrBuf),
        (err) => err && typeof err.chunks === 'object' && /PNG 中未包含有效的角色卡数据/.test(err.message),
    );

    // Non-PNG / non-JSON arbitrary binary rejected cleanly
    const garbage = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xFF, 0xFE]);
    const garbageArrBuf = garbage.buffer.slice(garbage.byteOffset, garbage.byteOffset + garbage.byteLength);
    assert.throws(
        () => cardUtils.parseCharacterCardBuffer(garbageArrBuf),
        /无法识别为有效的 PNG 或 JSON 角色卡/,
    );
});

test('character card import UI and handlers do not restrict by file extension or accept attribute', () => {
    const workshopSrc = fs.readFileSync(path.join(rootDir, 'character/index.html'), 'utf8').replace(/\r\n/g, '\n');

    const importCharBlock = extract(
        appSrc,
        '        const importCharacter = (event) => {',
        '        const buildCharacterExportData = (char) =>',
    );
    assert.match(importCharBlock, /cardUtils\.parseCharacterCardBuffer\(buffer\)/);
    assert.doesNotMatch(importCharBlock, /endsWith\(['"]\.png['"]\)/);
    assert.doesNotMatch(importCharBlock, /endsWith\(['"]\.json['"]\)/);
    assert.doesNotMatch(importCharBlock, /不支持的文件格式/);
    assert.match(importCharBlock, /endsWith\(['"]\.jsonl['"]\)/);

    const addModalBlock = extract(uiSrc, '    const AddCharacterModal = {', '    const AutoImageGenModal = {');
    assert.match(addModalBlock, /@change="\$emit\('import-character', \$event\)"/);
    assert.doesNotMatch(addModalBlock, /accept="\.png,\.json"/);
    assert.match(addModalBlock, /accept="\.jsonl"/);

    assert.doesNotMatch(workshopSrc, /accept="\.png,\.json,application\/json,image\/png"/);
    const workshopImportBlock = extract(
        workshopSrc,
        '                const importCharacterCard = (event) => {',
        '                // Storage Logic',
    );
    assert.match(workshopImportBlock, /cardUtils\.parseCharacterCardBuffer\(buffer\)/);
    assert.doesNotMatch(workshopImportBlock, /endsWith\(['"]\.png['"]\)/);
    assert.doesNotMatch(workshopImportBlock, /endsWith\(['"]\.json['"]\)/);
    assert.doesNotMatch(workshopImportBlock, /只支持导入/);
});
