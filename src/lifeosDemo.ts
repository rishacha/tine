// Moved to `mockLifeosDemo.ts`: the LifeOS demo belongs with the other mock fixtures,
// and the property-key ratchet excludes `mock*` basenames — this fixture is full of
// user-level property names (`amount::`, `tax_pct::`, …) that the scan must read as
// data, not as keys Tine writes. Kept as a re-export so an old import still resolves.
export * from "./mockLifeosDemo";

