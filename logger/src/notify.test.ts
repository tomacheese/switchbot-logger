import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { sendErrorNotification, sendWarningNotification } from './notify'

const webhook = { webhookUrl: 'https://discord.example/api/webhooks/1/SECRET' }
const bot = { token: 'SECRET_BOT_TOKEN', channelId: '4242' }

let fetchMock: ReturnType<typeof mock.fn>
let warnings: string[]
let errors: string[]
const originalFetch = globalThis.fetch

function useFetch(implementation: () => Promise<unknown>) {
  fetchMock = mock.fn(implementation)
  globalThis.fetch = fetchMock as unknown as typeof fetch
}

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  )
}

beforeEach(() => {
  warnings = []
  errors = []
  mock.method(console, 'warn', (message: string) => warnings.push(message))
  mock.method(console, 'error', (message: string) => errors.push(message))
  useFetch(() => jsonResponse(200, { id: '1' }))
})

afterEach(() => {
  mock.restoreAll()
  mock.timers.reset()
  globalThis.fetch = originalFetch
})

function sentEmbed(call: number) {
  const init = fetchMock.mock.calls[call].arguments[1] as { body: FormData }
  const payload = JSON.parse(init.body.get('payload_json') as string)
  return payload.embeds[0]
}

test('webhook configuration posts the error embed to the webhook URL', async () => {
  await sendErrorNotification(webhook, 'home', 'boom')

  assert.equal(fetchMock.mock.callCount(), 1)
  const [url, init] = fetchMock.mock.calls[0].arguments as [
    string,
    { method: string },
  ]
  assert.equal(url, `${webhook.webhookUrl}?wait=true`)
  assert.equal(init.method, 'POST')
  assert.deepEqual(sentEmbed(0), {
    title: 'Error (home)',
    description: 'boom',
    color: 0xff_00_00,
  })
  assert.deepEqual(errors, [])
})

test('bot configuration posts the error embed to the channel with the bot token', async () => {
  await sendErrorNotification(bot, 'home', 'boom')

  assert.equal(fetchMock.mock.callCount(), 1)
  const [url, init] = fetchMock.mock.calls[0].arguments as [
    string,
    { method: string; headers: Record<string, string> },
  ]
  assert.equal(url, 'https://discord.com/api/channels/4242/messages')
  assert.equal(init.method, 'POST')
  assert.equal(init.headers.Authorization, 'Bot SECRET_BOT_TOKEN')
  assert.deepEqual(sentEmbed(0), {
    title: 'Error (home)',
    description: 'boom',
    color: 0xff_00_00,
  })
})

test('without a discord configuration no request is made and a warning is logged', async () => {
  await sendErrorNotification(undefined, 'home', 'boom')

  assert.equal(fetchMock.mock.callCount(), 0)
  assert.deepEqual(warnings, [
    '[home] Discord is not configured; skipping error notification',
  ])
})

test('a rejected delivery is logged without credentials and does not throw', async () => {
  useFetch(() => jsonResponse(500, { message: 'server error' }))
  await sendErrorNotification(bot, 'home', 'boom')
  useFetch(() => Promise.reject(new Error('network down')))
  await sendErrorNotification(webhook, 'home', 'boom')

  assert.deepEqual(errors, [
    '[home] failed to send Discord notification: Discord API returned 500: {"message":"server error"}',
    '[home] failed to send Discord notification: network down',
  ])
})

test('a hung request times out after 15 seconds and does not throw', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  useFetch(() => new Promise(() => {}))

  const sending = sendErrorNotification(webhook, 'home', 'boom')
  mock.timers.tick(15_000)
  await sending

  assert.deepEqual(errors, [
    '[home] failed to send Discord notification: timed out after 15s',
  ])
})

test('warning notifications post an orange embed titled Warning via webhook and bot', async () => {
  await sendWarningNotification(webhook, 'home', 'stale')
  await sendWarningNotification(bot, 'home', 'stale')

  assert.equal(fetchMock.mock.callCount(), 2)
  const expected = {
    title: 'Warning (home)',
    description: 'stale',
    color: 0xff_a5_00,
  }
  assert.deepEqual(sentEmbed(0), expected)
  assert.deepEqual(sentEmbed(1), expected)
})

test('a warning without a discord configuration is skipped with a warning log', async () => {
  await sendWarningNotification(undefined, 'home', 'stale')

  assert.equal(fetchMock.mock.callCount(), 0)
  assert.deepEqual(warnings, [
    '[home] Discord is not configured; skipping warning notification',
  ])
})

test('a rejected warning delivery is logged and does not throw', async () => {
  useFetch(() => Promise.reject(new Error('network down')))
  await sendWarningNotification(webhook, 'home', 'stale')

  assert.deepEqual(errors, [
    '[home] failed to send Discord notification: network down',
  ])
})

test('a hung warning request times out after 15 seconds and does not throw', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  useFetch(() => new Promise(() => {}))

  const sending = sendWarningNotification(webhook, 'home', 'stale')
  mock.timers.tick(15_000)
  await sending

  assert.deepEqual(errors, [
    '[home] failed to send Discord notification: timed out after 15s',
  ])
})
