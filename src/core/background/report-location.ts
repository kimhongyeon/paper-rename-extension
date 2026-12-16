// Match the original download event, not the last active tab. Never attach metadata to Chrome's filename suggestion.
export const reportLocations = new WeakMap<object, { excavation?: boolean; province?: unknown; district?: unknown }>();
