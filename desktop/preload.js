'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__drawioDesktopBridge', {
	openDialog: (opts) => ipcRenderer.invoke('desktop-fs:open-dialog', opts),
	saveDialog: (opts) => ipcRenderer.invoke('desktop-fs:save-dialog', opts),
	readFile: (id) => ipcRenderer.invoke('desktop-fs:read-file', id),
	writeFile: (id, bytes) => ipcRenderer.invoke('desktop-fs:write-file', id, bytes),
	statFile: (id) => ipcRenderer.invoke('desktop-fs:stat-file', id),
	consumeLaunchFiles: () => ipcRenderer.invoke('desktop-fs:consume-launch-files'),
	onLaunchFiles: (callback) => {
		if (typeof callback !== 'function') {
			return () => {};
		}
		const listener = (_event, entries) => {
			callback(entries);
		};
		ipcRenderer.on('desktop-fs:launch-files', listener);
		return () => {
			ipcRenderer.removeListener('desktop-fs:launch-files', listener);
		};
	}
});
