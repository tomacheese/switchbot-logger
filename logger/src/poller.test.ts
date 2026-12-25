import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { NormalizedConfig } from './configuration'
import { runDueAccounts } from './poller'
import { STALE_THRESHOLD_MS } from './stale'

const HOUR_MS = 3_600_000
const originalFetch = globalThis.fetch

/** HTTP status per device ID or `devices` (the list endpoint); 200 if absent. */
let statuses: Record<string, number>
let requested: string[]
let notifications: { title: string; description: string }[]
let saved: unknown[][]

const save = async (...reading: unknown[]) => {
  saved.push(reading)
}

async function fakeFetch(url: string, init: { body?: FormData }) {
  if (url.startsWith('https://discord.example/')) {
    const payload = JSON.parse(init.body?.get('payload_json') as string)
    const { title, description } = payload.embeds[0]
    notifications.push({ title, description })
    return Response.json({ id: '1' })
  }
  const deviceId = /devices\/([^/]+)\/status$/.exec(url)?.[1]
  requested.push(deviceId ?? 'devices')
  const status = statuses[deviceId ?? 'devices'] ?? 200
  const body = deviceId
    ? { temperature: 21, humidity: 40 }
    : {
        deviceList: [
          { deviceId: 'M1', deviceName: 'meter', deviceType: 'Meter' },
        ],
      }
  return Response.json({ body }, { status })
}

beforeEach(() => {
  statuses = {}
  requested = []
  notifications = []
  saved = []
  for (const method of ['log', 'warn', 'error'] as const) {
    mock.method(console, method, () => {})
  }
  globalThis.fetch = fakeFetch as unknown as typeof fetch
})

afterEach(() => {
  mock.restoreAll()
  globalThis.fetch = originalFetch
})

/** Polling state is module-wide, so every test uses its own account name. */
function config(name: string, devices?: string[]): NormalizedConfig {
  return {
    accounts: [
      {
        name,
        token: 'DUMMY_TOKEN',
        intervalSeconds: 60,
        devices,
        excludeDevices: [],
      },
    ],
    discord: { webhookUrl: 'https://discord.example/hook' },
    db: {
      host: 'h',
      port: 1,
      username: 'u',
      password: 'p',
      database: 'd',
      type: 'mysql',
    },
    warnings: [],
  }
}

test('failing devices do not stop the others and are reported once', async () => {
  statuses = { A: 500, B: 500 }

  await runDueAccounts(config('partial', ['A', 'B', 'C']), 0, save)

  assert.deepEqual(saved, [['C', null, 21, 40]])
  assert.deepEqual(notifications, [
    {
      title: 'Error (partial)',
      description:
        '2 device(s) failed. first: SwitchBot API returned HTTP 500 for /devices/A/status (account: partial)',
    },
  ])
})

test('a rate limit stops polling the remaining devices', async () => {
  statuses = { B: 429 }

  await runDueAccounts(config('limited', ['A', 'B', 'C']), 0, save)

  assert.deepEqual(requested, ['devices', 'A', 'B'])
  assert.deepEqual(saved, [['A', null, 21, 40]])
  assert.equal(notifications.length, 1)
})

test('a rate limit on the device list is reported for the account', async () => {
  statuses = { devices: 429 }

  await runDueAccounts(config('list-limited', ['A']), 0, save)

  assert.deepEqual(requested, ['devices'])
  assert.deepEqual(notifications, [
    {
      title: 'Error (list-limited)',
      description: 'SwitchBot API returned HTTP 429 (account: list-limited)',
    },
  ])
})

test('a failed device list refresh keeps polling the cached devices', async () => {
  await runDueAccounts(config('cached'), 0, save)
  statuses = { devices: 500 }

  await runDueAccounts(config('cached'), HOUR_MS, save)

  assert.deepEqual(requested, ['devices', 'M1', 'devices', 'M1'])
  assert.equal(saved.length, 2)
})

test('unchanged values past the stale threshold send one warning', async () => {
  for (const now of [0, STALE_THRESHOLD_MS, STALE_THRESHOLD_MS + HOUR_MS]) {
    await runDueAccounts(config('frozen'), now, save)
  }

  assert.deepEqual(notifications, [
    {
      title: 'Warning (frozen)',
      description:
        'meter (M1) has reported the same values for 3h 0m: temperature 21 C, humidity 40 %. The SwitchBot cloud may be serving cached values (check the hub connection).',
    },
  ])
})
