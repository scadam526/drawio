(function () {
	'use strict';

	var bridge = window.__drawioDesktopBridge;
	if (!bridge) {
		return;
	}

	var MIME_BY_EXT = {
		'.png': 'image/png',
		'.svg': 'image/svg+xml',
		'.pdf': 'application/pdf',
		'.jpg': 'image/jpeg',
		'.jpeg': 'image/jpeg',
		'.webp': 'image/webp',
		'.drawio': 'text/xml',
		'.xml': 'text/xml',
		'.json': 'application/json',
		'.html': 'text/html'
	};

	function inferMimeType(name) {
		if (typeof name !== 'string') {
			return 'application/octet-stream';
		}
		var dot = name.lastIndexOf('.');
		if (dot < 0) {
			return 'application/octet-stream';
		}
		var ext = name.slice(dot).toLowerCase();
		return MIME_BY_EXT[ext] || 'application/octet-stream';
	}

	function toUint8Array(data) {
		if (data == null) {
			return Promise.resolve(new Uint8Array(0));
		}
		if (typeof data === 'string') {
			return Promise.resolve(new TextEncoder().encode(data));
		}
		if (data instanceof Blob) {
			return data.arrayBuffer().then(function (buf) {
				return new Uint8Array(buf);
			});
		}
		if (data instanceof ArrayBuffer) {
			return Promise.resolve(new Uint8Array(data.slice(0)));
		}
		if (ArrayBuffer.isView(data)) {
			return Promise.resolve(
				new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
			);
		}
		if (typeof data === 'object' && data.type === 'write' && 'data' in data) {
			return toUint8Array(data.data);
		}
		return Promise.resolve(new Uint8Array(0));
	}

	function concatChunks(chunks) {
		var total = 0;
		for (var i = 0; i < chunks.length; i++) {
			total += chunks[i].byteLength;
		}
		var out = new Uint8Array(total);
		var offset = 0;
		for (var j = 0; j < chunks.length; j++) {
			out.set(chunks[j], offset);
			offset += chunks[j].byteLength;
		}
		return out;
	}

	function createAbortError() {
		return new DOMException('The user aborted a request.', 'AbortError');
	}

	function createFileHandle(entry) {
		var id = entry.id;
		var name = entry.name;

		return {
			kind: 'file',
			name: name,
			getFile: function () {
				return bridge.readFile(id).then(function (res) {
					var bytes = res && res.data ? new Uint8Array(res.data) : new Uint8Array(0);
					var lastModified = res && typeof res.lastModified === 'number'
						? res.lastModified
						: 0;
					return new File([bytes], name, {
						type: inferMimeType(name),
						lastModified: lastModified
					});
				});
			},
			// Do not touch the file on disk here; LocalFile.saveFile calls
			// createWritable() before getFile() and compares lastModified.
			createWritable: function () {
				var chunks = [];
				var closed = false;

				return Promise.resolve({
					write: function (chunk) {
						if (closed) {
							return Promise.reject(new Error('Writable stream is closed.'));
						}
						return toUint8Array(chunk).then(function (arr) {
							chunks.push(arr);
						});
					},
					close: function () {
						if (closed) {
							return Promise.resolve();
						}
						closed = true;
						var combined = concatChunks(chunks);
						chunks = [];
						return bridge.writeFile(id, combined).then(function () {
							return undefined;
						});
					},
					abort: function () {
						closed = true;
						chunks = [];
						return Promise.resolve();
					}
				});
			},
			queryPermission: function (descriptor) {
				var mode = descriptor && descriptor.mode ? descriptor.mode : 'read';
				return bridge.statFile(id).then(function (stat) {
					if (mode === 'read') {
						return 'granted';
					}
					return stat && stat.writable ? 'granted' : 'denied';
				});
			},
			requestPermission: function (descriptor) {
				return this.queryPermission(descriptor);
			}
		};
	}

	Object.defineProperty(window, 'showOpenFilePicker', {
		configurable: true,
		writable: true,
		value: function (opts) {
			return bridge.openDialog(opts).then(function (res) {
				if (!res || res.canceled || !Array.isArray(res.entries) || res.entries.length === 0) {
					throw createAbortError();
				}
				return res.entries.map(createFileHandle);
			});
		}
	});

	Object.defineProperty(window, 'showSaveFilePicker', {
		configurable: true,
		writable: true,
		value: function (opts) {
			return bridge.saveDialog(opts).then(function (res) {
				if (!res || res.canceled || !res.entry) {
					throw createAbortError();
				}
				return createFileHandle(res.entry);
			});
		}
	});

	var consumer = null;
	var queuedBatches = [];

	function deliverEntries(entries) {
		if (!Array.isArray(entries) || entries.length === 0) {
			return;
		}
		var files = entries.map(createFileHandle);
		if (consumer) {
			consumer({ files: files });
		} else {
			queuedBatches.push({ files: files });
		}
	}

	bridge.onLaunchFiles(deliverEntries);

	Object.defineProperty(window, 'launchQueue', {
		configurable: true,
		writable: true,
		value: {
			setConsumer: function (fn) {
				if (typeof fn !== 'function') {
					return;
				}
				consumer = fn;

				while (queuedBatches.length > 0) {
					consumer(queuedBatches.shift());
				}

				bridge.consumeLaunchFiles().then(function (entries) {
					deliverEntries(entries);
				});
			}
		}
	});
})();
