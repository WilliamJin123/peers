// node lib/ago.test.mjs — lib/ago.mjs: how long ago, short, and where one unit turns into the next.
import { ago } from './ago.mjs'

const results = []
const check = (name, got, want) => results.push([name, JSON.stringify(got) === JSON.stringify(want), got, want])
const sec = 1000
const min = 60 * sec
const hour = 60 * min
const day = 24 * hour

check('seconds: zero shows 1s', ago(0), '1s')
check('seconds: a negative time shows 1s', ago(-5 * sec), '1s')
check('seconds: one', ago(sec), '1s')
check('seconds: rounds down under half', ago(1499), '1s')
check('seconds: rounds up from half', ago(1500), '2s')
check('seconds: plain', ago(12 * sec), '12s')
check('seconds to minutes: the last second', ago(59_499), '59s')
check('seconds to minutes: 59.5s is 1m', ago(59_500), '1m')
check('minutes: one', ago(min), '1m')
check('minutes: rounds down under half', ago(89 * sec), '1m')
check('minutes: rounds up from half', ago(90 * sec), '2m')
check('minutes: plain', ago(4 * min), '4m')
check('minutes to hours: the last minute', ago(59 * min + 29 * sec), '59m')
check('minutes to hours: 59m30s is 1h', ago(59 * min + 30 * sec), '1h')
check('hours: one', ago(hour), '1h')
check('hours: rounds down under half', ago(89 * min), '1h')
check('hours: rounds up from half', ago(90 * min), '2h')
check('hours: plain', ago(2 * hour), '2h')
check('hours to days: under a day', ago(23 * hour), '23h')
check('hours to days: 23h30m is 24h', ago(23 * hour + 30 * min), '24h')
check('days: one is shown in hours', ago(day), '24h')
check('days: several stay in hours', ago(3 * day), '72h')

let bad = 0
for (const [name, ok, got, want] of results) {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}
process.exit(bad ? 1 : 0)
