import assert from 'node:assert/strict'
import { Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import { IsNull, Not } from 'typeorm'
import { createApp } from './app'
import { DBHumidity } from './entities/humidity.entity'
import { DBTemperature } from './entities/temperature.entity'

let server: Server
let baseUrl: string

before(async () => {
  server = createApp().listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => {
  server.close()
})

beforeEach(() => {
  mock.method(console, 'error', () => {})
})

afterEach(() => {
  mock.restoreAll()
})

const readingRoutes = [
  ['/api/temperatures', DBTemperature],
  ['/api/humidities', DBHumidity],
] as const

async function findOptions(path: string, entity: typeof DBTemperature) {
  const find = mock.method(entity, 'find', async () => [])
  const response = await fetch(baseUrl + path)
  assert.equal(response.status, 200)
  const [options] = find.mock.calls[0].arguments as unknown as [
    { order: object },
  ]
  find.mock.restore()
  return options
}

test('limit defaults to 100 and is clamped to 1..10000', async () => {
  const cases: [string, number][] = [
    ['', 100],
    ['?limit=abc', 100],
    ['?limit=', 100],
    ['?limit=5&limit=6', 100],
    ['?limit=25', 25],
    ['?limit=0', 1],
    ['?limit=-3', 1],
    ['?limit=10000', 10_000],
    ['?limit=10001', 10_000],
  ]
  for (const [route, entity] of readingRoutes) {
    for (const [query, take] of cases) {
      assert.deepEqual(await findOptions(route + query, entity), {
        where: undefined,
        order: { rowId: 'DESC' },
        take,
      })
    }
  }
})

test('deviceId filters rows, mapping the unknown device to NULL', async () => {
  const byTime = { createdAt: 'DESC', rowId: 'DESC' }
  const cases: [string, object | undefined, object][] = [
    ['?deviceId=', undefined, { rowId: 'DESC' }],
    ['?deviceId=D1', { deviceId: 'D1' }, byTime],
    ['?deviceId=__unknown__', { deviceId: IsNull() }, byTime],
  ]
  for (const [route, entity] of readingRoutes) {
    for (const [query, where, order] of cases) {
      const options = await findOptions(route + query, entity)
      assert.deepEqual(options, { where, order, take: 100 })
      // Key order is the ORDER BY priority, which deepEqual ignores.
      assert.deepEqual(Object.keys(options.order), Object.keys(order))
    }
  }
})

test('reading routes return the rows as JSON', async () => {
  for (const [route, entity] of readingRoutes) {
    mock.method(entity, 'find', async () => [{ rowId: 1, value: 21.5 }])
    const response = await fetch(baseUrl + route)
    assert.deepEqual(await response.json(), [{ rowId: 1, value: 21.5 }])
  }
})

function mockDeviceIds(deviceIds: (string | null)[]) {
  const builder = {
    select: () => builder,
    groupBy: () => builder,
    getRawMany: async () => deviceIds.map((deviceId) => ({ deviceId })),
  }
  mock.method(DBTemperature, 'createQueryBuilder', () => builder)
}

test('devices are sorted by name or ID, with the unknown device last', async () => {
  mockDeviceIds([null, 'D2', 'B-unnamed', 'D1'])
  const names: Record<string, string> = { D1: 'alpha', D2: 'charlie' }
  const findOne = mock.method(
    DBTemperature,
    'findOne',
    async (options: { where: { deviceId: string } }) => {
      const deviceName = names[options.where.deviceId]
      return deviceName ? { deviceName } : null
    }
  )

  const response = await fetch(`${baseUrl}/api/devices`)

  assert.deepEqual(await response.json(), [
    { deviceId: 'D1', deviceName: 'alpha' },
    { deviceId: 'B-unnamed', deviceName: null },
    { deviceId: 'D2', deviceName: 'charlie' },
    { deviceId: '__unknown__', deviceName: '不明' },
  ])
  assert.deepEqual(findOne.mock.calls[0].arguments[0], {
    where: { deviceId: 'D2', deviceName: Not(IsNull()) },
    order: { createdAt: 'DESC' },
  })
})

function failQuery(): never {
  throw new Error('connect ECONNREFUSED 10.0.0.1:3306')
}

test('every API route answers 503 without details when the database fails', async () => {
  mock.method(DBTemperature, 'find', failQuery)
  mock.method(DBHumidity, 'find', failQuery)
  mock.method(DBTemperature, 'createQueryBuilder', failQuery)
  for (const route of [
    '/api/devices',
    '/api/temperatures',
    '/api/humidities',
  ]) {
    const response = await fetch(baseUrl + route)
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: 'database unavailable' })
  }
})
