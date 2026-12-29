import { contract, Networks } from '@stellar/stellar-sdk'
import { getNetwork, requestAccess, signTransaction } from '@stellar/freighter-api'

export const CONTRACT_ID = 'CDLPTYCOKENAEYNMBTQZ3NWKU7MR7NJQ2HS53RKKPIPWSQHNOY3CAAWQ'
export const TOKEN_ID = 'CDLP44WOYUMLRTQAWJ3RIUAIJUVSHY5R6AVIOTC3XTA5XJLZR47TDNNW'
const RPC_URL = 'https://soroban-testnet.stellar.org'
export const UNIT = 10_000_000n // 7 decimals

export type Terms = {
  seller: string; buyer: string; token: string; total_units: bigint; price: bigint
  down_payment: bigint; installment: bigint; interval: bigint; grace: bigint
}
export type Deal = {
  terms: Terms; status: { tag: string }; paid: bigint
  units_released: bigint; start: bigint; next_due: bigint
}

export async function connect(): Promise<string> {
  const access = await requestAccess()
  if (access.error || !access.address) throw new Error('Freighter is not available or access was refused.')
  const net = await getNetwork()
  if (net.networkPassphrase !== Networks.TESTNET) throw new Error('Switch Freighter to Testnet.')
  return access.address
}

function client(publicKey?: string) {
  return contract.Client.from({
    contractId: CONTRACT_ID,
    rpcUrl: RPC_URL,
    networkPassphrase: Networks.TESTNET,
    publicKey,
    signTransaction,
  })
}

const ERRORS = ['', 'Deal not found', 'Invalid terms', 'Not allowed in this status', 'Invalid amount', 'Not overdue yet']

function explain(e: unknown): Error {
  const text = e instanceof Error ? e.message : String(e)
  const code = text.match(/Error\(Contract, #(\d+)\)/)
  return new Error((code && ERRORS[Number(code[1])]) || text)
}

// Contract methods are generated at runtime from the on-chain spec.
async function build(method: string, args: object, publicKey?: string) {
  const c = (await client(publicKey)) as any
  return c[method](args)
}

export async function getDeal(id: bigint): Promise<Deal> {
  try {
    const tx = await build('get_deal', { id })
    return tx.result.unwrap()
  } catch (e) {
    throw explain(e)
  }
}

/** Simulates, asks Freighter to sign, submits, and returns the result. */
export async function send(method: string, args: object, publicKey: string) {
  try {
    const tx = await build(method, args, publicKey)
    if (tx.result?.isErr?.()) throw new Error(tx.result.unwrapErr().message)
    const sent = await tx.signAndSend()
    return { value: sent.result?.unwrap?.(), hash: sent.sendTransactionResponse?.hash as string }
  } catch (e) {
    throw explain(e)
  }
}
