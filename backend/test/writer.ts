import { buildApp } from '../src/app.ts'
const app = buildApp({ config: { devicesEnabled: true, dbPath: process.argv[2], logLevel: 'silent' }, loops: false })
const url = await app.listen({ host: '127.0.0.1', port: 0 })
process.send!(url)
process.on('message', () => {
  app.store.db.function('crash', () => { process.kill(process.pid, 'SIGKILL'); return 0 })
  app.store.db.exec('create temp trigger interrupt_batch after insert on events begin select crash(); end')
  process.send!('armed')
})
