'use strict';

const {
	app,
	BrowserWindow,
	Menu,
	dialog,
	ipcMain,
	protocol,
	shell
} = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const APP_SCHEME = 'app';
const APP_HOST = 'drawio-personal';
const SHIM_PATHNAME = '/__desktop_fs_shim.js';
const SHIM_SCRIPT_TAG = '<script src="/__desktop_fs_shim.js"></script>';

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.xml': 'text/xml; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
	'.properties': 'text/plain; charset=utf-8',
	'.wasm': 'application/wasm',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.eot': 'application/vnd.ms-fontobject',
	'.otf': 'font/otf',
	'.map': 'application/json; charset=utf-8'
};

protocol.registerSchemesAsPrivileged([
	{
		scheme: APP_SCHEME,
		privileges: {
			standard: true,
			secure: true,
			supportFetchAPI: true,
			corsEnabled: true,
			stream: true
		}
	}
]);

const args = process.argv.slice(1);
const isSmokeTest = args.includes('--smoke-test');
const smokeTestOutArg = args.find((arg) => arg.startsWith('--smoke-test-out='));
const smokeTestOutPath = smokeTestOutArg
	? smokeTestOutArg.slice('--smoke-test-out='.length)
	: null;
const useDevMode =
	!app.isPackaged && (args.includes('--dev') || process.env.DRAWIO_DEV === '1');

const webappRoot = app.isPackaged
	? path.join(process.resourcesPath, 'webapp')
	: path.resolve(__dirname, '..', 'src', 'main', 'webapp');

const shimFilePath = path.join(__dirname, 'fs-shim.js');
const iconPath = path.join(webappRoot, 'images', 'icon-512.png');

/** @type {Map<string, { filePath: string, name: string }>} */
const handleMap = new Map();

/** @type {Array<{ id: string, name: string }>} */
let pendingLaunchEntries = [];

/** @type {Set<BrowserWindow>} */
const windows = new Set();

function registerHandle(filePath) {
	const resolved = path.resolve(filePath);
	const id = crypto.randomUUID();
	const entry = {
		id,
		name: path.basename(resolved)
	};
	handleMap.set(id, { filePath: resolved, name: entry.name });
	return entry;
}

function getHandle(id) {
	if (typeof id !== 'string') {
		throw new Error('Invalid file handle ID.');
	}
	const record = handleMap.get(id);
	if (!record) {
		throw new Error('Unknown or expired file handle.');
	}
	return record;
}

function extractFilePathsFromArgv(argv, cwd) {
	const results = [];
	const startIndex = app.isPackaged ? 1 : 2;
	const baseDir = cwd || process.cwd();

	for (let i = startIndex; i < argv.length; i++) {
		const raw = argv[i];
		if (!raw || raw.startsWith('-') || raw === '.') {
			continue;
		}
		const resolved = path.resolve(baseDir, raw);
		if (resolved === __filename || resolved === path.resolve(__dirname)) {
			continue;
		}
		try {
			if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
				results.push(resolved);
			}
		} catch {
			// Ignore unreadable paths
		}
	}

	return results;
}

function convertWebTypesToFilters(types) {
	if (!Array.isArray(types) || types.length === 0) {
		return undefined;
	}

	const filters = [];
	for (const type of types) {
		if (!type || typeof type !== 'object' || !type.accept) {
			continue;
		}
		const extSet = new Set();
		for (const extList of Object.values(type.accept)) {
			if (!Array.isArray(extList)) {
				continue;
			}
			for (const ext of extList) {
				if (typeof ext === 'string') {
					const cleaned = ext.trim().replace(/^\.+/, '');
					if (cleaned) {
						extSet.add(cleaned);
					}
				}
			}
		}
		if (extSet.size > 0) {
			filters.push({
				name: type.description || 'Files',
				extensions: Array.from(extSet)
			});
		}
	}

	if (filters.length > 0) {
		filters.push({ name: 'All Files', extensions: ['*'] });
		return filters;
	}

	return undefined;
}

function getAppStartUrl() {
	const params = new URLSearchParams({ offline: '1' });
	if (useDevMode) {
		params.set('dev', '1');
	}
	return `${APP_SCHEME}://${APP_HOST}/index.html?${params.toString()}`;
}

function resolveSafeWebappPath(requestPathname) {
	let decodedPath;
	try {
		decodedPath = decodeURIComponent(requestPathname);
	} catch {
		return null;
	}

	if (decodedPath === '/' || decodedPath === '') {
		decodedPath = '/index.html';
	}

	const relativeReq = decodedPath.replace(/^\/+/, '');
	const candidate = path.resolve(webappRoot, relativeReq);
	const rel = path.relative(webappRoot, candidate);

	if (rel.startsWith('..') || path.isAbsolute(rel)) {
		return null;
	}

	return candidate;
}

function getContentType(filePath) {
	const ext = path.extname(filePath).toLowerCase();
	return MIME_TYPES[ext] || 'application/octet-stream';
}

function injectShimIntoIndexHtml(html) {
	const headMatch = /<head(\s[^>]*)?>/i.exec(html);
	if (headMatch) {
		const insertAt = headMatch.index + headMatch[0].length;
		return html.slice(0, insertAt) + '\n    ' + SHIM_SCRIPT_TAG + html.slice(insertAt);
	}
	return SHIM_SCRIPT_TAG + html;
}

function registerProtocolHandler() {
	protocol.handle(APP_SCHEME, async (request) => {
		let parsed;
		try {
			parsed = new URL(request.url);
		} catch {
			return new Response('Bad Request', { status: 400 });
		}

		if (parsed.hostname !== APP_HOST) {
			return new Response('Forbidden', { status: 403 });
		}

		if (parsed.pathname === SHIM_PATHNAME) {
			try {
				const shimSource = await fs.promises.readFile(shimFilePath, 'utf8');
				return new Response(shimSource, {
					status: 200,
					headers: {
						'Content-Type': 'application/javascript; charset=utf-8',
						'Cache-Control': 'no-store'
					}
				});
			} catch {
				return new Response('Shim not found', { status: 500 });
			}
		}

		const targetPath = resolveSafeWebappPath(parsed.pathname);
		if (!targetPath) {
			return new Response('Forbidden', { status: 403 });
		}

		try {
			const stat = await fs.promises.stat(targetPath);
			if (!stat.isFile()) {
				return new Response('Not Found', { status: 404 });
			}

			const isIndexHtml =
				path.resolve(targetPath) === path.resolve(webappRoot, 'index.html');

			if (isIndexHtml) {
				const rawHtml = await fs.promises.readFile(targetPath, 'utf8');
				const patchedHtml = injectShimIntoIndexHtml(rawHtml);
				return new Response(patchedHtml, {
					status: 200,
					headers: {
						'Content-Type': 'text/html; charset=utf-8',
						'Cache-Control': 'no-store'
					}
				});
			}

			const data = await fs.promises.readFile(targetPath);
			return new Response(data, {
				status: 200,
				headers: {
					'Content-Type': getContentType(targetPath)
				}
			});
		} catch (err) {
			if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
				return new Response('Not Found', { status: 404 });
			}
			return new Response('Internal Server Error', { status: 500 });
		}
	});
}

function registerIpcHandlers() {
	ipcMain.handle('desktop-fs:open-dialog', async (event, opts) => {
		const win = BrowserWindow.fromWebContents(event.sender) || undefined;
		const options = opts && typeof opts === 'object' ? opts : {};
		const properties = ['openFile'];
		if (options.multiple) {
			properties.push('multiSelections');
		}

		const filters = convertWebTypesToFilters(options.types);
		const result = await dialog.showOpenDialog(win, {
			properties,
			filters
		});

		if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
			return { canceled: true, entries: [] };
		}

		return {
			canceled: false,
			entries: result.filePaths.map((p) => registerHandle(p))
		};
	});

	ipcMain.handle('desktop-fs:save-dialog', async (event, opts) => {
		const win = BrowserWindow.fromWebContents(event.sender) || undefined;
		const options = opts && typeof opts === 'object' ? opts : {};
		const filters = convertWebTypesToFilters(options.types);
		const dialogOptions = {
			defaultPath:
				typeof options.suggestedName === 'string' && options.suggestedName
					? options.suggestedName
					: undefined,
			filters
		};

		const result = await dialog.showSaveDialog(win, dialogOptions);
		if (result.canceled || !result.filePath) {
			return { canceled: true, entry: null };
		}

		return {
			canceled: false,
			entry: registerHandle(result.filePath)
		};
	});

	ipcMain.handle('desktop-fs:read-file', async (_event, id) => {
		const record = getHandle(id);
		try {
			const [buf, stat] = await Promise.all([
				fs.promises.readFile(record.filePath),
				fs.promises.stat(record.filePath)
			]);
			return {
				exists: true,
				data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
				lastModified: Math.round(stat.mtimeMs)
			};
		} catch (err) {
			if (err && err.code === 'ENOENT') {
				return {
					exists: false,
					data: new Uint8Array(0),
					lastModified: 0
				};
			}
			throw err;
		}
	});

	ipcMain.handle('desktop-fs:write-file', async (_event, id, bytes) => {
		const record = getHandle(id);
		const buffer = Buffer.isBuffer(bytes)
			? bytes
			: bytes instanceof ArrayBuffer
				? Buffer.from(bytes)
				: ArrayBuffer.isView(bytes)
					? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
					: Buffer.from(bytes || []);

		await fs.promises.writeFile(record.filePath, buffer);
		const stat = await fs.promises.stat(record.filePath);
		return {
			lastModified: Math.round(stat.mtimeMs)
		};
	});

	ipcMain.handle('desktop-fs:stat-file', async (_event, id) => {
		const record = getHandle(id);
		let exists = false;
		let lastModified = 0;
		let writable = false;

		try {
			const stat = await fs.promises.stat(record.filePath);
			exists = true;
			lastModified = Math.round(stat.mtimeMs);
			try {
				await fs.promises.access(record.filePath, fs.constants.W_OK);
				writable = true;
			} catch {
				writable = false;
			}
		} catch (err) {
			if (err && err.code === 'ENOENT') {
				exists = false;
				try {
					await fs.promises.access(
						path.dirname(record.filePath),
						fs.constants.W_OK
					);
					writable = true;
				} catch {
					writable = false;
				}
			} else {
				throw err;
			}
		}

		return { exists, lastModified, writable };
	});

	ipcMain.handle('desktop-fs:consume-launch-files', () => {
		const entries = pendingLaunchEntries;
		pendingLaunchEntries = [];
		return entries;
	});
}

function buildAppMenu() {
	const template = [
		{
			label: 'File',
			submenu: [
				{
					label: 'New Window',
					accelerator: 'CmdOrCtrl+Shift+N',
					click: () => createWindow()
				},
				{ type: 'separator' },
				{ role: 'quit', label: 'Exit' }
			]
		},
		{
			label: 'Edit',
			submenu: [
				{ role: 'undo' },
				{ role: 'redo' },
				{ type: 'separator' },
				{ role: 'cut' },
				{ role: 'copy' },
				{ role: 'paste' },
				{ role: 'selectAll' }
			]
		},
		{
			label: 'View',
			submenu: [
				{ role: 'reload' },
				{ role: 'forceReload' },
				{ role: 'toggleDevTools' },
				{ type: 'separator' },
				{ role: 'resetZoom' },
				{ role: 'zoomIn' },
				{ role: 'zoomOut' },
				{ type: 'separator' },
				{ role: 'togglefullscreen' }
			]
		}
	];

	Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isInternalAppUrl(url) {
	try {
		const parsed = new URL(url);
		return parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST;
	} catch {
		return false;
	}
}

function openExternalSafe(url) {
	try {
		const parsed = new URL(url);
		if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
			shell.openExternal(url);
		}
	} catch {
		// Ignore invalid URLs
	}
}

function writeSmokeTestResult(result) {
	const serialized = JSON.stringify(result, null, 2);
	process.stdout.write(serialized + '\n');
	if (smokeTestOutPath) {
		try {
			fs.mkdirSync(path.dirname(smokeTestOutPath), { recursive: true });
			fs.writeFileSync(smokeTestOutPath, serialized, 'utf8');
		} catch (err) {
			process.stderr.write(`Failed to write smoke test output: ${err.message}\n`);
		}
	}
}

async function runSmokeTest(win) {
	const deadline = Date.now() + 15000;
	let lastState = null;
	let lastError = null;

	while (Date.now() < deadline) {
		try {
			lastState = await win.webContents.executeJavaScript(`
				(() => ({
					location: window.location.href,
					appLoaded: typeof window.App !== 'undefined' && typeof window.EditorUi !== 'undefined',
					mxIsElectron: typeof window.mxIsElectron !== 'undefined' ? window.mxIsElectron : null,
					hasOpenPicker: typeof window.showOpenFilePicker === 'function',
					hasSavePicker: typeof window.showSaveFilePicker === 'function',
					hasLaunchQueue: Boolean(window.launchQueue && typeof window.launchQueue.setConsumer === 'function'),
					hasUpstreamCheck: typeof window.checkUpstreamRelease === 'function',
					userAgent: navigator.userAgent
				}))()
			`);
			if (lastState && lastState.appLoaded) {
				break;
			}
		} catch (err) {
			lastError = err && err.message ? err.message : String(err);
		}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}

	const passed = Boolean(
		lastState &&
			lastState.appLoaded === true &&
			lastState.mxIsElectron === false &&
			lastState.hasOpenPicker === true &&
			lastState.hasSavePicker === true &&
			lastState.hasLaunchQueue === true
	);

	writeSmokeTestResult({
		passed,
		isPackaged: app.isPackaged,
		webappRoot,
		...(lastState || {}),
		...(lastError && !passed ? { error: lastError } : {})
	});

	app.exit(passed ? 0 : 1);
}

function createWindow(targetUrl) {
	const win = new BrowserWindow({
		width: 1400,
		height: 900,
		show: !isSmokeTest,
		autoHideMenuBar: true,
		icon: fs.existsSync(iconPath) ? iconPath : undefined,
		webPreferences: {
			preload: path.join(__dirname, 'preload.js'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true
		}
	});

	// Keep mxIsElectron false so draw.io runs in standard local web mode.
	const sanitizedUa = win.webContents
		.getUserAgent()
		.replace(/\sdraw\.io\/\S+/gi, '');
	win.webContents.setUserAgent(sanitizedUa);

	win.webContents.setWindowOpenHandler(({ url }) => {
		if (isInternalAppUrl(url)) {
			createWindow(url);
		} else {
			openExternalSafe(url);
		}
		return { action: 'deny' };
	});

	win.webContents.on('will-navigate', (event, url) => {
		if (!isInternalAppUrl(url)) {
			event.preventDefault();
			openExternalSafe(url);
		}
	});

	win.webContents.on('will-prevent-unload', (event) => {
		const choice = dialog.showMessageBoxSync(win, {
			type: 'question',
			buttons: ['Leave', 'Cancel'],
			defaultId: 1,
			cancelId: 1,
			title: 'Unsaved Changes',
			message: 'You may have unsaved changes. Are you sure you want to leave?'
		});
		if (choice === 0) {
			event.preventDefault();
		}
	});

	windows.add(win);
	win.on('closed', () => {
		windows.delete(win);
	});

	const loadUrl = targetUrl || getAppStartUrl();
	win.loadURL(loadUrl);

	if (isSmokeTest) {
		win.webContents.once('did-finish-load', () => {
			runSmokeTest(win);
		});
		win.webContents.once('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
			writeSmokeTestResult({
				passed: false,
				error: `did-fail-load (${errorCode}): ${errorDescription}`,
				validatedURL,
				webappRoot
			});
			app.exit(1);
		});
	}

	return win;
}

function enqueueLaunchFiles(filePaths) {
	if (!filePaths || filePaths.length === 0) {
		return;
	}
	const entries = filePaths.map((p) => registerHandle(p));
	const existing = Array.from(windows)[0];
	if (existing && !existing.isDestroyed()) {
		if (existing.isMinimized()) {
			existing.restore();
		}
		existing.focus();
		existing.webContents.send('desktop-fs:launch-files', entries);
	} else {
		pendingLaunchEntries.push(...entries);
	}
}

const initialFiles = isSmokeTest ? [] : extractFilePathsFromArgv(process.argv, process.cwd());
if (initialFiles.length > 0) {
	pendingLaunchEntries.push(...initialFiles.map((p) => registerHandle(p)));
}

let gotLock = true;
if (!isSmokeTest) {
	gotLock = app.requestSingleInstanceLock();
	if (!gotLock) {
		app.quit();
	} else {
		app.on('second-instance', (_event, commandLine, workingDirectory) => {
			const files = extractFilePathsFromArgv(commandLine, workingDirectory);
			if (files.length > 0) {
				enqueueLaunchFiles(files);
			} else {
				const existing = Array.from(windows)[0];
				if (existing && !existing.isDestroyed()) {
					if (existing.isMinimized()) {
						existing.restore();
					}
					existing.focus();
				} else {
					createWindow();
				}
			}
		});
	}
}

if (gotLock) {
	app.whenReady().then(() => {
		registerProtocolHandler();
		registerIpcHandlers();
		buildAppMenu();
		createWindow();

		app.on('activate', () => {
			if (BrowserWindow.getAllWindows().length === 0) {
				createWindow();
			}
		});
	});

	app.on('window-all-closed', () => {
		if (process.platform !== 'darwin') {
			app.quit();
		}
	});
}
