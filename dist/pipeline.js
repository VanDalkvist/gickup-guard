"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.preflight = preflight;
exports.postflight = postflight;
exports.runPipeline = runPipeline;
const state_1 = require("./state");
const policy_1 = require("./policy");
const checkpoint_1 = require("./checkpoint");
const receipt_diagnostics_1 = require("./receipt-diagnostics");
const TRANSFER_TIMEOUT_MS = 30 * 60 * 1000;
const RETRY_COOLDOWN_MS = 60 * 1000;
const RETRY_BUDGET_MS = 5 * 60 * 1000;
function notifyProgress(services, value) {
    try {
        services.progress?.(value);
    }
    catch { /* No backup decision depends on progress. */ }
}
function ownedRepos(all, config) {
    const names = new Set(config.source.github.owners.map(o => o.name.toLowerCase()));
    return all.filter(x => names.has(x.owner.login.toLowerCase()));
}
function destinationFor(repo, config, gitlabUser, group) {
    const owner = config.source.github.owners.find(o => o.name.toLowerCase() === repo.owner.login.toLowerCase());
    if (!owner)
        throw new Error('Unconfigured owner');
    if (repo.id !== undefined && config.destination.gitlab.isolatedRepositoryIds?.includes(repo.id))
        return group + '/github-' + repo.id + '/' + repo.name;
    return (owner.kind === 'user' ? gitlabUser : group + '/' + owner.name.toLowerCase()) + '/' + repo.name;
}
async function preflight(services, now = new Date()) {
    const { provider, state, config } = services;
    const prior = state.getPending();
    const verified = state.getVerified();
    const discovery = new Set(prior);
    const [all, githubUser, gitlabUser] = await Promise.all([
        (0, receipt_diagnostics_1.inspectProvider)('github_inventory', () => provider.githubRepositories()),
        (0, receipt_diagnostics_1.inspectProvider)('github_account', () => provider.githubUser()),
        (0, receipt_diagnostics_1.inspectProvider)('gitlab_account', () => provider.gitlabUser()),
    ]);
    const expectedUser = config.source.github.owners.find(o => o.kind === 'user');
    if (githubUser.toLowerCase() !== expectedUser.name.toLowerCase()) {
        throw new receipt_diagnostics_1.BackupFailure({ stage: 'github_account', code: 'account_mismatch' }, 'GitHub token user does not match configured personal account');
    }
    const rootId = await (0, receipt_diagnostics_1.inspectProvider)('gitlab_group', () => provider.verifyRootGroup());
    if (!Number.isSafeInteger(rootId))
        throw new receipt_diagnostics_1.BackupFailure({ stage: 'gitlab_group', code: 'request_failed' }, 'Invalid GitLab root group ID');
    const included = ownedRepos(all, config);
    for (const owner of config.source.github.owners) {
        const count = included.filter(x => x.owner.login.toLowerCase() === owner.name.toLowerCase()).length;
        if (count < owner.minVisible)
            throw new receipt_diagnostics_1.BackupFailure({ stage: 'source_visibility', code: 'visibility_below_minimum' }, 'GitHub token visibility below configured baseline for ' + owner.name);
    }
    const visible = new Set(included.map(x => x.full_name.toLowerCase()));
    const unreachable = [...prior].filter(x => !visible.has(x));
    if (unreachable.length)
        throw new receipt_diagnostics_1.BackupFailure({ stage: 'source_visibility', code: 'retry_source_not_visible' }, 'Previously pending repositories are no longer visible; refusing to drop retry state');
    for (const repo of included) {
        if (services.audit || Object.hasOwn(verified, String(repo.id)))
            discovery.add(repo.full_name.toLowerCase());
    }
    const isolatedIds = config.destination.gitlab.isolatedRepositoryIds ?? [];
    for (const id of isolatedIds) {
        const matches = included.filter(repo => repo.id === id);
        if (matches.length !== 1 || matches[0].fork || config.source.github.exclude.some(name => name.toLowerCase() === matches[0].full_name.toLowerCase())) {
            throw new receipt_diagnostics_1.BackupFailure({ stage: 'source_visibility', code: 'isolated_source_unavailable' }, 'Configured isolated source ID missing, ambiguous or excluded: ' + id);
        }
        discovery.add(matches[0].full_name.toLowerCase());
    }
    const selected = (0, policy_1.selectCandidates)(included, config, discovery, now);
    const plan = { version: 1, startedAt: now.toISOString(), examined: selected.length,
        matched: 0, cached: 0, empty: 0, queued: [], errors: [] };
    let checked = 0;
    notifyProgress(services, { stage: 'checking', checked, total: selected.length });
    const sourceReader = !services.audit && services.sourceReader;
    const width = 3;
    let window = [];
    for (const [index, repo] of selected.entries()) {
        if (sourceReader && index % width === 0) {
            window = await Promise.allSettled(selected.slice(index, index + width)
                .map(item => Promise.resolve().then(() => sourceReader(item.clone_url))));
        }
        const key = String(repo.id);
        try {
            const read = window[index % width];
            if (read?.status === 'rejected')
                throw read.reason;
            const sourceRefs = read ? read.value : await provider.githubRefs(repo.clone_url);
            if (Object.keys(sourceRefs).length === 0) {
                delete verified[key];
                plan.empty++;
                continue;
            }
            const target = destinationFor(repo, config, gitlabUser, provider.rootGroup);
            const fingerprint = (0, checkpoint_1.fingerprintRefs)(sourceRefs);
            const previous = verified[key];
            if (!services.audit && !prior.has(repo.full_name.toLowerCase()) &&
                previous?.target === target && previous.fingerprint === fingerprint) {
                plan.cached++;
                plan.matched++;
                continue;
            }
            delete verified[key];
            const existing = await provider.gitlabRefs(target);
            if (existing === null || Object.keys((0, policy_1.refDifferences)(sourceRefs, existing)).length > 0) {
                plan.queued.push({ repositoryId: repo.id, name: repo.full_name, repo: repo.name, owner: repo.owner.login,
                    target, refs: sourceRefs, pushedAt: repo.pushed_at,
                    carriedFromPrevious: prior.has(repo.full_name.toLowerCase()) });
            }
            else {
                (0, checkpoint_1.recordVerified)(verified, repo.id, target, fingerprint, now);
                plan.matched++;
            }
        }
        catch (error) {
            delete verified[key];
            plan.errors.push({ name: repo.full_name, reason: String(error instanceof Error ? error.message : error) });
        }
        finally {
            notifyProgress(services, { stage: 'checking', checked: ++checked, total: selected.length });
        }
    }
    const unsafe = (0, policy_1.ambiguousNames)(plan.queued.map(x => ({ name: x.name, repo: x.repo })), all);
    if (unsafe.size) {
        for (const name of unsafe)
            plan.errors.push({ name, reason: 'Duplicate repository name across owners; cannot safely use Gickup include' });
        plan.queued = plan.queued.filter(x => !unsafe.has(x.name));
    }
    state.writePlan(plan);
    state.setPending([...plan.queued.map(x => x.name), ...plan.errors.map(x => x.name)], verified);
    (0, state_1.appendSummary)('## Gickup Guard / preflight\n\n' +
        '| Selected | Already matched | Cached (no GitLab repo reads) | Needs transfer | Errors | Empty sources |\n' +
        '| ---: | ---: | ---: | ---: | ---: | ---: |\n' +
        `| ${plan.examined} | ${plan.matched} | ${plan.cached} | ${plan.queued.length} | ${plan.errors.length} | ${plan.empty} |\n`);
    return plan;
}
async function transfer(services, plan, ports, deadline) {
    const rateLimited = new Set(), attempted = new Set();
    const { provider, config, workspace, githubToken, gitlabToken } = services;
    const groups = new Map();
    for (const item of plan.queued) {
        const namespace = item.target.slice(0, item.target.lastIndexOf('/'));
        const key = item.owner + '\0' + namespace;
        const items = groups.get(key) ?? [];
        items.push(item);
        groups.set(key, items);
    }
    for (const items of groups.values()) {
        if (deadline !== undefined && ports.clock() >= deadline)
            break;
        const ownerName = items[0].owner;
        const namespace = items[0].target.slice(0, items[0].target.lastIndexOf('/'));
        try {
            if (namespace.startsWith(provider.rootGroup + '/')) {
                const slug = namespace.slice(provider.rootGroup.length + 1);
                if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(slug))
                    throw new Error('Invalid target subgroup');
                const verifiedNamespace = await provider.ensurePrivateSubgroup(slug, await provider.verifyRootGroup());
                if (verifiedNamespace !== namespace)
                    throw new Error('Target subgroup mismatch');
            }
            const timeout = deadline === undefined ? TRANSFER_TIMEOUT_MS : Math.min(TRANSFER_TIMEOUT_MS, deadline - ports.clock());
            if (timeout <= 0)
                break;
            for (const item of items)
                attempted.add(item.name);
            const outcome = await ports.transfer(ownerName, namespace, items.map(x => x.repo), config.source.github.exclude, workspace, githubToken, gitlabToken, timeout, items);
            if (outcome.failed) {
                for (const item of items)
                    if (outcome.rateLimited.includes(item.name))
                        rateLimited.add(item.name);
                process.stdout.write('::warning::Transfer reported an error for a configured owner; verifying refs\n');
            }
        }
        catch {
            process.stdout.write('::warning::Transfer unavailable for a configured owner; verifying refs\n');
        }
    }
    return { rateLimited, attempted };
}
async function postflight(services, plan, verified = [], clock = Date.now, pass = 'initial') {
    const { provider, state } = services;
    const checkpoints = state.getVerified();
    const result = { version: 1, verified: [...verified], pending: [...plan.errors] };
    let checked = 0;
    notifyProgress(services, { stage: 'verifying', checked, total: plan.queued.length, confirmed: 0, pass });
    for (const item of plan.queued) {
        delete checkpoints[String(item.repositoryId)];
        try {
            const actual = await provider.gitlabRefs(item.target);
            if (actual === null) {
                result.pending.push({ name: item.name, reason: 'Missing GitLab project', kind: 'destination_missing' });
                continue;
            }
            let differences = (0, policy_1.refDifferences)(item.refs, actual);
            const exact = Object.keys(differences).length === 0;
            if (!exact) {
                // A concurrent source push is not part of this run's snapshot. A new
                // GitLab SHA is acceptable only when it now matches live GitHub.
                const fresh = await provider.githubRefs('https://github.com/' + item.name + '.git');
                differences = Object.fromEntries(Object.entries(differences).filter(([key]) => actual[key] !== fresh[key] || fresh[key] === undefined));
            }
            if (Object.keys(differences).length) {
                result.pending.push({ name: item.name, reason: 'Unverified captured refs: ' + Object.keys(differences).length, kind: 'refs_mismatch' });
                continue;
            }
            if (exact)
                (0, checkpoint_1.recordVerified)(checkpoints, item.repositoryId, item.target, (0, checkpoint_1.fingerprintRefs)(item.refs), new Date(clock()));
            result.verified.push(item.name);
        }
        catch (error) {
            result.pending.push({ name: item.name, reason: error instanceof Error ? error.message : String(error) });
        }
        finally {
            notifyProgress(services, { stage: 'verifying', checked: ++checked, total: plan.queued.length, confirmed: result.verified.length - verified.length, pass });
        }
    }
    state.setPending(result.pending.map(x => x.name), checkpoints);
    state.writeResult(result);
    (0, state_1.appendSummary)('## Gickup Guard / postflight\n\n' +
        '| Verified against initial refs | Still pending |\n| ---: | ---: |\n' +
        `| ${result.verified.length} | ${result.pending.length} |\n` +
        (result.pending.length ? '\nUnresolved entries were saved for retry.\n' : '\nAll required Git refs verified.\n'));
    return result;
}
async function runPipeline(services, ports) {
    const plan = await preflight(services, new Date(ports.clock()));
    // Snapshot and conservative retry backlog are persisted before any transfer.
    notifyProgress(services, { stage: 'sending', queued: plan.queued.length, pass: 'initial' });
    const first = await transfer(services, plan, ports);
    let result = await postflight(services, plan, [], ports.clock);
    const eligible = new Set(result.pending.filter(x => x.kind && first.rateLimited.has(x.name)).map(x => x.name));
    const retry = plan.queued.filter(item => eligible.has(item.name));
    if (retry.length) {
        const deadline = ports.clock() + RETRY_BUDGET_MS;
        (0, state_1.appendSummary)('GitLab rate limited ' + retry.length + ' unverified transfers; one bounded retry after cooldown.');
        notifyProgress(services, { stage: 'retry_wait', queued: retry.length, pass: 'retry' });
        await ports.sleep(RETRY_COOLDOWN_MS);
        notifyProgress(services, { stage: 'sending', queued: retry.length, pass: 'retry' });
        const attempt = await transfer(services, { ...plan, queued: retry }, ports, deadline);
        if (attempt.attempted.size) {
            // Retain every unresolved item outside the actual retry and accumulate verified names.
            result = await postflight(services, { ...plan, queued: retry.filter(x => attempt.attempted.has(x.name)),
                errors: result.pending.filter(x => !attempt.attempted.has(x.name)) }, result.verified, ports.clock, 'retry');
        }
    }
    if (result.pending.length)
        throw new Error(result.pending.length + ' repositories still require a verified backup');
}
