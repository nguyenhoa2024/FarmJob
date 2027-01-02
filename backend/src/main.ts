import { env } from './config.ts'
import { buildApp } from './app.ts'
const config = env()
const app = buildApp({ config })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
const address = await app.listen({ host: config.host, port: config.port })
process.send?.(address)
