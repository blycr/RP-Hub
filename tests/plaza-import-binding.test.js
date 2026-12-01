'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(rootDir, 'assets/js/app.js'), 'utf8');

test('importCharacterData passes fromSquare flag on embedded import and normalizes title suffixes safely', () => {
    assert.match(appSrc, /importCharacterData\(data,\s*avatar,\s*\{\s*activate:\s*false,\s*fromSquare:\s*true\s*\}\)/);
    assert.match(appSrc, /const importCharacterData = async \(rawData,\s*avatarUrl,\s*\{\s*askImageGeneration = true,\s*activate = true,\s*fromSquare = false\s*\} = \{\}\)/);
    assert.match(appSrc, /const isImmediateSquareImport = fromSquare === true && ageMs >= 0 && ageMs < 30000;/);
    assert.match(appSrc, /if \(isRecent && \(matchExact \|\| matchNormalized \|\| isImmediateSquareImport\)\)/);
});
