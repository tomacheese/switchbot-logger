import { Discord } from '@book000/node-utils'
import { DiscordConfig } from './configuration'

const SEND_TIMEOUT_MS = 15_000

/**
 * Sends an error embed to Discord on a best-effort basis; never throws.
 * The send is bounded by a timeout because the caller awaits it inside the polling loop.
 * @param discord - Delivery settings; when `undefined` the notification is skipped with a warning
 */
export async function sendErrorNotification(
  discord: DiscordConfig | undefined,
  accountName: string,
  description: string
): Promise<void> {
  if (discord === undefined) {
    console.warn(
      `[${accountName}] Discord is not configured; skipping error notification`
    )
    return
  }
  let timer: NodeJS.Timeout | undefined
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('timed out after 15s')),
        SEND_TIMEOUT_MS
      )
    })
    await Promise.race([
      new Discord(discord).sendMessage({
        embeds: [
          {
            title: `Error (${accountName})`,
            description,
            color: 0xff_00_00,
          },
        ],
      }),
      timeout,
    ])
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(
      `[${accountName}] failed to send Discord notification: ${message}`
    )
  } finally {
    clearTimeout(timer)
  }
}
