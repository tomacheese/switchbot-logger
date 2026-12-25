import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'

interface Device {
  deviceId: string
}

const context = vm.createContext({ URLSearchParams })
vm.runInContext(
  fs.readFileSync(path.resolve('view', 'common.js'), 'utf8'),
  context
)
const { apiUrl, pickDeviceId } = context as unknown as {
  apiUrl: (path: string, deviceId: string | null, parameters?: object) => string
  pickDeviceId: (devices: Device[], requested: string | null) => string | null
}

test('apiUrl adds the parameters and the encoded deviceId', () => {
  assert.equal(apiUrl('/api/temperatures', null), '/api/temperatures')
  assert.equal(
    apiUrl('/api/temperatures', 'A&B', { limit: 1 }),
    '/api/temperatures?limit=1&deviceId=A%26B'
  )
})

test('pickDeviceId prefers the requested device, then a known one', () => {
  const unknown = { deviceId: '__unknown__' }
  const devices = [unknown, { deviceId: 'D1' }, { deviceId: 'D2' }]
  assert.equal(pickDeviceId(devices, 'D2'), 'D2')
  assert.equal(pickDeviceId(devices, '__unknown__'), '__unknown__')
  assert.equal(pickDeviceId(devices, 'gone'), 'D1')
  assert.equal(pickDeviceId([unknown], null), '__unknown__')
  assert.equal(pickDeviceId([], 'D1'), null)
})
