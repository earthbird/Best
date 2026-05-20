(function () {
  const DB_NAME = "the-best-image-studio";
  const STORE_NAME = "my-images";
  const DRAG_TYPE = "application/x-the-best-my-image";
  const FALLBACK_STORAGE_KEY = "the-best-image-editor-my-images-fallback";
  const FALLBACK_MAX_RECORDS = 6;

  let dbPromise = null;
  let dragRecordId = "";
  let memoryRecords = [];
  let useMemoryStorage = false;
  let memoryLoaded = false;

  function notifyImagesChanged() {
    window.dispatchEvent(new CustomEvent("myimages:changed"));
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("myimages:changed"));
    }, 120);
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("myimages:changed"));
    }, 500);
  }

  function openDb() {
    if (!window.indexedDB) {
      useMemoryStorage = true;
      return Promise.reject(new Error("IndexedDB is not available in this browser."));
    }

    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DB_NAME, 1);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
          store.createIndex("createdAt", "createdAt");
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error("Could not open My Images storage."));
      };
    });

    return dbPromise;
  }

  async function withStore(mode, callback) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const store = transaction.objectStore(STORE_NAME);
      const result = callback(store, transaction);

      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("My Images storage request failed."));
      transaction.onabort = () => reject(transaction.error || new Error("My Images storage request was aborted."));
    });
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function truncateName(name, maxLength) {
    if (!name || name.length <= maxLength) return name;
    return name.slice(0, maxLength - 1) + "…";
  }

  function createId() {
    return "img-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function objectUrlFor(blob, cache) {
    if (!cache.has(blob)) {
      cache.set(blob, URL.createObjectURL(blob));
    }
    return cache.get(blob);
  }

  async function getRecordFromDb(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Could not verify that saved image."));
    });
  }

  function isMobileLikeBrowser() {
    return (
      window.matchMedia && window.matchMedia("(pointer: coarse)").matches
    ) || /Android|iPhone|iPad|iPod/i.test(window.navigator.userAgent || "");
  }

  function sortRecords(records) {
    return records.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function mergeRecords(primaryRecords, fallbackRecords) {
    const seen = new Set();
    const merged = [];

    sortRecords(primaryRecords.concat(fallbackRecords)).forEach((record) => {
      if (!record || seen.has(record.id)) return;
      seen.add(record.id);
      merged.push(record);
    });

    return merged;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("Could not save that image for mobile reuse."));
      reader.readAsDataURL(blob);
    });
  }

  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl || "").split(",");
    if (parts.length < 2) return null;

    const mimeMatch = /^data:([^;]+);base64$/.exec(parts[0]);
    const mimeType = mimeMatch ? mimeMatch[1] : "image/png";
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);

    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }

    return new Blob([bytes], { type: mimeType });
  }

  async function loadFallbackRecords() {
    if (memoryLoaded) return memoryRecords;
    memoryLoaded = true;

    try {
      const raw = window.localStorage ? window.localStorage.getItem(FALLBACK_STORAGE_KEY) : "";
      const savedRecords = raw ? JSON.parse(raw) : [];
      memoryRecords = savedRecords.map((record) => {
        const blob = dataUrlToBlob(record.dataUrl);
        if (!blob) return null;

        return {
          id: record.id,
          name: record.name,
          type: record.type || blob.type || "image/png",
          size: record.size || blob.size || 0,
          createdAt: record.createdAt || Date.now(),
          blob
        };
      }).filter(Boolean);
    } catch (error) {
      console.warn("Could not load the mobile My Images fallback.", error);
      memoryRecords = [];
    }

    return memoryRecords;
  }

  async function saveFallbackRecords() {
    memoryLoaded = true;

    try {
      if (!window.localStorage) return;

      const recordsToSave = memoryRecords
        .slice()
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, FALLBACK_MAX_RECORDS);

      const serializableRecords = [];
      for (const record of recordsToSave) {
        serializableRecords.push({
          id: record.id,
          name: record.name,
          type: record.type || record.blob.type || "image/png",
          size: record.size || record.blob.size || 0,
          createdAt: record.createdAt || Date.now(),
          dataUrl: await blobToDataUrl(record.blob)
        });
      }

      window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(serializableRecords));
      memoryRecords = recordsToSave;
    } catch (error) {
      console.warn("Could not persist My Images fallback storage on this browser.", error);
    }
  }

  async function listRecords() {
    if (useMemoryStorage) {
      await loadFallbackRecords();
      return sortRecords(memoryRecords);
    }

    let db;
    try {
      db = await openDb();
    } catch (error) {
      console.warn("My Images storage fell back to mobile persistence.", error);
      useMemoryStorage = true;
      await loadFallbackRecords();
      return sortRecords(memoryRecords);
    }

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const records = request.result || [];
        loadFallbackRecords()
          .then((fallbackRecords) => resolve(mergeRecords(records, fallbackRecords)))
          .catch(() => resolve(sortRecords(records)));
      };
      request.onerror = () => reject(request.error || new Error("Could not load My Images."));
    });
  }

  async function getRecord(id) {
    if (useMemoryStorage) {
      await loadFallbackRecords();
      return memoryRecords.find((record) => record.id === id) || null;
    }

    let db;
    try {
      db = await openDb();
    } catch (error) {
      console.warn("My Images storage fell back to mobile persistence.", error);
      useMemoryStorage = true;
      await loadFallbackRecords();
      return memoryRecords.find((record) => record.id === id) || null;
    }

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readonly");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result) {
          resolve(request.result || null);
          return;
        }

        loadFallbackRecords()
          .then((fallbackRecords) => resolve(fallbackRecords.find((record) => record.id === id) || null))
          .catch(() => resolve(null));
      };
      request.onerror = () => reject(request.error || new Error("Could not load that image."));
    });
  }

  async function addImage(entry) {
    if (!entry || !entry.blob) {
      throw new Error("A blob is required to add an image.");
    }

    const record = {
      id: createId(),
      name: entry.name || "saved-image.png",
      type: entry.type || entry.blob.type || "image/png",
      size: entry.blob.size || 0,
      createdAt: Date.now(),
      blob: entry.blob
    };

    try {
      if (useMemoryStorage) throw new Error("Using memory storage.");
      await withStore("readwrite", (store) => {
        store.put(record);
      });
      const verifiedRecord = await getRecordFromDb(record.id);
      if (!verifiedRecord) {
        throw new Error("Saved image could not be verified in My Images storage.");
      }
      if (isMobileLikeBrowser()) {
        await loadFallbackRecords();
        memoryRecords = memoryRecords.filter((savedRecord) => savedRecord.id !== record.id);
        memoryRecords.unshift(record);
        await saveFallbackRecords();
      }
    } catch (error) {
      console.warn("My Images storage fell back to mobile persistence.", error);
      useMemoryStorage = true;
      await loadFallbackRecords();
      memoryRecords.unshift(record);
      await saveFallbackRecords();
    }

    notifyImagesChanged();
    return record;
  }

  async function removeImage(id) {
    if (useMemoryStorage) {
      await loadFallbackRecords();
      memoryRecords = memoryRecords.filter((record) => record.id !== id);
      await saveFallbackRecords();
      notifyImagesChanged();
      return;
    }

    await withStore("readwrite", (store) => {
      store.delete(id);
    });

    if (isMobileLikeBrowser()) {
      await loadFallbackRecords();
      memoryRecords = memoryRecords.filter((record) => record.id !== id);
      await saveFallbackRecords();
    }

    notifyImagesChanged();
  }

  async function clearImages() {
    if (useMemoryStorage) {
      memoryRecords = [];
      memoryLoaded = true;
      if (window.localStorage) window.localStorage.removeItem(FALLBACK_STORAGE_KEY);
      notifyImagesChanged();
      return;
    }

    await withStore("readwrite", (store) => {
      store.clear();
    });

    if (isMobileLikeBrowser() && window.localStorage) {
      memoryRecords = [];
      memoryLoaded = true;
      window.localStorage.removeItem(FALLBACK_STORAGE_KEY);
    }

    notifyImagesChanged();
  }

  function filesFromInput(input) {
    return Array.from(input.files || []);
  }

  function assignFilesToInput(input, nextFiles) {
    try {
      const dataTransfer = new DataTransfer();
      nextFiles.forEach((file) => dataTransfer.items.add(file));
      input.files = dataTransfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    } catch (error) {
      console.warn("This browser blocked direct file assignment. Using My Images mobile fallback.", error);
      return false;
    }
  }

  function buildFileFromRecord(record) {
    return new File([record.blob], record.name, {
      type: record.type || record.blob.type || "image/png",
      lastModified: record.createdAt || Date.now()
    });
  }

  async function sendRecordToTool(recordId, input) {
    const record = await getRecord(recordId);
    if (!record || !input) return false;

    const newFile = buildFileFromRecord(record);
    const nextFiles = input.multiple
      ? filesFromInput(input).concat(newFile)
      : [newFile];
    const handoffDataUrl = await blobToDataUrl(record.blob).catch(() => "");

    const assigned = assignFilesToInput(input, nextFiles);
    input.dispatchEvent(new CustomEvent("myimages:files", {
      bubbles: true,
      detail: {
        file: newFile,
        files: nextFiles,
        dataUrl: handoffDataUrl,
        assigned
      }
    }));
    return true;
  }

  function renderPanel(mount) {
    const uploadInputSelector = mount.dataset.uploadInput ? "#" + mount.dataset.uploadInput : "";
    const uploadTriggerSelector = mount.dataset.uploadTrigger || "";
    const uploadInput = uploadInputSelector ? document.querySelector(uploadInputSelector) : null;
    const dropTarget = uploadTriggerSelector ? document.querySelector(uploadTriggerSelector) : uploadInput;
    const urlCache = new WeakMap();

    mount.innerHTML = [
      '<aside class="myImagesPanel">',
      '  <div class="myImagesPanel__head">',
      '    <h3 class="myImagesPanel__title">My Images</h3>',
      '    <div class="myImagesPanel__controls">',
      '      <button class="myImagesPanel__scroll" type="button" data-scroll="left" aria-label="Scroll My Images left">‹</button>',
      '      <button class="myImagesPanel__scroll" type="button" data-scroll="right" aria-label="Scroll My Images right">›</button>',
      '      <button class="myImagesPanel__clear" type="button">Clear</button>',
      '    </div>',
      '  </div>',
      '  <div class="myImagesPanel__list"></div>',
      '</aside>'
    ].join("");

    const clearBtn = mount.querySelector(".myImagesPanel__clear");
    const scrollBtns = Array.from(mount.querySelectorAll(".myImagesPanel__scroll"));
    const listEl = mount.querySelector(".myImagesPanel__list");

    async function refresh() {
      try {
        const records = await listRecords();
        listEl.innerHTML = "";

        if (!records.length) {
          listEl.className = "myImagesPanel__list";
          listEl.innerHTML = '<div class="myImagesEmpty">No saved images yet.</div>';
          clearBtn.hidden = true;
          scrollBtns.forEach((button) => { button.disabled = true; });
          return;
        }

        clearBtn.hidden = false;
        scrollBtns.forEach((button) => { button.disabled = false; });
        listEl.className = "myImagesPanel__list myImagesTray";

        records.forEach((record) => {
          const card = document.createElement("article");
          card.className = "myImagesCard";
          card.draggable = true;
          card.dataset.recordId = record.id;

          const previewUrl = objectUrlFor(record.blob, urlCache);
          card.innerHTML = [
            '<div class="myImagesCard__thumb">',
            '  <img alt="' + truncateName(record.name, 50) + '" src="' + previewUrl + '" width="64" height="64" loading="eager" decoding="async" draggable="false">',
            '</div>',
            '<div class="myImagesCard__body">',
            '  <h4 class="myImagesCard__name">' + truncateName(record.name, 52) + '</h4>',
            '  <p class="myImagesCard__meta">' + formatBytes(record.size) + '</p>',
            '  <div class="myImagesCard__actions">',
            '    <button class="myImagesCard__btn" type="button" data-action="use">Use Here</button>',
            '    <button class="myImagesCard__btn myImagesCard__btn--danger" type="button" data-action="remove">Remove</button>',
            '  </div>',
            '</div>'
          ].join("");

          card.addEventListener("dragstart", (event) => {
            dragRecordId = record.id;
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = "copy";
              event.dataTransfer.setData(DRAG_TYPE, record.id);
              event.dataTransfer.setData("text/plain", record.name);
            }
          });

          card.addEventListener("dragend", () => {
            dragRecordId = "";
          });

          card.addEventListener("click", async (event) => {
            const button = event.target.closest("button[data-action]");
            if (!button) return;
            const action = button.dataset.action;

            if (action === "remove") {
              await removeImage(record.id);
              return;
            }

            if (action === "use" && uploadInput) {
              await sendRecordToTool(record.id, uploadInput);
            }
          });

          listEl.appendChild(card);
        });
      } catch (error) {
        console.error(error);
        listEl.innerHTML = '<div class="myImagesEmpty">Try refreshing the page and testing again.</div>';
        listEl.className = "myImagesPanel__list";
        clearBtn.hidden = true;
      }
    }

    clearBtn.addEventListener("click", async () => {
      await clearImages();
    });

    scrollBtns.forEach((button) => {
      button.disabled = true;
      button.addEventListener("click", () => {
        if (button.disabled) return;
        const direction = button.dataset.scroll === "left" ? -1 : 1;
        const amount = Math.max(180, Math.round(listEl.clientWidth * 0.82));
        listEl.scrollBy({ left: direction * amount, behavior: "smooth" });
      });
    });

    if (dropTarget && uploadInput) {
      dropTarget.classList.add("myImagesDropTarget");

      dropTarget.addEventListener("dragover", (event) => {
        const hasBucketData = event.dataTransfer && (
          Array.from(event.dataTransfer.types || []).includes(DRAG_TYPE) ||
          !!dragRecordId
        );
        if (!hasBucketData) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        dropTarget.classList.add("is-drop-ready");
      });

      dropTarget.addEventListener("dragleave", (event) => {
        if (event.target === dropTarget) {
          dropTarget.classList.remove("is-drop-ready");
        }
      });

      dropTarget.addEventListener("drop", async (event) => {
        const recordId = event.dataTransfer
          ? event.dataTransfer.getData(DRAG_TYPE) || dragRecordId
          : dragRecordId;
        if (!recordId) return;
        event.preventDefault();
        dropTarget.classList.remove("is-drop-ready");
        await sendRecordToTool(recordId, uploadInput);
      });
    }

    window.addEventListener("myimages:changed", refresh);
    window.addEventListener("pageshow", refresh);
    refresh();
    window.setTimeout(refresh, 150);
    window.setTimeout(refresh, 650);
  }

  function initPanels() {
    document.querySelectorAll(".toolBucketMount").forEach(renderPanel);
  }

  function init() {
    initPanels();
  }

  window.myImagesBucket = {
    addImage,
    removeImage,
    clearImages,
    refresh() {
      window.dispatchEvent(new CustomEvent("myimages:changed"));
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
