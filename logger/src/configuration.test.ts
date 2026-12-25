import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeConfig } from './configuration'

const database = {
  host: 'mariadb',
  port: 3306,
  username: 'u',
  password: 'p',
  database: 'd',
  type: 'mysql',
}

test('legacy format becomes one account and legacyDeviceId', () => {
  const c = normalizeConfig({
    token: 'DUMMY_TOKEN',
    deviceId: 'DEV1',
    db: database,
  })
  assert.equal(c.accounts.length, 1)
  assert.equal(c.accounts[0].name, 'default')
  assert.deepEqual(c.accounts[0].devices, ['DEV1'])
  assert.equal(c.accounts[0].intervalSeconds, 60)
  assert.equal(c.legacyDeviceId, 'DEV1')
})

test('accounts array is normalized with defaults', () => {
  const c = normalizeConfig({
    accounts: [
      { name: 'home', token: 'T1' },
      { name: 'green', token: 'T2', secret: 'S2', intervalSeconds: 90 },
    ],
    legacyDeviceId: 'DEV1',
    db: database,
  })
  assert.equal(c.accounts.length, 2)
  assert.equal(c.accounts[0].devices, undefined)
  assert.deepEqual(c.accounts[0].excludeDevices, [])
  assert.equal(c.accounts[1].secret, 'S2')
  assert.equal(c.accounts[1].intervalSeconds, 90)
  assert.equal(c.legacyDeviceId, 'DEV1')
})

test('accounts wins over legacy token with a warning', () => {
  const c = normalizeConfig({
    accounts: [{ name: 'a', token: 'T' }],
    token: 'OLD',
    deviceId: 'X',
    db: database,
  })
  assert.equal(c.accounts[0].token, 'T')
  assert.equal(c.warnings.length, 1)
})

test('invalid configs are rejected with a specific message and no token', () => {
  const token = 'SECRET_TOKEN_VALUE'
  const valid = { name: 'a', token }
  const withAccount = (extra: object) => ({
    accounts: [{ ...valid, ...extra }],
    db: database,
  })
  const cases: [unknown, string][] = [
    [null, 'config must be an object'],
    [{ accounts: [valid] }, 'config.db is required'],
    [{ db: database }, 'config.accounts or config.token is required'],
    [
      { token, db: database },
      'config.deviceId is required in the legacy format',
    ],
    [
      { accounts: [], db: database },
      'config.accounts must be a non-empty array',
    ],
    [{ accounts: [token], db: database }, 'accounts[0] must be an object'],
    [withAccount({ name: '' }), 'accounts[0].name is required'],
    [
      withAccount({ token: undefined }),
      'accounts[0].token is required (account: a)',
    ],
    [
      withAccount({ secret: '' }),
      'accounts[0].secret must be a non-empty string if specified',
    ],
    [
      withAccount({ intervalSeconds: 0 }),
      'accounts[0].intervalSeconds must be a positive number',
    ],
    [
      withAccount({ devices: [1] }),
      'accounts[0].devices must be an array of non-empty strings',
    ],
    [
      withAccount({ excludeDevices: 'x' }),
      'accounts[0].excludeDevices must be an array of non-empty strings',
    ],
    [
      { accounts: [valid], legacyDeviceId: '', db: database },
      'config.legacyDeviceId must be a non-empty string',
    ],
    [{ accounts: [valid, valid], db: database }, 'duplicate account name: a'],
  ]
  for (const [raw, message] of cases) {
    assert.ok(!message.includes(token))
    assert.throws(() => normalizeConfig(raw), { message })
  }
})

const accounts = [{ name: 'a', token: 'T' }]

test('discord is undefined when not configured', () => {
  assert.equal(normalizeConfig({ accounts, db: database }).discord, undefined)
})

test('discord accepts a webhook or a bot configuration', () => {
  assert.deepEqual(
    normalizeConfig({
      accounts,
      db: database,
      discord: { webhookUrl: 'https://example.invalid/hook' },
    }).discord,
    { webhookUrl: 'https://example.invalid/hook' }
  )
  assert.deepEqual(
    normalizeConfig({
      accounts,
      db: database,
      discord: { token: 'BOT_TOKEN', channelId: '123' },
    }).discord,
    { token: 'BOT_TOKEN', channelId: '123' }
  )
})

test('invalid discord sections are rejected without leaking credentials', () => {
  const secret = 'SECRET_DISCORD_VALUE'
  const notObject = 'config.discord must be an object'
  const neither =
    'config.discord must specify webhookUrl, or token and channelId'
  const both =
    'config.discord must specify either webhookUrl or token and channelId, not both'
  const webhook = 'config.discord.webhookUrl must be a non-empty string'
  const bot =
    'config.discord.token and config.discord.channelId must both be non-empty strings'
  const cases: [unknown, string][] = [
    [null, notObject],
    [[], notObject],
    ['x', notObject],
    [{}, neither],
    [{ webhookUrl: '' }, webhook],
    [{ webhookUrl: 1 }, webhook],
    [{ token: secret }, bot],
    [{ channelId: secret }, bot],
    [{ token: secret, channelId: '' }, bot],
    [{ token: '', channelId: secret }, bot],
    [{ token: secret, channelId: 1 }, bot],
    [{ webhookUrl: secret, token: secret, channelId: secret }, both],
    [{ webhookUrl: secret, token: secret }, both],
  ]
  for (const [discord, message] of cases) {
    assert.throws(() => normalizeConfig({ accounts, db: database, discord }), {
      message,
    })
  }
})
