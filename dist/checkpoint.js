"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fingerprintRefs = fingerprintRefs;
exports.validateVerified = validateVerified;
exports.recordVerified = recordVerified;
const { createHash } = require('node:crypto');
function fingerprintRefs(refs) {
    const entries = Object.entries(refs).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}
function validateVerified(raw) {
    // Old pending-only artifacts have no verified entries; never infer a verified copy.
    if (raw === undefined)
        return {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw new Error('Invalid verified state');
    const entries = Object.entries(raw);
    for (const [id, value] of entries) {
        if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) || !value ||
            typeof value.target !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(value.target) ||
            typeof value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprint) ||
            typeof value.verifiedAt !== 'string' || !Number.isFinite(Date.parse(value.verifiedAt))) {
            throw new Error('Invalid verified repository checkpoint');
        }
    }
    return Object.fromEntries(entries.map(([id, value]) => [id, {
            target: value.target, fingerprint: value.fingerprint, verifiedAt: value.verifiedAt,
        }]));
}
function recordVerified(verified, id, target, fingerprint, now) {
    if (id !== undefined && Number.isSafeInteger(id) && id > 0) {
        verified[String(id)] = { target, fingerprint, verifiedAt: now.toISOString() };
    }
}
