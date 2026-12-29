import { useEffect, useState } from 'react'
import { StrKey } from '@stellar/stellar-sdk'
import { CONTRACT_ID, TOKEN_ID, UNIT, connect, getDeal, send, type Deal } from './stellar'
import './App.css'

const MAX_I128 = (1n << 127n) - 1n
const MAX_U64 = (1n << 64n) - 1n
const amountInput = (v: bigint) => {
  const fraction = (v % UNIT).toString().padStart(7, '0').replace(/0+$/, '')
  return `${v / UNIT}${fraction ? `.${fraction}` : ''}`
}
const money = (v: bigint) => {
  const fraction = (v % UNIT).toString().padStart(7, '0').replace(/0+$/, '')
  return `${(v / UNIT).toLocaleString()}${fraction ? `.${fraction}` : ''}`
}
const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-5)}`
const explorer = 'https://stellar.expert/explorer/testnet'

function parseTokenAmount(value: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{0,7}))?$/.exec(value.trim())
  if (!match) return null
  const result = BigInt(match[1]) * UNIT + BigInt((match[2] ?? '').padEnd(7, '0') || '0')
  return result <= MAX_I128 ? result : null
}

function parseStakeUnits(value: string): bigint | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const units = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0')
  return units > 0n && units <= 10_000n ? units : null
}

function parseMinutes(value: string, allowZero = false): bigint | null {
  if (!/^\d+$/.test(value)) return null
  const minutes = BigInt(value)
  if (!allowZero && minutes === 0n) return null
  const seconds = minutes * 60n
  return seconds <= MAX_U64 ? seconds : null
}

function formatDuration(seconds: bigint) {
  return seconds % 60n === 0n ? `${seconds / 60n} min` : `${seconds} sec`
}

function dealUrl(id: string) {
  const url = new URL(window.location.href)
  url.searchParams.set('deal', id)
  return url.toString()
}

export default function App() {
  const [me, setMe] = useState('')
  const [role, setRole] = useState<'founder' | 'buyer' | ''>('')
  const [inviteId] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('deal') ?? ''
    return /^\d+$/.test(value) ? value : ''
  })
  const [id, setId] = useState(inviteId)
  const [deal, setDeal] = useState<Deal>()
  const [amount, setAmount] = useState('')
  const [buyer, setBuyer] = useState('')
  const [stakePercent, setStakePercent] = useState('60')
  const [price, setPrice] = useState('12000')
  const [downPayment, setDownPayment] = useState('2000')
  const [installment, setInstallment] = useState('1000')
  const [intervalMinutes, setIntervalMinutes] = useState('10')
  const [graceMinutes, setGraceMinutes] = useState('2')
  const [busy, setBusy] = useState(!!inviteId)
  const [now, setNow] = useState(0)
  const [message, setMessage] = useState('')
  const [hash, setHash] = useState('')
  const [shareUrl, setShareUrl] = useState('')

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

  useEffect(() => {
    if (!inviteId) return
    let active = true
    getDeal(BigInt(inviteId)).then((loaded) => {
      if (active) {
        setDeal(loaded)
        const remaining = loaded.terms.price - loaded.paid
        setAmount(amountInput(loaded.status.tag === 'Created'
          ? loaded.terms.down_payment
          : loaded.terms.installment < remaining ? loaded.terms.installment : remaining))
      }
    }).catch((e: unknown) => {
      if (active) setMessage((e as Error).message)
    }).finally(() => {
      if (active) setBusy(false)
    })
    return () => { active = false }
  }, [inviteId])

  useEffect(() => {
    if (!deal || deal.status.tag !== 'Active') return
    const deadline = Number(deal.next_due + deal.terms.grace)
    if (now > deadline) return
    const timer = window.setTimeout(
      () => setNow(Date.now() / 1000),
      Math.min(2_147_483_647, Math.max(0, deadline * 1000 - Date.now() + 1)),
    )
    return () => window.clearTimeout(timer)
  }, [deal, now])

  const load = (dealId = id) => {
    const normalized = dealId.trim()
    if (!/^\d+$/.test(normalized)) {
      setMessage('Enter a valid deal number.')
      return
    }
    return run(async () => {
      setDeal(undefined)
      const loaded = await getDeal(BigInt(normalized))
      setDeal(loaded)
      setId(normalized)
      setAmount(amountInput(loaded.status.tag === 'Created'
        ? loaded.terms.down_payment
        : loaded.terms.installment < loaded.terms.price - loaded.paid
          ? loaded.terms.installment
          : loaded.terms.price - loaded.paid))
      window.history.replaceState({}, '', dealUrl(normalized))
    })
  }

  const act = (method: string, extra: object = {}) => run(async () => {
    setHash('')
    const res = await send(method, { id: BigInt(id), ...extra }, me)
    setHash(res.hash)
    const updated = await getDeal(BigInt(id))
    setDeal(updated)
    const remaining = updated.terms.price - updated.paid
    if (remaining > 0n) {
      setAmount(amountInput(updated.terms.installment < remaining ? updated.terms.installment : remaining))
    }
  })

  const units = parseStakeUnits(stakePercent)
  const parsedPrice = parseTokenAmount(price)
  const parsedDownPayment = parseTokenAmount(downPayment)
  const parsedInstallment = parseTokenAmount(installment)
  const parsedInterval = parseMinutes(intervalMinutes)
  const parsedGrace = parseMinutes(graceMinutes, true)
  const buyerAddress = buyer.trim()
  const termsError = !StrKey.isValidEd25519PublicKey(buyerAddress)
    ? 'Enter a valid Stellar public key for the buyer.'
    : buyerAddress === me
      ? 'The buyer wallet must be different from the founder wallet.'
      : !units
        ? 'Stake must be greater than 0% and no more than 100%, with up to 2 decimal places.'
        : parsedPrice === null || parsedPrice === 0n
          ? 'Enter a price greater than 0, with up to 7 decimal places.'
          : parsedDownPayment === null || parsedDownPayment >= parsedPrice
            ? 'Down payment must be 0 or more and less than the total price.'
            : parsedInstallment === null || parsedInstallment === 0n || parsedInstallment > parsedPrice - parsedDownPayment
              ? 'Installment must be greater than 0 and no more than the remaining balance.'
              : parsedInterval === null
                ? 'Payment interval must be a positive whole number of minutes.'
                : parsedGrace === null
                  ? 'Grace period must be a whole number of minutes.'
                  : parsedPrice * units > MAX_I128
                    ? 'The price and stake combination exceeds the contract limit.'
                    : ''

  const parsedAmount = parseTokenAmount(amount)
  const remainingBalance = deal ? deal.terms.price - deal.paid : 0n
  const canPay = parsedAmount !== null && parsedAmount > 0n && parsedAmount <= remainingBalance

  const copyInvite = () => run(async () => {
    if (!shareUrl) throw new Error('Create a deal before copying an invite link.')
    await navigator.clipboard.writeText(shareUrl)
    setMessage('Invite link copied. Share it with the buyer.')
  })

  const create = () => run(async () => {
    if (termsError || !units || parsedPrice === null || parsedDownPayment === null
      || parsedInstallment === null || parsedInterval === null || parsedGrace === null) {
      setMessage(termsError || 'Check the deal terms and try again.')
      return
    }
    setHash('')
    const terms = {
      seller: me, buyer: buyerAddress, token: TOKEN_ID, total_units: units,
      price: parsedPrice, down_payment: parsedDownPayment, installment: parsedInstallment,
      interval: parsedInterval, grace: parsedGrace,
    }
    const res = await send('create_deal', { terms }, me)
    const createdId = String(res.value)
    setId(createdId)
    const inviteUrl = dealUrl(createdId)
    window.history.replaceState({}, '', inviteUrl)
    setShareUrl(inviteUrl)
    setHash(res.hash)
    setDeal(await getDeal(res.value))
    setAmount(amountInput(parsedDownPayment))
    setMessage(`Deal ${createdId} created. Share the invite link with the buyer.`)
  })

  function disconnect() {
    setMe('')
    setRole('')
    setHash('')
  }

  const status = deal?.status.tag
  const isBuyer = !!deal && !!me && role === 'buyer' && me === deal.terms.buyer
  const isSeller = !!deal && !!me && role === 'founder' && me === deal.terms.seller
  // Ownership in percent: one unit is 0.01% of the company.
  const stake = deal ? Number(deal.units_released) / 100 : 0
  const overdue = status === 'Active' && now > Number(deal!.next_due + deal!.terms.grace)
  const tokenName = deal?.terms.token === TOKEN_ID ? 'TestUSDC' : deal ? short(deal.terms.token) : 'TestUSDC'

  return (
    <main className="app-shell">
      <div className="dashboard">
        <header className="topbar">
          <a className="brand" href="#" aria-label="Handover home">
            <span className="brand-mark">H</span>
            <span>handover</span>
          </a>
          {me ? (
            <div className="wallet-actions">
              <span className="wallet-address"><span className="connection-dot is-connected" />{short(me)}</span>
              <button className="button button-disconnect" disabled={busy} onClick={disconnect}>Disconnect</button>
            </div>
          ) : (
            <button className="button button-connect" disabled={busy} onClick={() => run(async () => setMe(await connect()))}>
              <span className="connection-dot" />
              Connect wallet
            </button>
          )}
        </header>

        <section className="intro">
          <span className="eyebrow"><span className="eyebrow-dot" /> STELLAR TESTNET</span>
          <h1>Ownership, <span>on your terms.</span></h1>
          <p>Buy or sell a business stake through simple, staged payments.</p>
        </section>

        {me && (
          <section className="panel join-panel" aria-label="Choose your role">
            <div className="join-copy">
              <span className="section-label">GET STARTED</span>
              <span className="muted-copy">Choose how you want to take part.</span>
            </div>
            <div className="role-options">
              <button className={`role-option${role === 'founder' ? ' is-selected' : ''}`}
                aria-pressed={role === 'founder'} onClick={() => setRole('founder')}>
                <span className="role-icon">F</span>
                <span><strong>Join as founder</strong><small>Create a deal to sell a stake</small></span>
                <span className="role-arrow" aria-hidden="true">→</span>
              </button>
              <button className={`role-option${role === 'buyer' ? ' is-selected' : ''}`}
                aria-pressed={role === 'buyer'} onClick={() => setRole('buyer')}>
                <span className="role-icon">B</span>
                <span><strong>Join as buyer</strong><small>Load a deal and make payments</small></span>
                <span className="role-arrow" aria-hidden="true">→</span>
              </button>
            </div>
          </section>
        )}

        {(!me || role === 'buyer') && <section className="panel lookup-panel">
          <div className="lookup-copy">
            <span className="section-label">{me ? 'JOIN A DEAL' : 'FIND A DEAL'}</span>
            <span className="muted-copy">{me ? 'Open the founder’s invite link or enter its deal number.' : 'Enter a deal number to view its progress.'}</span>
          </div>
          <div className="lookup-controls">
            <input className="field" aria-label="Deal number" inputMode="numeric" placeholder="Deal number" value={id}
              onChange={(e) => {
                setId(e.target.value.replace(/\D/g, ''))
                setDeal(undefined)
                setHash('')
                setShareUrl('')
              }} />
            <button className="button button-primary" disabled={busy || !id} onClick={() => load()}>Load deal <span aria-hidden="true">→</span></button>
          </div>
        </section>}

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
              <span className={`status-badge status-${status?.toLowerCase()}${overdue ? ' status-overdue' : ''}`}>
                <span className="status-dot" />{overdue ? 'Overdue' : status}
              </span>
            </div>

            <div className="ownership-summary">
              <strong>{stake}<span>%</span></strong>
              <span>of the business transferred · {Number(deal.terms.total_units) / 100}% offered</span>
            </div>
            <div className="progress-track" role="progressbar" aria-label="Ownership transferred"
              aria-valuenow={Number(deal.units_released)} aria-valuemin={0} aria-valuemax={Number(deal.terms.total_units)}>
              <div className="progress-fill"
                style={{ width: `${(Number(deal.units_released) / Number(deal.terms.total_units)) * 100}%` }} />
            </div>
            <div className="metrics">
              <div className="metric">
                <span>Paid / total</span>
                <strong>{money(deal.paid)} <small>/ {money(deal.terms.price)} {tokenName}</small></strong>
              </div>
              <div className="metric">
                <span>Remaining</span>
                <strong>{money(remainingBalance)} <small>{tokenName}</small></strong>
              </div>
              <div className="metric">
                <span>Units transferred</span>
                <strong>{String(deal.units_released)} <small>/ {String(deal.terms.total_units)}</small></strong>
              </div>
            </div>
            <div className="deal-details">
              <div className="terms-summary">
                <div><span>Down payment</span><strong>{money(deal.terms.down_payment)} {tokenName}</strong></div>
                <div><span>Installment</span><strong>{money(deal.terms.installment)} {tokenName}</strong></div>
                <div><span>Payment interval</span><strong>Every {formatDuration(deal.terms.interval)}</strong></div>
                <div><span>Grace period</span><strong>{formatDuration(deal.terms.grace)}</strong></div>
              </div>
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
              {status === 'Active' && overdue && (
                <p className="deadline-note">The buyer can still pay until the founder declares default.</p>
              )}
            </div>

            {isBuyer && status === 'Created' && (
              <button className="button button-primary action-button" disabled={busy} onClick={() => act('accept')}>
                Accept deal and pay {money(deal.terms.down_payment)} {tokenName} <span aria-hidden="true">→</span>
              </button>
            )}
            {isBuyer && status === 'Active' && (
              <div className="action-row">
                <label className="payment-field">
                  <span>Payment amount <small>{tokenName} · up to {money(remainingBalance)} remaining</small></span>
                  <input className="field" aria-invalid={amount !== '' && !canPay}
                    type="number" min="0" step="0.0000001" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  {amount !== '' && !canPay && <small className="payment-error">Enter an amount above 0 and within the remaining balance.</small>}
                  <small className="payment-guidance">Partial payments below the installment do not move the due date.</small>
                </label>
                <button className="button button-primary pay-button" disabled={busy || !canPay}
                  onClick={() => parsedAmount !== null && act('pay', { amount: parsedAmount })}>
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
            {me && role === 'buyer' && me !== deal.terms.buyer && ['Created', 'Active'].includes(status ?? '') && (
              <p className="workflow-note">This wallet is not the buyer named in this deal. Connect the buyer wallet to accept it.</p>
            )}
            {me && role === 'founder' && me !== deal.terms.seller && ['Created', 'Active'].includes(status ?? '') && (
              <p className="workflow-note">This wallet is not the founder named in this deal.</p>
            )}
            {!me && ['Created', 'Active'].includes(status ?? '') && (
              <p className="workflow-note">Connect the wallet named in the deal to accept, pay, or manage it.</p>
            )}
            {status === 'Completed' && <p className="workflow-note">This deal is fully paid. All ownership units have been released.</p>}
            {status === 'Cancelled' && <p className="workflow-note">The founder cancelled this deal before it was accepted.</p>}
            {status === 'Defaulted' && <p className="workflow-note">This deal ended after a missed payment. Ownership already released to the buyer is retained.</p>}
          </section>
        )}

        {me && role === 'founder' && (
          <section className="panel create-panel">
            <div className="create-heading">
              <div>
                <span className="section-label">FOR FOUNDERS</span>
                <h2>Create a deal</h2>
              </div>
              <span className="create-mark" aria-hidden="true">＋</span>
            </div>
            <p>Set the stake and payment schedule. All payments use TestUSDC.</p>
            <div className="terms-grid">
              <label className="buyer-field">
                <span>Buyer public key</span>
                <input className="field" autoComplete="off" placeholder="G…" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
              </label>
              <label className="buyer-field">
                <span>Ownership stake (%)</span>
                <input className="field" type="number" min="0.01" max="100" step="0.01" value={stakePercent} onChange={(e) => setStakePercent(e.target.value)} />
              </label>
              <label className="buyer-field">
                <span>Total price <small>TestUSDC</small></span>
                <input className="field" type="number" min="0.0000001" step="0.0000001" value={price} onChange={(e) => setPrice(e.target.value)} />
              </label>
              <label className="buyer-field">
                <span>Down payment <small>TestUSDC</small></span>
                <input className="field" type="number" min="0" step="0.0000001" value={downPayment} onChange={(e) => setDownPayment(e.target.value)} />
              </label>
              <label className="buyer-field">
                <span>Installment <small>TestUSDC</small></span>
                <input className="field" type="number" min="0.0000001" step="0.0000001" value={installment} onChange={(e) => setInstallment(e.target.value)} />
              </label>
              <label className="buyer-field">
                <span>Interval <small>minutes</small></span>
                <input className="field" type="number" min="1" step="1" value={intervalMinutes} onChange={(e) => setIntervalMinutes(e.target.value)} />
              </label>
              <label className="buyer-field">
                <span>Grace period <small>minutes</small></span>
                <input className="field" type="number" min="0" step="1" value={graceMinutes} onChange={(e) => setGraceMinutes(e.target.value)} />
              </label>
            </div>
            {termsError && <p className="form-hint" role="status">{termsError}</p>}
            <button className="button button-primary action-button" disabled={busy || !!termsError} onClick={create}>Create deal <span aria-hidden="true">→</span></button>
            {shareUrl && (
              <div className="share-invite">
                <div>
                  <strong>Buyer invite</strong>
                  <span>Share this link so the buyer can review and accept the deal.</span>
                  <code>{shareUrl}</code>
                </div>
                <button className="button button-secondary" disabled={busy} onClick={copyInvite}>Copy link</button>
              </div>
            )}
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
