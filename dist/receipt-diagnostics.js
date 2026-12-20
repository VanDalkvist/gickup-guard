"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BackupFailure = void 0;
exports.sanitizeDiagnostic = sanitizeDiagnostic;
exports.inspectProvider = inspectProvider;
exports.failureDiagnostic = failureDiagnostic;
const api_1 = require("./api");
const stages = ['reconcile_inventory', 'github_inventory', 'github_account', 'gitlab_account',
    'gitlab_group', 'source_visibility', 'local_state', 'preflight', 'transfer_verify'];
const codes = ['provider_http', 'request_failed', 'account_mismatch', 'visibility_below_minimum',
    'retry_source_not_visible', 'isolated_source_unavailable', 'failed'];
function sanitizeDiagnostic(value) {
    if (!value || !stages.includes(value.stage) || !codes.includes(value.code))
        return undefined;
    const { stage, code, httpStatus } = value;
    return { stage, code, ...(code === 'provider_http' && Number.isInteger(httpStatus) &&
            httpStatus >= 400 && httpStatus < 600 ? { httpStatus } : {}) };
}
class BackupFailure extends Error {
    diagnostic;
    constructor(diagnostic, message, cause) {
        super(message, { cause });
        this.diagnostic = diagnostic;
    }
}
exports.BackupFailure = BackupFailure;
async function inspectProvider(stage, operation) {
    try {
        return await operation();
    }
    catch (error) {
        const diagnostic = error instanceof api_1.ApiError ?
            { stage, code: 'provider_http', httpStatus: error.status } : { stage, code: 'request_failed' };
        throw new BackupFailure(diagnostic, error instanceof Error ? error.message : 'Backup provider failed', error);
    }
}
function failureDiagnostic(error, fallback) {
    return error instanceof BackupFailure ? sanitizeDiagnostic(error.diagnostic) : { stage: fallback, code: 'failed' };
}
