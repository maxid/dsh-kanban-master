/**
 * Copy-on-write draft for ledger mutations.
 *
 * Existing mutators receive a draft ledger and may edit it freely. Instead of
 * structuredClone-ing the entire ledger (which becomes expensive as task
 * history grows), this wraps objects in lazy proxies that only materialize the
 * touched branch. Untouched objects keep their original identity, which lets
 * the SQLite store persist only the changed task rows.
 */

interface ParentLink {
  node: DraftNode;
  key: PropertyKey;
}

const proxyNodes = new WeakMap<object, DraftNode>();

function isObjectLike(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value !== null;
}

class DraftNode {
  readonly target: Record<PropertyKey, unknown>;
  shadow: Record<PropertyKey, unknown> | undefined;
  readonly proxy: Record<PropertyKey, unknown>;
  parent: ParentLink | undefined;
  detached = false;
  dirty = false;
  readonly directKeys = new Set<PropertyKey>();
  readonly children = new Map<PropertyKey, DraftNode>();

  constructor(target: Record<PropertyKey, unknown>, parent?: ParentLink) {
    this.target = target;
    this.parent = parent;
    const self = this;
    this.proxy = new Proxy(target, {
      get(_target, property, receiver) {
        return self.get(property, receiver);
      },
      set(_target, property, value) {
        return self.set(property, value);
      },
      deleteProperty(_target, property) {
        return self.delete(property);
      },
      has(_target, property) {
        return property in self.current;
      },
      ownKeys() {
        return Reflect.ownKeys(self.current);
      },
      getOwnPropertyDescriptor(_target, property) {
        return self.descriptor(property);
      },
      defineProperty(_target, property, descriptor) {
        return self.define(property, descriptor);
      },
    });
    proxyNodes.set(this.proxy, this);
  }

  get current(): Record<PropertyKey, unknown> {
    return this.shadow ?? this.target;
  }

  materializeShallow(): Record<PropertyKey, unknown> {
    if (this.shadow === undefined) {
      this.shadow = Array.isArray(this.target)
        ? (this.target as unknown as unknown[]).slice() as unknown as Record<PropertyKey, unknown>
        : { ...this.target };
    }
    return this.shadow;
  }

  private detachChild(property: PropertyKey): void {
    const child = this.children.get(property);
    if (child !== undefined) {
      child.detach();
      this.children.delete(property);
    }
  }

  detach(): void {
    this.detached = true;
    this.parent = undefined;
  }

  private markChanged(): void {
    if (this.detached) return;
    this.dirty = true;
    if (this.parent === undefined) return;
    const parent = this.parent.node;
    if (parent.detached) return;
    const shadow = parent.materializeShallow();
    Reflect.set(shadow, this.parent.key, this.current);
    parent.markChanged();
  }

  nodeAt(path: readonly PropertyKey[]): DraftNode | undefined {
    let node: DraftNode = this;
    for (const rawKey of path) {
      const key = typeof rawKey === "number" ? String(rawKey) : rawKey;
      const child = node.children.get(key);
      if (child === undefined || child.detached) return undefined;
      node = child;
    }
    return node;
  }

  private childFor(property: PropertyKey, value: object): DraftNode {
    const existing = this.children.get(property);
    if (existing !== undefined && !existing.detached && (existing.target === value || existing.shadow === value)) return existing;
    if (existing !== undefined) {
      existing.detach();
      this.children.delete(property);
    }
    const child = new DraftNode(value as Record<PropertyKey, unknown>, { node: this, key: property });
    this.children.set(property, child);
    return child;
  }

  get(property: PropertyKey, receiver: unknown): unknown {
    const value = Reflect.get(this.current, property, receiver as object);
    if (!isObjectLike(value)) return value;
    if (proxyNodes.has(value)) return value;
    return this.childFor(property, value).proxy;
  }

  set(property: PropertyKey, value: unknown): boolean {
    const next = unwrapValue(value);
    const shadow = this.materializeShallow();
    this.detachChild(property);
    if (Array.isArray(this.target) && property === "length" && typeof next === "number") {
      const nextLength = Math.max(0, Math.floor(next));
      for (const key of [...this.children.keys()]) {
        const index = typeof key === "string" ? Number(key) : NaN;
        if (Number.isInteger(index) && index >= nextLength) {
          this.detachChild(key);
        }
      }
      shadow.length = nextLength;
    } else {
      Reflect.set(shadow, property, next);
    }
    this.directKeys.add(property);
    this.markChanged();
    return true;
  }

  delete(property: PropertyKey): boolean {
    if (!(property in this.current)) return true;
    const shadow = this.materializeShallow();
    this.detachChild(property);
    const removed = Reflect.deleteProperty(shadow, property);
    if (removed) this.directKeys.add(property);
    this.markChanged();
    return removed;
  }

  descriptor(property: PropertyKey): PropertyDescriptor | undefined {
    return Reflect.getOwnPropertyDescriptor(this.current, property);
  }

  define(property: PropertyKey, descriptor: PropertyDescriptor): boolean {
    const shadow = this.materializeShallow();
    this.detachChild(property);
    const nextDescriptor = "value" in descriptor
      ? { ...descriptor, value: unwrapValue(descriptor.value) }
      : descriptor;
    const result = Reflect.defineProperty(shadow, property, nextDescriptor);
    if (result) {
      this.directKeys.add(property);
      this.markChanged();
    }
    return result;
  }
}

/** Strip COW proxies before storing a value into a materialized snapshot. */
function unwrapValue(value: unknown, seen?: WeakMap<object, unknown>): unknown {
  if (!isObjectLike(value)) return value;
  const node = proxyNodes.get(value);
  if (node !== undefined) return node.current;
  if (!seen) seen = new WeakMap();
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (let index = 0; index < value.length; index += 1) {
      const raw = value[index];
      const next = unwrapValue(raw, seen);
      if (next !== raw) {
        if (copy === undefined) copy = value.slice();
        copy[index] = next;
      }
    }
    if (copy === undefined) {
      seen.set(value, value);
      return value;
    }
    seen.set(value, copy);
    return copy;
  }
  let copy: Record<PropertyKey, unknown> | undefined;
  for (const key of Reflect.ownKeys(value)) {
    const raw = Reflect.get(value, key);
    const next = unwrapValue(raw, seen);
    if (next !== raw) {
      if (copy === undefined) copy = { ...value };
      Reflect.set(copy, key, next);
    }
  }
  if (copy === undefined) {
    seen.set(value, value);
    return value;
  }
  seen.set(value, copy);
  return copy;
}

export interface CowDraftChanges {
  /** Keys directly assigned/deleted on the node at `path`, if any. */
  directKeys(path: readonly PropertyKey[]): PropertyKey[] | undefined;
  /** Child object keys that were mutated anywhere in their subtree. */
  dirtyKeys(path: readonly PropertyKey[]): PropertyKey[];
}

export interface CowDraft<T> {
  draft: T;
  /** Plain, immutable-by-convention next ledger sharing untouched subtrees with the base. */
  materialize(): T;
  /** Lightweight mutation metadata used for incremental persistence. */
  changes: CowDraftChanges;
}

/** Create a lazy copy-on-write draft for a JSON-like ledger object. */
export function createCowDraft<T extends object>(base: T): CowDraft<T> {
  const root = new DraftNode(base as unknown as Record<PropertyKey, unknown>);
  const changes: CowDraftChanges = {
    directKeys(path) {
      const node = root.nodeAt(path);
      if (node === undefined || node.directKeys.size === 0) return undefined;
      return [...node.directKeys];
    },
    dirtyKeys(path) {
      const node = root.nodeAt(path);
      if (node === undefined) return [];
      const keys: PropertyKey[] = [];
      for (const [key, child] of node.children) {
        if (child.dirty && !child.detached) keys.push(key);
      }
      return keys;
    },
  };
  return {
    draft: root.proxy as unknown as T,
    materialize() {
      return (root.shadow ?? root.target) as unknown as T;
    },
    changes,
  };
}

/** Deep-clone a value that may contain COW draft proxies. */
export function clonePlain<T>(value: T): T {
  const plain = unwrapValue(value);
  try {
    return structuredClone(plain) as T;
  } catch {
    return JSON.parse(JSON.stringify(plain)) as T;
  }
}

/** True when a value is one of the proxies created by createCowDraft. */
export function isCowProxy(value: unknown): boolean {
  return isObjectLike(value) && proxyNodes.has(value);
}
