import { useState } from 'react'
import { CONTRACT_ID, TOKEN_ID, UNIT, connect, getDeal, send, type Deal } from './stellar'

const money = (v: bigint) => (Number(v) / Number(UNIT)).toLocaleString()
const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-5)}`
const explorer = 'https://stellar.expert/explorer/testnet'
const input = 'w-full rounded border border-slate-300 px-3 py-2'
const button = 'rounded bg-emerald-700 px-4 py-2 text-white disabled:opacity-40'
const card = 'rounded-xl border border-slate-200 bg-white p-5 space-y-3'

export default function App() {
  const [me, setMe] = useState('')
  const [id, setId] = useState('1')
  const [deal, setDeal] = useState<Deal>()
  const [amount, setAmount] = useState('1000')
  const [buyer, setBuyer] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [hash, setHash] = useState('')

  async function run(task: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try {
      await task()
    } catch (e) {
      setMessage((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const load = (dealId = id) => run(async () => {
    setDeal(undefined)
    setDeal(await getDeal(BigInt(dealId)))
  })

  const act = (method: string, extra: object = {}) => run(async () => {
    setHash('')
    const res = await send(method, { id: BigInt(id), ...extra }, me)
    setHash(res.hash)
    setDeal(await getDeal(BigInt(id)))
  })

  const create = () => run(async () => {
    setHash('')
    const terms = {
      seller: me, buyer: buyer.trim(), token: TOKEN_ID, total_units: 6000n,
      price: 12000n * UNIT, down_payment: 2000n * UNIT, installment: 1000n * UNIT,
      interval: 600n, grace: 120n,
    }
    const res = await send('create_deal', { terms }, me)
    setHash(res.hash)
    setId(String(res.value))
    setDeal(await getDeal(res.value))
    setMessage(`Deal ${res.value} created. Now switch to the buyer account and reconnect.`)
  })

  const status = deal?.status.tag
  const isBuyer = !!deal && me === deal.terms.buyer
  const isSeller = !!deal && me === deal.terms.seller
  // Ownership in percent: one unit is 0.01% of the company.
  const stake = deal ? Number(deal.units_released) / 100 : 0
  const overdue = status === 'Active' && Date.now() / 1000 > Number(deal!.next_due + deal!.terms.grace)

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900">
      <div className="mx-auto max-w-xl space-y-4">
        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Handover</h1>
            <p className="text-sm text-slate-500">Staged business buyouts on Stellar testnet</p>
          </div>
          <button className={button} disabled={busy} onClick={() => run(async () => setMe(await connect()))}>
            {me ? short(me) : 'Connect Freighter'}
          </button>
        </header>

        <section className={card}>
          <label className="block text-sm font-medium">Deal number</label>
          <div className="flex gap-2">
            <input className={input} inputMode="numeric" value={id}
              onChange={(e) => { setId(e.target.value.replace(/\D/g, '')); setDeal(undefined) }} />
            <button className={button} disabled={busy || !id} onClick={() => load()}>Load</button>
          </div>
        </section>

        {busy && <p className="text-sm">Working…</p>}
        {message && <p className="rounded bg-amber-100 p-3 text-sm break-words">{message}</p>}
        {hash && <a className="block text-sm text-emerald-700 underline" href={`${explorer}/tx/${hash}`} target="_blank">View last transaction</a>}

        {deal && (
          <section className={card}>
            <div className="flex justify-between font-semibold">
              <span>Buyer owns {stake}%</span>
              <span>{status}{overdue && ' · overdue'}</span>
            </div>
            <div className="h-3 overflow-hidden rounded bg-slate-200">
              <div className="h-full bg-emerald-600"
                style={{ width: `${(Number(deal.units_released) / Number(deal.terms.total_units)) * 100}%` }} />
            </div>
            <p className="text-sm">
              Paid {money(deal.paid)} of {money(deal.terms.price)} TestUSDC ·{' '}
              {String(deal.units_released)} of {String(deal.terms.total_units)} units
            </p>
            {status === 'Active' && <p className="text-sm">Next payment due {new Date(Number(deal.next_due) * 1000).toLocaleString()}</p>}
            <p className="text-sm text-slate-500">Founder {short(deal.terms.seller)} · Buyer {short(deal.terms.buyer)}</p>

            {isBuyer && status === 'Created' && (
              <button className={button} disabled={busy} onClick={() => act('accept')}>
                Accept and pay {money(deal.terms.down_payment)}
              </button>
            )}
            {isBuyer && status === 'Active' && (
              <div className="flex gap-2">
                <input className={input} type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <button className={button} disabled={busy || !(Number(amount) > 0)}
                  onClick={() => act('pay', { amount: BigInt(Math.round(Number(amount) * Number(UNIT))) })}>
                  Pay
                </button>
              </div>
            )}
            {isSeller && status === 'Active' && (
              <button className={button} disabled={busy || !overdue} onClick={() => act('declare_default')}>Declare default</button>
            )}
            {isSeller && status === 'Created' && (
              <button className={button} disabled={busy} onClick={() => act('cancel')}>Cancel deal</button>
            )}
          </section>
        )}

        {me && (
          <section className={card}>
            <h2 className="font-semibold">New deal (you are the founder)</h2>
            <p className="text-sm text-slate-500">60% stake for 12,000: 2,000 down, then 1,000 every 10 minutes.</p>
            <input className={input} placeholder="Buyer address (G…)" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
            <button className={button} disabled={busy || buyer.trim().length !== 56} onClick={create}>Create deal</button>
          </section>
        )}

        <a className="block text-sm underline" href={`${explorer}/contract/${CONTRACT_ID}`} target="_blank">Contract on Stellar Expert</a>
      </div>
    </main>
  )
}
