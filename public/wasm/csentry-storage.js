// Keeps the engine's files between visits.
//
// The engine's file system is in memory. What is under /csentry (the applications, their data, and what the
// engine remembers, such as settings and the state of synchronization) is copied in from the browser's
// storage for this site (the Origin Private File System, folder "csentry") when the page starts, and what
// has changed is copied back by save(). The page calls save() when data has been written: after a case is
// saved, after a synchronization, when an application ends, and when the page is hidden.
//
// Only one tab writes. Two tabs would each have their own copy in memory and the one that saved last would
// undo what the other saved, so a tab that finds the storage in use by another keeps its changes in memory
// only (exclusive is false) and the page says so.

export async function createCSEntryStorage(Module, { directory = '/csentry', folder = 'csentry' } = {}) {
    const { FS } = Module;

    // what the browser's storage holds, by path in the engine's file system: the size and time of the copy
    const kept = new Map();
    const signature = stat => `${stat.size}:${new Date(stat.mtime).getTime()}`;

    let root = null;
    try {
        root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    } catch (error) {
        console.warn('CSEntry: this browser keeps no files for the page; data lasts until the page is closed.', error);
    }

    // the lock is held for as long as the page lives
    const exclusive = root !== null && await new Promise(resolve => {
        if (!navigator.locks) return resolve(true);
        navigator.locks.request(`csentry-storage:${folder}`, { ifAvailable: true }, lock => {
            resolve(lock !== null);
            return lock ? new Promise(() => {}) : undefined;
        }).catch(() => resolve(true));
    });

    const relative = path => path.substring(directory.length).split('/').filter(Boolean);

    async function folderOf(names, create) {
        let handle = root;
        for (const name of names) handle = await handle.getDirectoryHandle(name, { create });
        return handle;
    }

    // ---- from the browser's storage into the engine

    async function restoreFolder(handle, path) {
        FS.mkdirTree(path);

        for await (const [name, entry] of handle.entries()) {
            const entryPath = `${path}/${name}`;

            if (entry.kind === 'directory') {
                await restoreFolder(entry, entryPath);
            } else {
                const file = await entry.getFile();
                FS.writeFile(entryPath, new Uint8Array(await file.arrayBuffer()));
                // the file keeps its date, which the engine shows and compares when it synchronizes
                FS.utime(entryPath, file.lastModified, file.lastModified);
                kept.set(entryPath, signature(FS.stat(entryPath)));
            }
        }
    }

    // Copies what the storage holds into the engine: all of it, or the folder at path (which the page
    // has written to the storage itself, an application that was added for example).
    async function restore(path = directory) {
        if (!root) return false;

        try {
            await restoreFolder(await folderOf(relative(path), false), path);
            return true;
        } catch (error) {
            if (error?.name !== 'NotFoundError') console.warn(`CSEntry: ${path} could not be read from the browser's storage.`, error);
            return false;
        }
    }

    // ---- from the engine into the browser's storage

    function changes() {
        const changed = [];
        const seen = new Set();

        const walk = path => {
            for (const name of FS.readdir(path)) {
                if (name === '.' || name === '..') continue;

                const entryPath = `${path}/${name}`;
                const stat = FS.lstat(entryPath);

                if (FS.isDir(stat.mode)) {
                    walk(entryPath);
                } else if (FS.isFile(stat.mode)) {
                    seen.add(entryPath);
                    if (kept.get(entryPath) !== signature(stat)) {
                        // the content is taken now, with the rest of the files as they are at this moment
                        changed.push({ path: entryPath, signature: signature(stat), time: new Date(stat.mtime).getTime(), bytes: FS.readFile(entryPath) });
                    }
                }
            }
        };

        if (FS.analyzePath(directory).exists) walk(directory);

        return { changed, removed: [...kept.keys()].filter(path => !seen.has(path)) };
    }

    async function write({ changed, removed }) {
        for (const file of changed) {
            const names = relative(file.path);
            const handle = await (await folderOf(names.slice(0, -1), true)).getFileHandle(names.at(-1), { create: true });
            const writable = await handle.createWritable();
            await writable.write(file.bytes);
            await writable.close();
            kept.set(file.path, file.signature);
        }

        for (const path of removed) {
            const names = relative(path);
            try {
                await (await folderOf(names.slice(0, -1), false)).removeEntry(names.at(-1));
            } catch (error) {
                // already gone
            }
            kept.delete(path);
        }

        return changed.length + removed.length;
    }

    let saving = Promise.resolve(0);

    // Copies what has changed since the last time. Resolves with the number of files written or removed.
    function save() {
        if (!root || !exclusive) return Promise.resolve(0);

        saving = saving.then(() => write(changes())).catch(error => {
            console.error('CSEntry: the data could not be saved in the browser\'s storage.', error);
            return 0;
        });

        return saving;
    }

    // Removes a folder of the engine's files, and with the next save its copy.
    function removeFolder(path) {
        const remove = entryPath => {
            const stat = FS.lstat(entryPath);
            if (FS.isDir(stat.mode)) {
                for (const name of FS.readdir(entryPath)) {
                    if (name !== '.' && name !== '..') remove(`${entryPath}/${name}`);
                }
                FS.rmdir(entryPath);
            } else {
                FS.unlink(entryPath);
            }
        };

        if (FS.analyzePath(path).exists) remove(path);
        return save().then(async () => {
            // the folders themselves, which hold no file any more
            try {
                const names = relative(path);
                await (await folderOf(names.slice(0, -1), false)).removeEntry(names.at(-1), { recursive: true });
            } catch (error) {
                // there was no such folder
            }
        });
    }

    const restored = await restore();

    return {
        directory,
        available: root !== null,
        exclusive,
        restored,
        restore,
        save,
        removeFolder,
        // asks the browser not to clear the files when it runs short of space
        persist: () => navigator.storage?.persist?.() ?? Promise.resolve(false),
    };
}
