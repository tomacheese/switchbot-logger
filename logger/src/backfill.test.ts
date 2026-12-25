import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { IsNull } from 'typeorm'
import { backfillLegacyDeviceId } from './backfill'
import { DBHumidity } from './entities/humidity.entity'
import { DBTemperature } from './entities/temperature.entity'

const entities = [DBTemperature, DBHumidity]
let warnings: string[]

beforeEach(() => {
  warnings = []
  mock.method(console, 'log', () => {})
  mock.method(console, 'warn', (message: string) => warnings.push(message))
})

afterEach(() => {
  mock.restoreAll()
})

function mockEntities(orphans: number) {
  return entities.map((entity) => ({
    update: mock.method(entity, 'update', async () => ({ affected: orphans })),
    countBy: mock.method(entity, 'countBy', async () => orphans),
  }))
}

test('legacyDeviceId is assigned only to rows without a device_id', async () => {
  const mocks = mockEntities(3)

  await backfillLegacyDeviceId('DEV1')

  for (const { update } of mocks) {
    assert.deepEqual(
      update.mock.calls.map((call) => call.arguments),
      [[{ deviceId: IsNull() }, { deviceId: 'DEV1' }]]
    )
  }
})

test('without legacyDeviceId, orphan rows are only warned about', async () => {
  const mocks = mockEntities(3)

  // eslint-disable-next-line unicorn/no-useless-undefined -- the parameter is required
  await backfillLegacyDeviceId(undefined)

  for (const { update } of mocks) assert.equal(update.mock.callCount(), 0)
  assert.deepEqual(
    warnings,
    ['DBTemperature', 'DBHumidity'].map(
      (name) =>
        `3 rows in ${name} have no device_id; set legacyDeviceId in config.json to assign them`
    )
  )
})

test('without legacyDeviceId and orphan rows, nothing is reported', async () => {
  mockEntities(0)

  // eslint-disable-next-line unicorn/no-useless-undefined -- the parameter is required
  await backfillLegacyDeviceId(undefined)

  assert.deepEqual(warnings, [])
})
