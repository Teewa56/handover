import { useState } from 'react'
import { CONTRACT_ID, TOKEN_ID, UNIT, connect, getDeal, send, type Deal } from './stellar'
import './App.css'

const money = (v: bigint) => (Number(v) / Number(UNIT)).toLocaleString()
const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-5)}`
const explorer = 'https://stellar.expert/explorer/testnet'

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
    <main className="app-shell">
      <div className="dashboard">
        <header className="topbar">
          <a className="brand" href="#" aria-label="Handover home">
            <span className="brand-mark">H</span>
            <span>handover</span>
          </a>
          <button className="button button-connect" disabled={busy} onClick={() => run(async () => setMe(await connect()))}>
            <span className={`connection-dot${me ? ' is-connected' : ''}`} />
            {me ? short(me) : 'Connect wallet'}
          </button>
        </header>

        <section className="intro">
          <span className="eyebrow"><span className="eyebrow-dot" /> STELLAR TESTNET</span>
          <h1>Ownership, <span>on your terms.</span></h1>
          <p>Buy or sell a business stake through simple, staged payments.</p>
        </section>

        <section className="panel lookup-panel">
          <div className="lookup-copy">
            <span className="section-label">FIND A DEAL</span>
            <span className="muted-copy">Enter a deal number to view its progress.</span>
          </div>
          <div className="lookup-controls">
            <input className="field" aria-label="Deal number" inputMode="numeric" value={id}
              onChange={(e) => { setId(e.target.value.replace(/\D/g, '')); setDeal(undefined) }} />
            <button className="button button-primary" disabled={busy || !id} onClick={() => load()}>Load deal <span aria-hidden="true">→</span></button>
          </div>
        </section>

        {busy && <p className="notice notice-working" role="status"><span className="spinner" /> Working…</p>}
        {message && <p className="notice notice-message" role="status">{message}</p>}
        {hash && <a className="transaction-link" href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer">View transaction on Stellar Expert <span aria-hidden="true">↗</span></a>}

        {deal && (
          <section className="panel deal-panel">
            <div className="deal-heading">
              <div>
                <span className="section-label">DEAL #{id}</span>
                <h2>Ownership progress</h2>
              </div>
              <span className={`status-badge${overdue ? ' status-overdue' : ''}`}>
                <span className="status-dot" />{overdue ? 'Overdue' : status}
              </span>
            </div>

            <div className="ownership-summary">
              <strong>{stake}<span>%</span></strong>
              <span>of the business transferred</span>
            </div>
            <div className="progress-track" role="progressbar" aria-label="Ownership transferred"
              aria-valuenow={Number(deal.units_released)} aria-valuemin={0} aria-valuemax={Number(deal.terms.total_units)}>
              <div className="progress-fill"
                style={{ width: `${(Number(deal.units_released) / Number(deal.terms.total_units)) * 100}%` }} />
            </div>
            <div className="metrics">
              <div className="metric">
                <span>Paid so far</span>
                <strong>{money(deal.paid)} <small>TestUSDC</small></strong>
              </div>
              <div className="metric">
                <span>Total price</span>
                <strong>{money(deal.terms.price)} <small>TestUSDC</small></strong>
              </div>
              <div className="metric">
                <span>Units transferred</span>
                <strong>{String(deal.units_released)} <small>/ {String(deal.terms.total_units)}</small></strong>
              </div>
            </div>
            <div className="deal-details">
              <div className="party-row">
                <span>Founder <strong>{short(deal.terms.seller)}</strong></span>
                <span>Buyer <strong>{short(deal.terms.buyer)}</strong></span>
              </div>
              {status === 'Active' && (
                <div className={`due-row${overdue ? ' is-overdue' : ''}`}>
                  <span>{overdue ? 'Payment overdue' : 'Next payment due'}</span>
                  <strong>{new Date(Number(deal.next_due) * 1000).toLocaleString()}</strong>
                </div>
              )}
            </div>

            {isBuyer && status === 'Created' && (
              <button className="button button-primary action-button" disabled={busy} onClick={() => act('accept')}>
                Accept deal and pay {money(deal.terms.down_payment)} <span aria-hidden="true">→</span>
              </button>
            )}
            {isBuyer && status === 'Active' && (
              <div className="action-row">
                <label className="payment-field">
                  <span>Payment amount <small>TestUSDC</small></span>
                  <input className="field" type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </label>
                <button className="button button-primary pay-button" disabled={busy || !(Number(amount) > 0)}
                  onClick={() => act('pay', { amount: BigInt(Math.round(Number(amount) * Number(UNIT))) })}>
                  Make payment <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {isSeller && status === 'Active' && (
              <button className="button button-secondary action-button" disabled={busy || !overdue} onClick={() => act('declare_default')}>Declare default</button>
            )}
            {isSeller && status === 'Created' && (
              <button className="button button-secondary action-button" disabled={busy} onClick={() => act('cancel')}>Cancel deal</button>
            )}
          </section>
        )}

        {me && (
          <section className="panel create-panel">
            <div className="create-heading">
              <div>
                <span className="section-label">FOR FOUNDERS</span>
                <h2>Create a deal</h2>
              </div>
              <span className="create-mark" aria-hidden="true">＋</span>
            </div>
            <p>60% stake for 12,000 TestUSDC. 2,000 down, then 1,000 every 10 minutes.</p>
            <label className="buyer-field">
              <span>Buyer wallet address</span>
              <input className="field" placeholder="Starts with G…" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
            </label>
            <button className="button button-primary action-button" disabled={busy || buyer.trim().length !== 56} onClick={create}>Create deal <span aria-hidden="true">→</span></button>
          </section>
        )}

        <footer className="footer">
          <span>Built on Stellar</span>
          <a href={`${explorer}/contract/${CONTRACT_ID}`} target="_blank" rel="noreferrer">View contract <span aria-hidden="true">↗</span></a>
        </footer>
      </div>
    </main>
  )
}
