export const STALE_THRESHOLD_MS = 3 * 60 * 60 * 1000

export interface StaleState {
  temperature: number
  humidity: number
  /** Time (ms) at which this pair was first observed. */
  since: number
  /** True once a warning has been issued for the current run. */
  warned: boolean
}

export type StaleEvent =
  | { type: 'stale'; durationMs: number }
  | { type: 'recovered'; durationMs: number }
  | null

/**
 * Tracks how long a device keeps reporting the same (temperature, humidity) pair.
 * Only successful readings must be passed in.
 * @returns `stale` once per run when it reaches the threshold, `recovered` when a
 * run that was warned about ends, otherwise `null`
 */
export function observeReading(
  states: Map<string, StaleState>,
  deviceId: string,
  reading: { temperature: number; humidity: number },
  now: number,
  thresholdMs: number = STALE_THRESHOLD_MS
): StaleEvent {
  const state = states.get(deviceId)
  if (
    state !== undefined &&
    state.temperature === reading.temperature &&
    state.humidity === reading.humidity
  ) {
    if (state.warned || now - state.since < thresholdMs) return null
    state.warned = true
    return { type: 'stale', durationMs: now - state.since }
  }
  states.set(deviceId, { ...reading, since: now, warned: false })
  return state?.warned
    ? { type: 'recovered', durationMs: now - state.since }
    : null
}
