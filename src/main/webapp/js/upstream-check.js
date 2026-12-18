/**
 * Checks the upstream GitHub repository for newer releases on app startup
 * and shows a non-blocking banner prompting the user to rebase.
 *
 * Reads base release metadata from ./upstream-version.json.
 * Skips embed/viewer/client/lightbox modes.
 */
(function () {
	var METADATA_URL = 'upstream-version.json';
	var DISMISS_STORAGE_KEY = 'drawio_upstream_ignored_version';
	var BANNER_ID = 'drawio-upstream-update-banner';
	var REBASE_CMD = 'node scripts/rebase-upstream.mjs';

	function shouldSkipAutomaticCheck() {
		try {
			if (window.location.protocol === 'file:') {
				return true;
			}
			var params = typeof urlParams !== 'undefined' ? urlParams : {};
			if (
				params.embed === '1' ||
				params.embedInline === '1' ||
				params.client === '1' ||
				params.lightbox === '1'
			) {
				return true;
			}
		} catch (e) {
			// Ignore and proceed
		}
		return false;
	}

	function parseVersion(tag) {
		if (!tag || typeof tag !== 'string') {
			return null;
		}
		var cleaned = tag.trim().replace(/^v/i, '').split('-')[0];
		var parts = cleaned.split('.');
		if (parts.length === 0) {
			return null;
		}
		var nums = [];
		for (var i = 0; i < parts.length; i++) {
			var n = parseInt(parts[i], 10);
			if (isNaN(n)) {
				return null;
			}
			nums.push(n);
		}
		return nums;
	}

	function compareVersions(a, b) {
		var va = parseVersion(a);
		var vb = parseVersion(b);
		if (!va || !vb) {
			return 0;
		}
		var maxLen = Math.max(va.length, vb.length);
		for (var i = 0; i < maxLen; i++) {
			var na = i < va.length ? va[i] : 0;
			var nb = i < vb.length ? vb[i] : 0;
			if (na > nb) return 1;
			if (na < nb) return -1;
		}
		return 0;
	}

	function getIgnoredVersion() {
		try {
			return window.localStorage.getItem(DISMISS_STORAGE_KEY);
		} catch (e) {
			return null;
		}
	}

	function setIgnoredVersion(version) {
		try {
			window.localStorage.setItem(DISMISS_STORAGE_KEY, version);
		} catch (e) {
			// Ignore storage errors (e.g. private browsing)
		}
	}

	function injectStyles() {
		if (document.getElementById('drawio-upstream-update-styles')) {
			return;
		}
		var style = document.createElement('style');
		style.id = 'drawio-upstream-update-styles';
		style.textContent = [
			'#' + BANNER_ID + ' {',
			'  position: fixed;',
			'  right: 16px;',
			'  bottom: 16px;',
			'  z-index: 100000;',
			'  max-width: 380px;',
			'  width: calc(100vw - 32px);',
			'  padding: 14px 16px;',
			'  border-radius: 10px;',
			'  background: #ffffff;',
			'  color: #1f2328;',
			'  border: 1px solid #d0d7de;',
			'  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);',
			'  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
			'  font-size: 13px;',
			'  line-height: 1.45;',
			'  box-sizing: border-box;',
			'}',
			'#' + BANNER_ID + ' .up-header {',
			'  display: flex;',
			'  align-items: center;',
			'  justify-content: space-between;',
			'  gap: 8px;',
			'  margin-bottom: 6px;',
			'}',
			'#' + BANNER_ID + ' .up-title {',
			'  font-weight: 600;',
			'  font-size: 13.5px;',
			'  color: #b45309;',
			'}',
			'#' + BANNER_ID + ' .up-close {',
			'  border: none;',
			'  background: transparent;',
			'  color: #57606a;',
			'  font-size: 18px;',
			'  line-height: 1;',
			'  cursor: pointer;',
			'  padding: 0 4px;',
			'}',
			'#' + BANNER_ID + ' .up-close:hover { color: #1f2328; }',
			'#' + BANNER_ID + ' .up-cmd-row {',
			'  display: flex;',
			'  align-items: center;',
			'  gap: 6px;',
			'  margin: 10px 0;',
			'}',
			'#' + BANNER_ID + ' .up-cmd {',
			'  flex: 1;',
			'  padding: 6px 8px;',
			'  border-radius: 6px;',
			'  background: #f6f8fa;',
			'  border: 1px solid #d0d7de;',
			'  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
			'  font-size: 11.5px;',
			'  color: #1f2328;',
			'  overflow-x: auto;',
			'  white-space: nowrap;',
			'}',
			'#' + BANNER_ID + ' .up-btn {',
			'  border: 1px solid #d0d7de;',
			'  background: #f6f8fa;',
			'  color: #1f2328;',
			'  border-radius: 6px;',
			'  padding: 5px 10px;',
			'  font-size: 12px;',
			'  cursor: pointer;',
			'  white-space: nowrap;',
			'}',
			'#' + BANNER_ID + ' .up-btn:hover { background: #eaeef2; }',
			'#' + BANNER_ID + ' .up-btn-primary {',
			'  background: #f08705;',
			'  border-color: #d87a04;',
			'  color: #ffffff;',
			'  text-decoration: none;',
			'  display: inline-block;',
			'}',
			'#' + BANNER_ID + ' .up-btn-primary:hover { background: #d87a04; }',
			'#' + BANNER_ID + ' .up-actions {',
			'  display: flex;',
			'  align-items: center;',
			'  justify-content: space-between;',
			'  gap: 8px;',
			'}',
			'@media (prefers-color-scheme: dark) {',
			'  #' + BANNER_ID + ' {',
			'    background: #1f242c;',
			'    color: #e6edf3;',
			'    border-color: #3d444d;',
			'    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);',
			'  }',
			'  #' + BANNER_ID + ' .up-title { color: #f59e0b; }',
			'  #' + BANNER_ID + ' .up-close { color: #9198a1; }',
			'  #' + BANNER_ID + ' .up-close:hover { color: #e6edf3; }',
			'  #' + BANNER_ID + ' .up-cmd, #' + BANNER_ID + ' .up-btn {',
			'    background: #2b313a;',
			'    border-color: #3d444d;',
			'    color: #e6edf3;',
			'  }',
			'  #' + BANNER_ID + ' .up-btn:hover { background: #363d47; }',
			'}'
		].join('\n');
		document.head.appendChild(style);
	}

	function removeBanner() {
		var existing = document.getElementById(BANNER_ID);
		if (existing && existing.parentNode) {
			existing.parentNode.removeChild(existing);
		}
	}

	function showUpdateBanner(meta, release) {
		injectStyles();
		removeBanner();

		var banner = document.createElement('div');
		banner.id = BANNER_ID;
		banner.setAttribute('role', 'status');
		banner.setAttribute('aria-live', 'polite');

		var header = document.createElement('div');
		header.className = 'up-header';

		var title = document.createElement('span');
		title.className = 'up-title';
		title.textContent = 'Upstream release available: ' + release.tag_name;

		var closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'up-close';
		closeBtn.setAttribute('aria-label', 'Dismiss update notification');
		closeBtn.textContent = '\u00d7';
		closeBtn.addEventListener('click', removeBanner);

		header.appendChild(title);
		header.appendChild(closeBtn);

		var body = document.createElement('div');
		body.textContent =
			'Your fork is based on ' +
			meta.baseTag +
			'. Rebase on ' +
			meta.upstreamRepo +
			' to pull in the latest release:';

		var cmdRow = document.createElement('div');
		cmdRow.className = 'up-cmd-row';

		var cmd = document.createElement('code');
		cmd.className = 'up-cmd';
		cmd.textContent = REBASE_CMD;

		var copyBtn = document.createElement('button');
		copyBtn.type = 'button';
		copyBtn.className = 'up-btn';
		copyBtn.textContent = 'Copy';
		copyBtn.addEventListener('click', function () {
			if (navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(REBASE_CMD).then(
					function () {
						copyBtn.textContent = 'Copied!';
						window.setTimeout(function () {
							copyBtn.textContent = 'Copy';
						}, 1800);
					},
					function () {
						copyBtn.textContent = 'Failed';
					}
				);
			}
		});

		cmdRow.appendChild(cmd);
		cmdRow.appendChild(copyBtn);

		var actions = document.createElement('div');
		actions.className = 'up-actions';

		var ignoreBtn = document.createElement('button');
		ignoreBtn.type = 'button';
		ignoreBtn.className = 'up-btn';
		ignoreBtn.textContent = 'Ignore ' + release.tag_name;
		ignoreBtn.addEventListener('click', function () {
			setIgnoredVersion(release.tag_name);
			removeBanner();
		});

		var releaseLink = document.createElement('a');
		releaseLink.className = 'up-btn up-btn-primary';
		releaseLink.href =
			release.html_url ||
			'https://github.com/' + meta.upstreamRepo + '/releases/latest';
		releaseLink.target = '_blank';
		releaseLink.rel = 'noopener noreferrer';
		releaseLink.textContent = 'View release';

		actions.appendChild(ignoreBtn);
		actions.appendChild(releaseLink);

		banner.appendChild(header);
		banner.appendChild(body);
		banner.appendChild(cmdRow);
		banner.appendChild(actions);

		document.body.appendChild(banner);
	}

	function checkUpstreamRelease(options) {
		var force = options && options.force === true;

		if (!force && shouldSkipAutomaticCheck()) {
			return Promise.resolve({ skipped: true });
		}

		return fetch(METADATA_URL, { cache: 'no-store' })
			.then(function (resp) {
				if (!resp.ok) {
					throw new Error('Could not load ' + METADATA_URL + ' (' + resp.status + ')');
				}
				return resp.json();
			})
			.then(function (meta) {
				if (!meta || !meta.upstreamRepo || !meta.baseTag) {
					throw new Error('Invalid ' + METADATA_URL + ' format');
				}

				var apiUrl =
					'https://api.github.com/repos/' + meta.upstreamRepo + '/releases/latest';

				return fetch(apiUrl, {
					headers: { Accept: 'application/vnd.github+json' }
				})
					.then(function (resp) {
						if (!resp.ok) {
							throw new Error('GitHub API returned ' + resp.status);
						}
						return resp.json();
					})
					.then(function (release) {
						var latestTag = release && release.tag_name;
						if (!latestTag) {
							return { updateAvailable: false, meta: meta };
						}

						var baseVersion = meta.baseVersion || meta.baseTag;
						var isNewer = compareVersions(latestTag, baseVersion) > 0;

						if (isNewer && (force || getIgnoredVersion() !== latestTag)) {
							showUpdateBanner(meta, release);
						}

						return {
							updateAvailable: isNewer,
							current: meta.baseTag,
							latest: latestTag,
							url: release.html_url
						};
					});
			})
			.catch(function (err) {
				if (window.console && console.debug) {
					console.debug('[upstream-check] skipped:', err.message || err);
				}
				return { error: err.message || String(err) };
			});
	}

	window.checkUpstreamRelease = checkUpstreamRelease;

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', function () {
			window.setTimeout(checkUpstreamRelease, 1500);
		});
	} else {
		window.setTimeout(checkUpstreamRelease, 1500);
	}
})();
