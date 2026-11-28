const DB_NAME = 'boxplayer-mineradio'
const DB_VERSION = 1
const STORE = 'kv'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => {
      const db=req.result
      db.onversionchange=()=>{db.close();dbPromise=null}
      resolve(db)
    }
    req.onerror = () => {dbPromise=null;reject(req.error)}
  })
  return dbPromise
}

export async function getMineradioValue<T>(key: string): Promise<T | null> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(key)
    tx.onabort=()=>reject(tx.error||new DOMException('Music storage read aborted','AbortError'))
    req.onsuccess = () => resolve((req.result ?? null) as T | null)
    req.onerror = () => reject(req.error)
  })
}

export async function setMineradioValue<T>(key: string, value: T): Promise<void> {
  return setMineradioValues([[key,value]])
}

export async function setMineradioValues(entries:ReadonlyArray<readonly [string,unknown]>):Promise<void>{
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error||new DOMException('Music storage write failed','UnknownError'))
    tx.onabort = () => reject(tx.error||new DOMException('Music storage write aborted','AbortError'))
    try {for(const[key,value]of entries)tx.objectStore(STORE).put(value,key)}
    catch(error){tx.abort();reject(error)}
  })
}

export async function deleteMineradioValue(key: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error||new DOMException('Music storage deletion failed','UnknownError'))
    tx.onabort = () => reject(tx.error||new DOMException('Music storage deletion aborted','AbortError'))
  })
}

/** Read and write in one transaction so independent music windows cannot lose updates. */
export async function updateMineradioValue<T>(key:string,update:(value:unknown)=>T):Promise<T>{
  const db=await openDb()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE)
    let result:T
    tx.oncomplete=()=>resolve(result)
    tx.onerror=()=>reject(tx.error||new Error('Music storage update failed'))
    tx.onabort=()=>reject(tx.error||new Error('Music storage update aborted'))
    const request=store.get(key)
    request.onsuccess=()=>{try{result=update(request.result);store.put(result,key)}catch(error){tx.abort();reject(error)}}
  })
}
