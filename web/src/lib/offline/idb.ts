/**
 * Minimal IndexedDB helpers shared by the page and the service worker, so
 * this file must not touch window or document.
 *
 * One database per origin, three stores:
 *  - `queue`   offline write queue (keyPath `seq`, auto-increment = replay order)
 *  - `kv`      small values (persisted query cache, push device id and label)
 *  - `notices` messages for the user about queued writes that were dropped
 *              (written by whichever context replayed them, shown by the page)
 */

export const DB_NAME = 'orbit-offline'
const VERSION = 1

export type StoreName = 'queue' | 'kv' | 'notices'

const open = new Map<string, Promise<IDBDatabase>>()

export function openDB(name: string = DB_NAME): Promise<IDBDatabase> {
  let p = open.get(name)
  if (p) return p
  p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true })
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
      if (!db.objectStoreNames.contains('notices')) db.createObjectStore('notices', { keyPath: 'id', autoIncrement: true })
    }
    req.onsuccess = () => {
      const db = req.result
      // Another context upgrading or deleting the database: let it, reopen next time.
      db.onversionchange = () => {
        db.close()
        open.delete(name)
      }
      db.onclose = () => open.delete(name)
      resolve(db)
    }
    req.onerror = () => {
      open.delete(name)
      reject(req.error ?? new Error('IndexedDB is unavailable'))
    }
    req.onblocked = () => {
      open.delete(name)
      reject(new Error('IndexedDB upgrade is blocked by another tab'))
    }
  })
  open.set(name, p)
  return p
}

/** closeDB closes and forgets a database connection (tests, deleting the database). */
export async function closeDB(name: string = DB_NAME): Promise<void> {
  const p = open.get(name)
  open.delete(name)
  if (p) (await p.catch(() => undefined))?.close()
}

/**
 * tx runs `fn` in one transaction and resolves with its result once the
 * transaction has committed (so a resolved write is durable).
 */
export async function tx<T>(name: string, stores: StoreName | StoreName[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => T | Promise<T>): Promise<T> {
  const db = await openDB(name)
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(stores, mode)
    let result: T
    t.oncomplete = () => resolve(result)
    t.onerror = () => reject(t.error ?? new Error('IndexedDB transaction failed'))
    t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'))
    Promise.resolve(fn(t)).then(
      (r) => {
        result = r
      },
      (e: unknown) => {
        try {
          t.abort()
        } catch {
          // already finished
        }
        reject(e)
      },
    )
  })
}

/** req wraps one IDBRequest in a promise. */
export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  })
}

export function kvGet<T>(key: string, name: string = DB_NAME): Promise<T | undefined> {
  return tx(name, 'kv', 'readonly', (t) => req(t.objectStore('kv').get(key) as IDBRequest<T | undefined>))
}

export function kvSet(key: string, value: unknown, name: string = DB_NAME): Promise<void> {
  return tx(name, 'kv', 'readwrite', (t) => {
    t.objectStore('kv').put(value, key)
  })
}

export function kvDelete(key: string, name: string = DB_NAME): Promise<void> {
  return tx(name, 'kv', 'readwrite', (t) => {
    t.objectStore('kv').delete(key)
  })
}
