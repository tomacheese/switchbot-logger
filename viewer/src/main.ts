import { createApp } from './app'
import { AppDataSource } from './mysql'

async function main() {
  console.log('main()')

  console.log('Initializing database...')
  await AppDataSource.initialize()
  console.log('Database initialized')

  const app = createApp()
  app.listen(80, '0.0.0.0', () => {
    console.log(`Server started.`)
  })
}

;(async () => {
  await main().catch(async (error) => {
    console.error(error)
  })
})()
