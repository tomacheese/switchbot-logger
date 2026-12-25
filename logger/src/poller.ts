import { AccountConfig, DiscordConfig, NormalizedConfig } from './configuration'
import { SwitchBotDevice } from './model/devices'
import { sendErrorNotification, sendWarningNotification } from './notify'
import { AccountState, dueAccounts, pruneState } from './scheduler'
import { observeReading, StaleState } from './stale'
import {
  effectiveInterval,
  extractReading,
  fetchDevices,
  fetchStatus,
  RateLimitError,
  selectDevices,
  TargetDevice,
} from './switchbot'

const DEVICE_LIST_TTL_MS = 3_600_000

export type SaveReading = (
  deviceId: string,
  deviceName: string | null,
  temperature: number,
  humidity: number
) => Promise<void>

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface DeviceListCache {
  list: SwitchBotDevice[]
  fetchedAt: number
}

const states = new Map<string, AccountState>()
const deviceLists = new Map<string, DeviceListCache>()
const summaries = new Map<string, string>()
const staleStates = new Map<string, Map<string, StaleState>>()

function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function staleDescription(
  device: TargetDevice,
  reading: { temperature: number; humidity: number },
  durationMs: number
): string {
  const name = device.deviceName ?? device.deviceId
  return `${name} (${device.deviceId}) has reported the same values for ${formatDuration(durationMs)}: temperature ${reading.temperature} C, humidity ${reading.humidity} %. The SwitchBot cloud may be serving cached values (check the hub connection).`
}

async function notifyError(
  discord: DiscordConfig | undefined,
  account: AccountConfig,
  error: unknown
) {
  await sendErrorNotification(discord, account.name, messageOf(error))
}

async function refreshDeviceList(account: AccountConfig, now: number) {
  const cached = deviceLists.get(account.name)
  if (cached && now - cached.fetchedAt < DEVICE_LIST_TTL_MS) return
  try {
    deviceLists.set(account.name, {
      list: await fetchDevices(account),
      fetchedAt: now,
    })
  } catch (error) {
    if (error instanceof RateLimitError) throw error
    console.error(
      `[${account.name}] failed to refresh device list: ${messageOf(error)}`
    )
  }
}

function logSummary(account: AccountConfig, deviceCount: number) {
  const interval = effectiveInterval(account.intervalSeconds, deviceCount)
  const summary = `${deviceCount} devices, interval ${interval}s (configured ${account.intervalSeconds}s), about ${Math.ceil((86_400 / interval) * deviceCount)} calls/day`
  if (summaries.get(account.name) === summary) return
  summaries.set(account.name, summary)
  console.log(`[${account.name}] ${summary}`)
  if (interval > account.intervalSeconds) {
    console.warn(
      `[${account.name}] intervalSeconds ${account.intervalSeconds} is below the API limit minimum for ${deviceCount} devices; using ${interval}s`
    )
  }
}

async function pollAccount(
  account: AccountConfig,
  now: number,
  discord: DiscordConfig | undefined,
  save: SaveReading
) {
  await refreshDeviceList(account, now)
  const devices = selectDevices(
    deviceLists.get(account.name)?.list ?? null,
    account
  )
  states.set(account.name, { lastRunAt: now, deviceCount: devices.length })
  logSummary(account, devices.length)

  let accountStale = staleStates.get(account.name)
  if (accountStale === undefined) {
    accountStale = new Map()
    staleStates.set(account.name, accountStale)
  }
  const staleDescriptions: string[] = []
  const errors: unknown[] = []
  for (const device of devices) {
    try {
      const reading = extractReading(
        await fetchStatus(account, device.deviceId)
      )
      if (reading === null) {
        console.warn(
          `[${account.name}] ${device.deviceId} has no temperature/humidity; skipped`
        )
        continue
      }
      await save(
        device.deviceId,
        device.deviceName,
        reading.temperature,
        reading.humidity
      )
      const event = observeReading(accountStale, device.deviceId, reading, now)
      if (event?.type === 'stale') {
        staleDescriptions.push(
          staleDescription(device, reading, event.durationMs)
        )
      } else if (event?.type === 'recovered') {
        console.log(
          `[${account.name}] ${device.deviceId} resumed changing values after ${formatDuration(event.durationMs)} of identical readings`
        )
      }
    } catch (error) {
      console.error(
        `[${account.name}] ${device.deviceId} failed: ${messageOf(error)}`
      )
      errors.push(error)
      if (error instanceof RateLimitError) break
    }
  }
  if (errors.length > 0) {
    await notifyError(
      discord,
      account,
      `${errors.length} device(s) failed. first: ${messageOf(errors[0])}`
    )
  }
  for (const description of staleDescriptions) {
    console.warn(`[${account.name}] ${description}`)
    await sendWarningNotification(discord, account.name, description)
  }
}

/**
 * Polls every account that is due at `now`, after dropping the state of removed accounts.
 * Failures are reported per account and never thrown.
 */
export async function runDueAccounts(
  config: NormalizedConfig,
  now: number,
  save: SaveReading
): Promise<void> {
  pruneState(states, config.accounts)
  pruneState(deviceLists, config.accounts)
  pruneState(summaries, config.accounts)
  pruneState(staleStates, config.accounts)

  for (const account of dueAccounts(config.accounts, states, now)) {
    const previous = states.get(account.name)
    states.set(account.name, {
      lastRunAt: now,
      deviceCount: previous?.deviceCount ?? 0,
    })
    try {
      await pollAccount(account, now, config.discord, save)
    } catch (error) {
      console.error(`[${account.name}] ${messageOf(error)}`)
      await notifyError(config.discord, account, error)
    }
  }
}
