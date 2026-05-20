(function () {
  const DB_NAME = "the-best-image-editor-tool-session";
  const STORE_NAME = "current-tool-images";

  function makeKey(toolId, slot) {
    if (!slot) return toolId;
    return `${toolId}::${slot}`;
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DB_NAME, 1);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "toolId" });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open tool session storage."));
    });
  }

  async function withStore(mode, callback) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const store = transaction.objectStore(STORE_NAME);
      const result = callback(store);

      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("Tool session storage request failed."));
      transaction.onabort = () => reject(transaction.error || new Error("Tool session storage request was aborted."));
    });
  }

  async function saveImage(toolId, file, slot = "") {
    if (!toolId || !file || !file.type || !file.type.startsWith("image/")) return null;
    const key = makeKey(toolId, slot);

    const record = {
      toolId: key,
      name: file.name || "current-image.png",
      type: file.type || "image/png",
      size: file.size || 0,
      lastModified: file.lastModified || Date.now(),
      updatedAt: Date.now(),
      blob: file
    };

    await withStore("readwrite", (store) => {
      store.put(record);
    });

    return record;
  }

  async function getImage(toolId, slot = "") {
    if (!toolId) return null;
    const key = makeKey(toolId, slot);

    const db = await openDb();
    const record = await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(key);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Could not load the saved tool image."));
    });

    if (!record || !record.blob) return null;

    return new File([record.blob], record.name || "current-image.png", {
      type: record.type || record.blob.type || "image/png",
      lastModified: record.lastModified || record.updatedAt || Date.now()
    });
  }

  async function clearImage(toolId, slot = "") {
    if (!toolId) return;
    const key = makeKey(toolId, slot);

    await withStore("readwrite", (store) => {
      store.delete(key);
    });
  }

  window.toolSession = {
    saveImage,
    getImage,
    clearImage
  };
})();
