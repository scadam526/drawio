#!/usr/bin/env node
/**
 * Checks for a newer release in the upstream GitHub repo and optionally
 * rebases the current branch onto it, updating src/main/webapp/upstream-version.json.
 *
 * Usage:
 *   node scripts/rebase-upstream.mjs            # fetch, rebase onto latest upstream release, update tracking file
 *   node scripts/rebase-upstream.mjs --check    # check only (do not rebase)
 *   node scripts/rebase-upstream.mjs --target v33.1.0
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const metaPath = path.join(repoRoot, 'src', 'main', 'webapp', 'upstream-version.json');

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const targetIdx = args.indexOf('--target');
const explicitTarget = targetIdx !== -1 ? args[targetIdx + 1] : null;

function git(gitArgs, opts = {}) {
	return execFileSync('git', gitArgs, {
		cwd: repoRoot,
		encoding: 'utf8',
		stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
		...opts
	});
}

function parseVersion(tag) {
	if (!tag || typeof tag !== 'string') return null;
	const parts = tag.trim().replace(/^v/i, '').split('-')[0].split('.');
	const nums = parts.map((p) => Number.parseInt(p, 10));
	return nums.length > 0 && nums.every((n) => !Number.isNaN(n)) ? nums : null;
}

function compareVersions(a, b) {
	const va = parseVersion(a);
	const vb = parseVersion(b);
	if (!va || !vb) return 0;
	const len = Math.max(va.length, vb.length);
	for (let i = 0; i < len; i++) {
		const na = va[i] ?? 0;
		const nb = vb[i] ?? 0;
		if (na > nb) return 1;
		if (na < nb) return -1;
	}
	return 0;
}

function readMeta() {
	return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
}

function writeMeta(meta) {
	fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
}

function hasUpstreamRemote() {
	try {
		const remotes = git(['remote']).trim().split(/\r?\n/);
		return remotes.includes('upstream');
	} catch {
		return false;
	}
}

async function fetchLatestRelease(upstreamRepo) {
	try {
		const resp = await fetch(`https://api.github.com/repos/${upstreamRepo}/releases/latest`, {
			headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'drawio-upstream-rebase' }
		});
		if (!resp.ok) {
			throw new Error(`GitHub API returned ${resp.status}`);
		}
		const data = await resp.json();
		return data.tag_name || null;
	} catch (err) {
		console.warn(`Could not query GitHub API (${err.message}); falling back to git tags if available.`);
		return null;
	}
}

function latestGitTag() {
	const tags = git(['tag', '--list', 'v*'])
		.trim()
		.split(/\r?\n/)
		.filter((t) => parseVersion(t) !== null);
	tags.sort(compareVersions);
	return tags.length > 0 ? tags[tags.length - 1] : null;
}

async function main() {
	const meta = readMeta();
	const upstreamRepo = meta.upstreamRepo || 'jgraph/drawio';
	const currentBase = meta.baseTag || `v${meta.baseVersion}`;

	let latestTag = explicitTarget || (await fetchLatestRelease(upstreamRepo));

	if (checkOnly) {
		if (!latestTag) {
			console.error('Could not determine latest upstream release.');
			process.exit(1);
		}
		const cmp = compareVersions(latestTag, meta.baseVersion || currentBase);
		console.log(`Current base:   ${currentBase} (${meta.baseCommit})`);
		console.log(`Latest release: ${latestTag} (${upstreamRepo})`);
		if (cmp > 0) {
			console.log('\nNew upstream release available! Run:');
			console.log('  node scripts/rebase-upstream.mjs');
		} else {
			console.log('\nYou are already on the latest upstream release.');
		}
		return;
	}

	// Ensure working tree is clean before rebasing
	const status = git(['status', '--porcelain']).trim();
	if (status.length > 0) {
		console.error('Working tree has uncommitted changes. Commit or stash them before rebasing.');
		process.exit(1);
	}

	if (!hasUpstreamRemote()) {
		console.error('Missing git remote "upstream". Add it first:');
		console.error(`  git remote add upstream https://github.com/${upstreamRepo}.git`);
		process.exit(1);
	}

	console.log('Fetching upstream and tags...');
	git(['fetch', 'upstream', '--tags'], { inherit: true });

	if (!latestTag) {
		latestTag = latestGitTag();
	}
	if (!latestTag) {
		console.error('Could not determine target upstream tag.');
		process.exit(1);
	}

	if (!explicitTarget && compareVersions(latestTag, meta.baseVersion || currentBase) <= 0) {
		console.log(`Already up to date with upstream release ${latestTag} (current base: ${currentBase}).`);
		return;
	}

	const currentBranch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
	console.log(`Rebasing branch "${currentBranch}" onto "${latestTag}"...`);

	try {
		git(['rebase', latestTag], { inherit: true });
	} catch {
		console.error('\nRebase paused due to conflicts.');
		console.error('1. Resolve conflicts and run: git add <files> && git rebase --continue');
		console.error('2. To cancel: git rebase --abort');
		console.error(
			`3. After rebase completes, update src/main/webapp/upstream-version.json to ${latestTag}.`
		);
		process.exit(1);
	}

	const newCommit = git(['rev-parse', '--short', latestTag]).trim();
	const newVersion = latestTag.replace(/^v/i, '');
	const updatedAt = new Date().toISOString().slice(0, 10);

	const updatedMeta = {
		...meta,
		upstreamRepo,
		baseTag: latestTag,
		baseVersion: newVersion,
		baseCommit: newCommit,
		updatedAt
	};
	writeMeta(updatedMeta);

	git(['add', path.relative(repoRoot, metaPath)]);
	const diffExit = (() => {
		try {
			git(['diff', '--cached', '--quiet']);
			return 0;
		} catch {
			return 1;
		}
	})();

	if (diffExit !== 0) {
		git(['commit', '-m', `chore: record upstream base ${latestTag}`], { inherit: true });
	}

	console.log(`\nRebased onto ${latestTag} (${newCommit}) and updated upstream-version.json.`);
	console.log(`Push your rebased branch with:\n  git push --force-with-lease origin ${currentBranch}`);
}

main().catch((err) => {
	console.error(err.message || err);
	process.exit(1);
});
