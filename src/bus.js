// Tiny global event bus shared by all modules.
const handlers = new Map();
export const bus = {
  on(name, fn) { (handlers.get(name) || handlers.set(name, []).get(name)).push(fn); return () => bus.off(name, fn); },
  off(name, fn) { const l = handlers.get(name); if (l) l.splice(l.indexOf(fn) >>> 0, 1); },
  emit(name, data) { for (const fn of handlers.get(name) || []) fn(data); },
};
