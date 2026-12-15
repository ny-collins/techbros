const DB_NAME = 'techbros-transfer-db';
const DB_VERSION = 1;
const STORE_NAME = 'file-chunks';

export const db = {
    _connection: null,

    async open() {
        if (this._connection) return this._connection;

        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = (event) => reject('DB Error: ' + event.target.error);

            request.onupgradeneeded = (event) => {
                const database = event.target.result;
                if (!database.objectStoreNames.contains(STORE_NAME)) {
                    const store = database.createObjectStore(STORE_NAME, { keyPath: ['file', 'index'] });
                    store.createIndex('file', 'file', { unique: false });
                }
            };

            request.onblocked = () => {
                console.error('[DB] Upgrade blocked. Please close other tabs of this app.');
                reject('DB Upgrade blocked');
            };

            request.onsuccess = (event) => {
                this._connection = event.target.result;
                this._connection.onclose = () => { this._connection = null; };
                this._connection.onversionchange = () => {
                    this._connection.close();
                    this._connection = null;
                };
                resolve(this._connection);
            };
        });
    },

    close() {
        if (this._connection) {
            this._connection.close();
            this._connection = null;
        }
    },

    async countChunks(fileName) {
        const database = await this.open();
        return new Promise((resolve, reject) => {
            const tx = database.transaction([STORE_NAME], 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const index = store.index('file');
            const request = index.count(IDBKeyRange.only(fileName));
            request.onsuccess = () => resolve(request.result);
            request.onerror = (e) => reject(e.target.error);
        });
    },

    async getChunkIndices(fileName) {
        const database = await this.open();
        return new Promise((resolve, reject) => {
            const tx = database.transaction([STORE_NAME], 'readonly');
            const request = tx.objectStore(STORE_NAME).index('file').getAll(IDBKeyRange.only(fileName));
            request.onsuccess = () => resolve(request.result.map(row => row.index).sort((a, b) => a - b));
            request.onerror = (e) => reject(e.target.error);
        });
    },

    async addChunk(fileName, index, data) {
        const database = await this.open();
        return new Promise((resolve, reject) => {
            const tx = database.transaction([STORE_NAME], 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const request = store.put({ file: fileName, index, data });
            request.onsuccess = () => resolve();
            request.onerror = (e) => reject(e.target.error);
        });
    },

    async getFileChunks(fileName) {
        const database = await this.open();
        return new Promise((resolve, reject) => {
            const tx = database.transaction([STORE_NAME], 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const index = store.index('file');
            const request = index.getAll(IDBKeyRange.only(fileName));

            request.onsuccess = () => {
                const sorted = request.result.sort((a, b) => a.index - b.index);
                resolve(sorted.map(item => item.data));
            };
            request.onerror = (e) => reject(e.target.error);
        });
    },

    async *getFileChunkStream(fileName, batchSize = 10, expectedChunks = null) {
        const database = await this.open();
        let next = 0;

        while (expectedChunks === null || next < expectedChunks) {
            const wanted = expectedChunks === null
                ? batchSize
                : Math.min(batchSize, expectedChunks - next);
            const range = IDBKeyRange.bound([fileName, next], [fileName, next + wanted - 1]);

            const rows = await new Promise((resolve, reject) => {
                const tx = database.transaction([STORE_NAME], 'readonly');
                const request = tx.objectStore(STORE_NAME).getAll(range);
                request.onsuccess = () => resolve(request.result);
                request.onerror = (e) => reject(e.target.error);
            });

            for (let i = 0; i < rows.length; i++) {
                if (rows[i].index !== next + i) {
                    throw new Error(`Missing chunk ${next + i} for ${fileName}`);
                }
            }

            if (expectedChunks !== null && rows.length !== wanted) {
                throw new Error(`Missing chunk ${next + rows.length} for ${fileName}`);
            }
            if (rows.length === 0) return;

            yield rows.map(row => row.data);

            if (expectedChunks === null && rows.length < wanted) return;
            next += rows.length;
        }
    },

    async deleteFileChunks(fileName) {
        const database = await this.open();
        return new Promise((resolve, reject) => {
             const tx = database.transaction([STORE_NAME], 'readwrite');
             const store = tx.objectStore(STORE_NAME);
             const index = store.index('file');
             const keyRange = IDBKeyRange.only(fileName);

             const request = index.openKeyCursor(keyRange);
             request.onsuccess = (e) => {
                 const cursor = e.target.result;
                 if(cursor) {
                     store.delete(cursor.primaryKey);
                     cursor.continue();
                 } else {
                     resolve();
                 }
             };
             request.onerror = (e) => reject(e.target.error);
        });
    }
};
