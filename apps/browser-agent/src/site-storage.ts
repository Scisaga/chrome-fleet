import type { z } from 'zod';
import type { IndexedDbSchema } from './model.js';

type Database = z.infer<typeof IndexedDbSchema>;
export interface OriginState {
  origin: string;
  localStorage: { name: string; value: string }[];
  indexedDB?: Database[];
  opfs?: boolean[];
}

// Runs in an isolated world on an intercepted blank document at the given
// origin. No network requests or site scripts are needed to restore a state.
export async function siteStorage(input: {
  origin: string;
  restore?: OriginState;
  checkFiles?: boolean;
}): Promise<OriginState> {
  if (location.origin !== input.origin) throw Error();
  const bytes: Record<string, any> = {
    i8: Int8Array,
    ui8: Uint8Array,
    ui8c: Uint8ClampedArray,
    i16: Int16Array,
    ui16: Uint16Array,
    i32: Int32Array,
    ui32: Uint32Array,
    f32: Float32Array,
    f64: Float64Array,
    bi64: BigInt64Array,
    bui64: BigUint64Array,
  };
  const binary = (view: Uint8Array) => {
    let str = '';
    for (let i = 0; i < view.length; i += 8192) str += String.fromCharCode(...view.subarray(i, i + 8192));
    return btoa(str);
  };
  const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
  function serialize(name: 'key' | 'value', raw: unknown) {
    let plain = true;
    const seen = new Map<object, number>();
    const encode = (value: any): any => {
      if (value === null) return { v: 'null' };
      if (typeof value === 'string' || typeof value === 'boolean') return value;
      if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return value;
      if (typeof value !== 'object') {
        plain = false;
        return typeof value === 'bigint'
          ? { bi: String(value) }
          : { v: Object.is(value, -0) ? '-0' : String(value) };
      }
      if (seen.has(value)) {
        plain = false;
        return { ref: seen.get(value) };
      }
      if (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype) {
        const id = seen.size + 1;
        seen.set(value, id);
        if (Array.isArray(value)) return { id, a: Array.from(value, encode) };
        return { id, o: Object.entries(value).map(([k, v]) => ({ k, v: encode(v) })) };
      }
      plain = false;
      if (value instanceof Date) return { d: value.toISOString() };
      if (value instanceof RegExp) return { r: { p: value.source, f: value.flags } };
      if (value instanceof ArrayBuffer) return { ab: { b: binary(new Uint8Array(value)) } };
      for (const [k, ctor] of Object.entries(bytes))
        if (value instanceof ctor)
          return { ta: { k, b: binary(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) } };
      if (value instanceof Map || value instanceof Set) {
        const id = seen.size + 1;
        seen.set(value, id);
        return value instanceof Map
          ? { id, m: Array.from(value, ([k, v]) => ({ k: encode(k), v: encode(v) })) }
          : { id, s: Array.from(value, encode) };
      }
      throw Error('Unsupported IndexedDB value');
    };
    const encoded = encode(raw);
    return plain ? { [name]: raw } : { [name + 'Encoded']: encoded };
  }
  function decode(raw: any) {
    const refs = new Map<number, any>();
    function read(x: any): any {
      if (x === null || typeof x !== 'object') return x;
      if ('ref' in x) {
        if (!refs.has(x.ref)) throw Error();
        return refs.get(x.ref);
      }
      if ('v' in x) {
        const special: Record<string, unknown> = {
          null: null,
          undefined,
          Infinity,
          '-Infinity': -Infinity,
          NaN,
          '-0': -0,
        };
        if (!Object.hasOwn(special, x.v)) throw Error();
        return special[x.v];
      }
      if ('d' in x) return new Date(x.d);
      if ('u' in x) return new URL(x.u);
      if ('bi' in x) return BigInt(x.bi);
      if ('r' in x) return new RegExp(x.r.p, x.r.f);
      if ('ab' in x) return from64(x.ab.b);
      if ('ta' in x && Object.hasOwn(bytes, x.ta.k)) return new bytes[x.ta.k](from64(x.ta.b));
      if ('a' in x) {
        const a: any[] = [];
        refs.set(x.id, a);
        for (const v of x.a) a.push(read(v));
        return a;
      }
      if ('o' in x) {
        const o = {};
        refs.set(x.id, o);
        for (const { k, v } of x.o)
          Object.defineProperty(o, k, {
            value: read(v),
            enumerable: true,
            writable: true,
            configurable: true,
          });
        return o;
      }
      if ('m' in x) {
        const m = new Map();
        refs.set(x.id, m);
        for (const { k, v } of x.m) m.set(read(k), read(v));
        return m;
      }
      if ('s' in x) {
        const s = new Set();
        refs.set(x.id, s);
        for (const v of x.s) s.add(read(v));
        return s;
      }
      throw Error('Unknown encoding');
    }
    return read(raw);
  }
  function request<T>(req: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      if ('onblocked' in req) req.onblocked = () => reject(Error('blocked'));
    });
  }
  const keyPath = (path: string | string[] | null) =>
    Array.isArray(path) ? { keyPathArray: path } : path === null ? {} : { keyPath: path };
  const state: OriginState = { origin: location.origin, localStorage: [], indexedDB: [] };
  if (input.checkFiles && navigator.storage?.getDirectory) {
    const directory = await navigator.storage.getDirectory();
    const iter = (directory as any).keys();
    if (!(await iter.next()).done) state.opfs = [true];
  }
  const databases = await indexedDB.databases();
  if (input.restore) {
    for (const db of databases) await request(indexedDB.deleteDatabase(db.name!));
    localStorage.clear();
    for (const entry of input.restore.localStorage) localStorage.setItem(entry.name, entry.value);
    for (const d of input.restore.indexedDB ?? []) {
      const open = indexedDB.open(d.name, d.version);
      open.onupgradeneeded = () => {
        try {
          for (const s of d.stores) {
            const store = open.result.createObjectStore(s.name, {
              keyPath: s.keyPath ?? s.keyPathArray,
              autoIncrement: s.autoIncrement,
            });
            for (const index of s.indexes)
              store.createIndex(index.name, index.keyPath ?? index.keyPathArray!, {
                unique: index.unique,
                multiEntry: index.multiEntry,
              });
            for (const record of s.records) {
              const value = 'valueEncoded' in record ? decode(record.valueEncoded) : record.value;
              const key = 'keyEncoded' in record ? decode(record.keyEncoded) : record.key;
              if (store.keyPath === null) store.add(value, key as IDBValidKey);
              else store.add(value);
            }
          }
        } catch {
          open.transaction!.abort();
        }
      };
      (await request(open)).close();
    }
    return state;
  }
  state.localStorage = Object.keys(localStorage).map((name) => ({
    name,
    value: localStorage.getItem(name)!,
  }));
  for (const info of databases) {
    const db = await request(indexedDB.open(info.name!));
    try {
      const stores: Database['stores'] = [];
      for (const name of Array.from(db.objectStoreNames)) {
        const s = db.transaction(name).objectStore(name);
        const indexes = Array.from(s.indexNames, (indexName) => {
          const index = s.index(indexName);
          return {
            name: indexName,
            ...keyPath(index.keyPath),
            multiEntry: index.multiEntry,
            unique: index.unique,
          };
        });
        const [keys, values] = await Promise.all([request(s.getAllKeys()), request(s.getAll())]);
        const records = values.map((v, i) => ({
          ...serialize('value', v),
          ...(s.keyPath === null ? serialize('key', keys[i]) : {}),
        }));
        stores.push({ name, autoIncrement: s.autoIncrement, ...keyPath(s.keyPath), indexes, records });
      }
      state.indexedDB!.push({ name: db.name, version: db.version, stores });
    } finally {
      db.close();
    }
  }
  return state;
}
