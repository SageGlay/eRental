const DATABASE = 'erental-owner-draft-photos'
const STORE = 'photos'
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MAX_BYTES = 5 * 1024 * 1024

function openDatabase() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Local photo storage is unavailable.'))
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' })
        store.createIndex('ownerDraft', ['ownerId', 'draftId'], { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open local photo storage.'))
    request.onblocked = () => reject(new Error('Local photo storage is busy in another tab.'))
  })
}

function transact(mode, operation) {
  return openDatabase().then(db => new Promise((resolve, reject) => {
    let result
    let failed = false
    const tx = db.transaction(STORE, mode)
    const store = tx.objectStore(STORE)
    const fail = error => {
      if (failed) return
      failed = true
      try { tx.abort() } catch {}
      db.close()
      reject(error || new Error('Local photo storage failed.'))
    }
    try {
      operation(store, value => { result = value }, fail)
    } catch (error) { fail(error) }
    tx.oncomplete = () => { db.close(); if (!failed) resolve(result) }
    tx.onerror = () => fail(tx.error)
    tx.onabort = () => fail(tx.error)
  }))
}

function validIdentity(ownerId, draftId, taskId) {
  return UUID.test(ownerId) && UUID.test(draftId) && UUID.test(taskId)
}

export function saveOwnerDraftPhoto(ownerId, draftId, task) {
  const file = task?.file
  const extension = TYPES[file?.type]
  if (!validIdentity(ownerId, draftId, task?.id) || !extension ||
      !Number.isSafeInteger(file?.size) || file.size < 1 || file.size > MAX_BYTES ||
      task.storage_path !== ownerId + '/' + draftId + '/' + task.id + '.' + extension ||
      !Number.isInteger(task.sort_order) || task.sort_order < 0) {
    return Promise.reject(new Error('The selected photo cannot be saved for this draft.'))
  }
  const record = {
    key: ownerId + ':' + draftId + ':' + task.id,
    ownerId,
    draftId,
    id: task.id,
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
    blob: file.slice(0, file.size, file.type),
    sort_order: task.sort_order,
    storage_path: task.storage_path,
    rowDeleted: task.rowDeleted === true,
    uploaded: task.uploaded === true,
    rowAttempted: task.rowAttempted === true,
    attempted: task.attempted === true,
    removed: task.removed === true,
    done: task.done === true,
  }
  return transact('readwrite', store => store.put(record))
}

export function deleteOwnerDraftPhoto(ownerId, draftId, photoId) {
  if (!validIdentity(ownerId, draftId, photoId)) return Promise.reject(new Error('Invalid draft photo reference.'))
  return transact('readwrite', store => store.delete(ownerId + ':' + draftId + ':' + photoId))
}

export function clearOwnerDraftPhotos(ownerId, draftId) {
  if (!UUID.test(ownerId) || !UUID.test(draftId)) return Promise.reject(new Error('Invalid draft reference.'))
  return transact('readwrite', (store, setResult, fail) => {
    const request = store.index('ownerDraft').getAll([ownerId, draftId])
    request.onsuccess = () => {
      for (const record of request.result) store.delete(record.key)
      setResult(request.result.length)
    }
    request.onerror = () => fail(request.error)
  })
}

export function loadOwnerDraftPhotos(ownerId, draftId) {
  if (!UUID.test(ownerId) || !UUID.test(draftId)) return Promise.reject(new Error('Invalid draft reference.'))
  return transact('readwrite', (store, setResult, fail) => {
    const request = store.index('ownerDraft').getAll([ownerId, draftId])
    request.onsuccess = () => {
      try {
        const tasks = []
        for (const record of request.result) {
          if (record.done || !record.blob || record.blob.size !== record.size ||
              !TYPES[record.type] || record.size < 1 || record.size > MAX_BYTES ||
              record.storage_path !== ownerId + '/' + draftId + '/' + record.id + '.' + TYPES[record.type] ||
              !UUID.test(record.id) || !Number.isSafeInteger(record.sort_order) || record.sort_order < 0) {
            store.delete(record.key)
            continue
          }
          tasks.push({
            id: record.id,
            file: new File([record.blob], record.name, { type: record.type, lastModified: record.lastModified }),
            sort_order: record.sort_order,
            storage_path: record.storage_path,
            rowDeleted: record.rowDeleted === true,
            uploaded: record.uploaded,
            rowAttempted: record.rowAttempted,
            attempted: record.attempted,
            removed: record.removed,
            error: '',
          })
        }
        setResult(tasks.sort((a, b) => a.sort_order - b.sort_order))
      } catch (error) { fail(error) }
    }
    request.onerror = () => fail(request.error)
  })
}
