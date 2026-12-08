import assert from 'node:assert/strict'
import { test } from 'node:test'
import { observeReading, StaleState } from './stale'

const THRESHOLD = 1000
const reading = (temperature: number, humidity: number) => ({
  temperature,
  humidity,
})

function setup() {
  return new Map<string, StaleState>()
}

test('the first observation of a device returns null', () => {
  assert.equal(
    observeReading(setup(), 'D1', reading(25, 50), 0, THRESHOLD),
    null
  )
})

test('identical readings return stale exactly once after the threshold', () => {
  const states = setup()
  observeReading(states, 'D1', reading(25, 50), 0, THRESHOLD)
  assert.equal(
    observeReading(states, 'D1', reading(25, 50), THRESHOLD - 1, THRESHOLD),
    null
  )
  assert.deepEqual(
    observeReading(states, 'D1', reading(25, 50), THRESHOLD, THRESHOLD),
    { type: 'stale', durationMs: THRESHOLD }
  )
  assert.equal(
    observeReading(states, 'D1', reading(25, 50), THRESHOLD * 2, THRESHOLD),
    null
  )
})

test('a change in only temperature or only humidity resets the run', () => {
  const states = setup()
  observeReading(states, 'D1', reading(25, 50), 0, THRESHOLD)
  assert.equal(
    observeReading(states, 'D1', reading(25.1, 50), 900, THRESHOLD),
    null
  )
  assert.equal(
    observeReading(states, 'D1', reading(25.1, 50), 1500, THRESHOLD),
    null
  )
  assert.equal(
    observeReading(states, 'D1', reading(25.1, 51), 1600, THRESHOLD),
    null
  )
  assert.equal(
    observeReading(states, 'D1', reading(25.1, 51), 2500, THRESHOLD),
    null
  )
  assert.deepEqual(
    observeReading(states, 'D1', reading(25.1, 51), 2600, THRESHOLD),
    { type: 'stale', durationMs: 1000 }
  )
})

test('a change after a warning returns recovered and re-arms the detection', () => {
  const states = setup()
  observeReading(states, 'D1', reading(25, 50), 0, THRESHOLD)
  observeReading(states, 'D1', reading(25, 50), 1500, THRESHOLD)
  assert.deepEqual(
    observeReading(states, 'D1', reading(24, 50), 2000, THRESHOLD),
    { type: 'recovered', durationMs: 2000 }
  )
  assert.deepEqual(
    observeReading(states, 'D1', reading(24, 50), 3000, THRESHOLD),
    { type: 'stale', durationMs: 1000 }
  )
})

test('a change before the threshold returns null, not recovered', () => {
  const states = setup()
  observeReading(states, 'D1', reading(25, 50), 0, THRESHOLD)
  assert.equal(
    observeReading(states, 'D1', reading(24, 50), 500, THRESHOLD),
    null
  )
})

test('devices are tracked independently', () => {
  const states = setup()
  observeReading(states, 'D1', reading(25, 50), 0, THRESHOLD)
  observeReading(states, 'D2', reading(25, 50), 0, THRESHOLD)
  observeReading(states, 'D2', reading(26, 50), 500, THRESHOLD)
  assert.deepEqual(
    observeReading(states, 'D1', reading(25, 50), 1000, THRESHOLD),
    { type: 'stale', durationMs: 1000 }
  )
  assert.equal(
    observeReading(states, 'D2', reading(26, 50), 1000, THRESHOLD),
    null
  )
})
