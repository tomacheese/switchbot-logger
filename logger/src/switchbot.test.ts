import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { AccountConfig } from './configuration'
import {
  apiPrefix,
  buildHeaders,
  createSignHeaders,
  effectiveInterval,
  extractReading,
  fetchDevices,
  fetchStatus,
  RateLimitError,
  selectDevices,
} from './switchbot'

const account = (overrides: Partial<AccountConfig> = {}): AccountConfig => ({
  name: 'a',
  token: 'DUMMY_TOKEN',
  intervalSeconds: 60,
  excludeDevices: [],
  ...overrides,
})

const list = [
  { deviceId: 'M1', deviceName: 'meter', deviceType: 'MeterPlus' },
  { deviceId: 'H1', deviceName: 'hub', deviceType: 'Hub 2' },
  { deviceId: 'C1', deviceName: 'curtain', deviceType: 'Curtain' },
  { deviceId: 'M2', deviceName: 'meter2', deviceType: 'WoIOSensor' },
].map((d) => ({ ...d, enableCloudService: true, hubDeviceId: '' }))

test('createSignHeaders matches a signature computed independently with openssl', () => {
  const headers = createSignHeaders(
    'DUMMY_TOKEN',
    'DUMMY_SECRET',
    '1700000000000',
    'nonce-1'
  )
  assert.deepEqual(headers, {
    Authorization: 'DUMMY_TOKEN',
    t: '1700000000000',
    nonce: 'nonce-1',
    sign: 'QWAFAAHEM3BNKADD2ILIEL/CNIXDGIRCV4Y+M8LJEMM=',
  })
})

test('accounts with a secret use v1.1 and sign; others use v1.0 with token only', () => {
  assert.equal(apiPrefix(account({ secret: 'S' })), '/v1.1')
  assert.equal(apiPrefix(account()), '/v1.0')
  assert.deepEqual(buildHeaders(account(), 1, 'n'), {
    Authorization: 'DUMMY_TOKEN',
  })
  assert.deepEqual(
    Object.keys(buildHeaders(account({ secret: 'S' }), 1, 'n')).sort(),
    ['Authorization', 'nonce', 'sign', 't']
  )
})

test('auto-detect picks temperature/humidity device types only', () => {
  assert.deepEqual(
    selectDevices(list, account()).map((d) => d.deviceId),
    ['M1', 'H1', 'M2']
  )
})

test('excludeDevices removes auto-detected devices', () => {
  assert.deepEqual(
    selectDevices(list, account({ excludeDevices: ['H1'] })).map(
      (d) => d.deviceId
    ),
    ['M1', 'M2']
  )
})

test('explicit devices bypass auto-detect and the type filter', () => {
  assert.deepEqual(selectDevices(list, account({ devices: ['C1', 'X9'] })), [
    { deviceId: 'C1', deviceName: 'curtain' },
    { deviceId: 'X9', deviceName: null },
  ])
})

test('without a device list, auto-detect is empty but explicit devices continue', () => {
  assert.deepEqual(selectDevices(null, account()), [])
  assert.deepEqual(selectDevices(null, account({ devices: ['M1'] })), [
    { deviceId: 'M1', deviceName: null },
  ])
})

test('extractReading requires numeric temperature and humidity', () => {
  assert.deepEqual(extractReading({ temperature: 21.5, humidity: 40 }), {
    temperature: 21.5,
    humidity: 40,
  })
  assert.equal(extractReading({ temperature: 21.5 }), null)
  assert.equal(extractReading({}), null)
})

test('effectiveInterval keeps one account under the daily limit', () => {
  assert.equal(effectiveInterval(60, 1), 60)
  assert.equal(effectiveInterval(1, 1), 10)
  assert.equal(effectiveInterval(60, 7), 68)
  assert.equal(effectiveInterval(1, 7), 68)
  assert.equal(effectiveInterval(60, 0), 60)
})

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function respondWith(status: number, body: unknown = {}) {
  const fetchMock = mock.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))
  )
  globalThis.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

test('fetchDevices returns the device list from a 200 response', async () => {
  const deviceList = [{ deviceId: 'M1', deviceName: 'meter' }]
  const fetchMock = respondWith(200, { body: { deviceList } })

  assert.deepEqual(await fetchDevices(account()), deviceList)

  assert.equal(fetchMock.mock.callCount(), 1)
  const [url, init] = fetchMock.mock.calls[0].arguments as unknown as [
    string,
    { headers: Record<string, string> },
  ]
  assert.equal(url, 'https://api.switch-bot.com/v1.0/devices')
  assert.deepEqual(init.headers, { Authorization: 'DUMMY_TOKEN' })
})

test('fetchStatus encodes the device id and signs the request when a secret is set', async () => {
  const status = { temperature: 21.5, humidity: 40 }
  const fetchMock = respondWith(200, { body: status })

  assert.deepEqual(
    await fetchStatus(account({ secret: 'DUMMY_SECRET' }), 'A/B'),
    status
  )

  const [url, init] = fetchMock.mock.calls[0].arguments as unknown as [
    string,
    { headers: Record<string, string> },
  ]
  assert.equal(url, 'https://api.switch-bot.com/v1.1/devices/A%2FB/status')
  assert.deepEqual(Object.keys(init.headers).sort(), [
    'Authorization',
    'nonce',
    'sign',
    't',
  ])
})

test('HTTP 401 and 429 raise RateLimitError without leaking the token', async () => {
  for (const status of [401, 429]) {
    respondWith(status)
    await assert.rejects(fetchDevices(account({ name: 'home' })), (error) => {
      assert.ok(error instanceof RateLimitError)
      assert.equal(
        error.message,
        `SwitchBot API returned HTTP ${status} (account: home)`
      )
      return true
    })
  }
})

test('other non-200 statuses raise a plain error naming the status and path', async () => {
  respondWith(500)
  await assert.rejects(fetchDevices(account({ name: 'home' })), (error) => {
    assert.ok(error instanceof Error)
    assert.ok(!(error instanceof RateLimitError))
    assert.equal(
      error.message,
      'SwitchBot API returned HTTP 500 for /devices (account: home)'
    )
    return true
  })
})

function timeoutError() {
  return new DOMException(
    'The operation was aborted due to timeout',
    'TimeoutError'
  )
}

test('every request carries an abort signal', async () => {
  const devicesMock = respondWith(200, { body: { deviceList: [] } })
  await fetchDevices(account())
  const statusMock = respondWith(200, { body: {} })
  await fetchStatus(account(), 'M1')

  for (const fetchMock of [devicesMock, statusMock]) {
    const [, init] = fetchMock.mock.calls[0].arguments as unknown as [
      string,
      { signal: AbortSignal },
    ]
    assert.ok(init.signal instanceof AbortSignal)
  }
})

test('a timeout while waiting for the response raises a plain error naming the path', async () => {
  globalThis.fetch = (() =>
    Promise.reject(timeoutError())) as unknown as typeof fetch
  await assert.rejects(
    fetchStatus(account({ name: 'home' }), 'dev1'),
    (error) => {
      assert.ok(error instanceof Error)
      assert.ok(!(error instanceof RateLimitError))
      assert.equal(
        error.message,
        'SwitchBot API request timed out after 15000ms for /devices/dev1/status (account: home)'
      )
      return true
    }
  )
})

test('a timeout while reading the response body raises the same plain error', async () => {
  globalThis.fetch = (() =>
    Promise.resolve({
      status: 200,
      json: () => Promise.reject(timeoutError()),
    })) as unknown as typeof fetch
  await assert.rejects(fetchDevices(account({ name: 'home' })), (error) => {
    assert.ok(error instanceof Error)
    assert.ok(!(error instanceof RateLimitError))
    assert.equal(
      error.message,
      'SwitchBot API request timed out after 15000ms for /devices (account: home)'
    )
    return true
  })
})

test('non-timeout failures propagate unchanged', async () => {
  const failure = new TypeError('fetch failed')
  globalThis.fetch = (() => Promise.reject(failure)) as unknown as typeof fetch
  await assert.rejects(fetchDevices(account()), (error) => error === failure)
})
