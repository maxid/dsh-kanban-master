/**
 * Copy-on-write draft for ledger mutations.
 *
 * Existing mutators receive a draft ledger and may edit it freely. Instead of
 * structuredClone-ing the entire ledger (which becomes expensive as task
 * history grows), this wraps objects in lazy proxies that only materialize the
 * touched branch. Untouched objects keep their original identity, which lets
 * the SQLite store persist only the changed task rows.
 */
const proxyNodes = new WeakMap();
function isObjectLike(value) {
    return typeof value === "object" && value !== null;
}
class DraftNode {
    target;
    shadow;
    proxy;
    parent;
    detached = false;
    dirty = false;
    directKeys = new Set();
    children = new Map();
    constructor(target, parent) {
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
    get current() {
        return this.shadow ?? this.target;
    }
    materializeShallow() {
        if (this.shadow === undefined) {
            this.shadow = Array.isArray(this.target)
                ? this.target.slice()
                : { ...this.target };
        }
        return this.shadow;
    }
    detachChild(property) {
        const child = this.children.get(property);
        if (child !== undefined) {
            child.detach();
            this.children.delete(property);
        }
    }
    detach() {
        this.detached = true;
        this.parent = undefined;
    }
    markChanged() {
        if (this.detached)
            return;
        this.dirty = true;
        if (this.parent === undefined)
            return;
        const parent = this.parent.node;
        if (parent.detached)
            return;
        const shadow = parent.materializeShallow();
        Reflect.set(shadow, this.parent.key, this.current);
        parent.markChanged();
    }
    nodeAt(path) {
        let node = this;
        for (const rawKey of path) {
            const key = typeof rawKey === "number" ? String(rawKey) : rawKey;
            const child = node.children.get(key);
            if (child === undefined || child.detached)
                return undefined;
            node = child;
        }
        return node;
    }
    childFor(property, value) {
        const existing = this.children.get(property);
        if (existing !== undefined && !existing.detached && (existing.target === value || existing.shadow === value))
            return existing;
        if (existing !== undefined) {
            existing.detach();
            this.children.delete(property);
        }
        const child = new DraftNode(value, { node: this, key: property });
        this.children.set(property, child);
        return child;
    }
    get(property, receiver) {
        const value = Reflect.get(this.current, property, receiver);
        if (!isObjectLike(value))
            return value;
        if (proxyNodes.has(value))
            return value;
        return this.childFor(property, value).proxy;
    }
    set(property, value) {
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
        }
        else {
            Reflect.set(shadow, property, next);
        }
        this.directKeys.add(property);
        this.markChanged();
        return true;
    }
    delete(property) {
        if (!(property in this.current))
            return true;
        const shadow = this.materializeShallow();
        this.detachChild(property);
        const removed = Reflect.deleteProperty(shadow, property);
        if (removed)
            this.directKeys.add(property);
        this.markChanged();
        return removed;
    }
    descriptor(property) {
        return Reflect.getOwnPropertyDescriptor(this.current, property);
    }
    define(property, descriptor) {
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
function unwrapValue(value, seen) {
    if (!isObjectLike(value))
        return value;
    const node = proxyNodes.get(value);
    if (node !== undefined)
        return node.current;
    if (!seen)
        seen = new WeakMap();
    if (seen.has(value))
        return seen.get(value);
    if (Array.isArray(value)) {
        let copy;
        for (let index = 0; index < value.length; index += 1) {
            const raw = value[index];
            const next = unwrapValue(raw, seen);
            if (next !== raw) {
                if (copy === undefined)
                    copy = value.slice();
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
    let copy;
    for (const key of Reflect.ownKeys(value)) {
        const raw = Reflect.get(value, key);
        const next = unwrapValue(raw, seen);
        if (next !== raw) {
            if (copy === undefined)
                copy = { ...value };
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
/** Create a lazy copy-on-write draft for a JSON-like ledger object. */
export function createCowDraft(base) {
    const root = new DraftNode(base);
    const changes = {
        directKeys(path) {
            const node = root.nodeAt(path);
            if (node === undefined || node.directKeys.size === 0)
                return undefined;
            return [...node.directKeys];
        },
        dirtyKeys(path) {
            const node = root.nodeAt(path);
            if (node === undefined)
                return [];
            const keys = [];
            for (const [key, child] of node.children) {
                if (child.dirty && !child.detached)
                    keys.push(key);
            }
            return keys;
        },
    };
    return {
        draft: root.proxy,
        materialize() {
            return (root.shadow ?? root.target);
        },
        changes,
    };
}
/** Deep-clone a value that may contain COW draft proxies. */
export function clonePlain(value) {
    const plain = unwrapValue(value);
    try {
        return structuredClone(plain);
    }
    catch {
        return JSON.parse(JSON.stringify(plain));
    }
}
/** True when a value is one of the proxies created by createCowDraft. */
export function isCowProxy(value) {
    return isObjectLike(value) && proxyNodes.has(value);
}
//# sourceMappingURL=cow-draft.js.map