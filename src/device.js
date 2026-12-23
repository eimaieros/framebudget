/** @typedef {import('./tiers.js').Tier} Tier */

/**
 * @typedef {object} DeviceSignals
 * @property {number|null} cores
 * @property {number|null} memory gigabytes, rounded; Chromium only
 * @property {boolean} saveData
 * @property {string|null} effectiveType '4g', '3g', '2g' or 'slow-2g'
 * @property {Tier} tier where to start
 * @property {string} reason why, in a few words
 */

/**
 * A guess at where to start, before there is a frame to measure. The signals
 * are weak: cores say nothing about speed, and browsers round these numbers on
 * purpose. So it only picks the first tier, and the frames decide from there.
 *
 * @param {any} [nav]
 * @returns {DeviceSignals}
 */
export function readDevice(nav = globalThis.navigator) {
  const number = (/** @type {unknown} */ n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);
  /** @type {Omit<DeviceSignals, 'tier'|'reason'>} */
  const signals = { cores: null, memory: null, saveData: false, effectiveType: null };
  try {
    signals.cores = number(nav?.hardwareConcurrency);
    signals.memory = number(nav?.deviceMemory);
    signals.saveData = nav?.connection?.saveData === true;
    const type = nav?.connection?.effectiveType;
    signals.effectiveType = typeof type === 'string' ? type : null;
  } catch {
    // Some embedded browsers throw here. Whatever was read so far stands.
  }
  return { ...signals, ...classify(signals) };
}

/**
 * Only devices that are clearly small start lower. The connection doesn't
 * count, it isn't the device; Data Saver does, because someone asked for it.
 *
 * @param {Omit<DeviceSignals, 'tier'|'reason'>} signals
 * @returns {{ tier: Tier, reason: string }}
 */
export function classify({ cores, memory, saveData }) {
  if (saveData) return { tier: 'minimal', reason: 'saveData is on' };
  const small = [
    cores !== null && cores <= 2 ? `${cores} cores` : '',
    memory !== null && memory <= 2 ? `${memory}GB` : '',
  ].filter(Boolean);
  if (small.length === 0) return { tier: 'full', reason: 'no reason to hold back' };
  return { tier: small.length === 2 ? 'minimal' : 'reduced', reason: small.join(', ') };
}
