import yargs from 'yargs'
import { backfillLegacyDeviceId } from './backfill'
import { getConfig, NormalizedConfig } from './configuration'
import { DBHumidity } from './entities/humidity.entity'
import { DBTemperature } from './entities/temperature.entity'
import { AppDataSource } from './mysql'
import { messageOf, runDueAccounts } from './poller'
import { loadValidConfig } from './scheduler'
import { fetchDevices } from './switchbot'

const TICK_MS = 10_000

const argv = yargs.boolean('get-devices').parseSync()

async function saveReading(
  deviceId: string,
  deviceName: string | null,
  temperature: number,
  humidity: number
) {
  await AppDataSource.transaction(async (manager) => {
    await manager.save(
      Object.assign(new DBTemperature(), {
        deviceId,
        deviceName,
        value: temperature,
      })
    )
    await manager.save(
      Object.assign(new DBHumidity(), { deviceId, deviceName, value: humidity })
    )
  })
}

async function tick(current: NormalizedConfig): Promise<NormalizedConfig> {
  const loaded = loadValidConfig(getConfig, current)
  if (loaded.error) {
    console.error(
      `config.json is invalid; keeping the previous one: ${loaded.error.message}`
    )
  }
  const config = loaded.config
  await runDueAccounts(config, Date.now(), saveReading)
  return config
}

async function printDevices(config: NormalizedConfig) {
  for (const account of config.accounts) {
    console.log(`[${account.name}]`)
    console.log(await fetchDevices(account))
  }
}

async function main() {
  console.log('main()')
  let config = getConfig()
  for (const warning of config.warnings) console.warn(warning)

  if (argv['get-devices']) {
    await printDevices(config)
    return
  }

  console.log('Initializing database...')
  await AppDataSource.initialize()
  console.log('Database initialized')
  await backfillLegacyDeviceId(config.legacyDeviceId)

  for (;;) {
    config = await tick(config)
    await new Promise((resolve) => setTimeout(resolve, TICK_MS))
  }
}

main()
  .catch((error) => {
    console.error(messageOf(error))
    process.exitCode = 1
  })
  .finally(async () => {
    if (AppDataSource.isInitialized) await AppDataSource.destroy()
  })
