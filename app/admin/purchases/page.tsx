'use client'

import { useEffect, useState } from 'react'
import { COLORS, NETWORK_COLORS } from '@/lib/constants/colors'
import { adminApi, type AdminOrder as Transaction, type OrderStatus } from '@/lib/utils/adminApi'

type TabFilter   = OrderStatus
const PAGE_SIZE = 50

const STATUS_STYLE: Record<OrderStatus, { bg: string; color: string }> = {
  placed:     { bg: '#3b82f615', color: '#3b82f6' },
  processing: { bg: '#f5c40018', color: '#f5c400' },
  delivered:  { bg: '#22c55e18', color: '#22c55e' },
  rejected:   { bg: '#ef444418', color: '#ef4444' },
  refunded:   { bg: '#ef444418', color: '#ef4444' },
}

function OrderBadge({ status }: { status: OrderStatus }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.placed
  return (
    <span style={{ padding: '3px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, textTransform: 'capitalize', background: s.bg, color: s.color }}>
      {status}
    </span>
  )
}

function NetworkBadge({ network }: { network: string }) {
  const c = (NETWORK_COLORS as any)[network] ?? { bg: '#ffffff10', text: '#fff' }
  return (
    <span style={{ padding: '3px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 700, background: c.bg, color: c.text }}>
      {network}
    </span>
  )
}

function formatDate(iso: string) {
  const d = new Date(iso)
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function refundStatus(tx: Transaction, refund: Transaction['order_refunds'][number] | undefined) {
  if (!refund) return 'Refund record unavailable; contact support'
  if (refund.settlement_status === 'credited') {
    const label = refund.resolution_action === 'already_credited' ? 'Previously credited' : 'Wallet credited'
    return `${label} GH₵${Number(refund.amount).toFixed(2)}`
  }
  if (Date.parse(tx.created_at) < Date.parse('2026-11-20T00:00:00Z')) {
    return 'Outside refund period (before 20 Nov 2026)'
  }
  const reason: Record<string, string> = {
    legacy_full_refund: 'Older refund needs admin completion',
    insufficient_parent_balance: 'Parent wallet balance too low',
    missing_provider_amount: 'Provider refund amount needs verification',
    invalid_price_snapshot: 'Purchase pricing needs review',
  }
  const detail = reason[refund.review_reason ?? ''] ?? 'Seller wallet credit needs review'
  const credited = Number(refund.credited_amount)
  return credited > 0 ? `${detail} · GH₵${credited.toFixed(2)} already credited` : detail
}

function gbValue(dataSize: string | undefined): number {
  if (!dataSize) return 0
  return parseFloat(dataSize) || 0
}

/**
 * Normalise any Ghanaian phone number to 0XXXXXXXXX (10 digits, no spaces).
 *   +233 54 23 54432  → 0542354432
 *   233542354432      → 0542354432
 *   054 23 544 32     → 0542354432
 */
function normalisePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('233')) return '0' + digits.slice(3)
  if (digits.startsWith('0'))   return digits
  return '0' + digits
}

function buildExportText(rows: Transaction[]): string {
  const groups: Record<string, Transaction[]> = {}
  for (const tx of rows) {
    const net = tx.data_packages?.network ?? 'Unknown'
    if (!groups[net]) groups[net] = []
    groups[net].push(tx)
  }
  return Object.entries(groups)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([network, txs]) => {
      const lines = txs.map(tx => `${normalisePhone(tx.phone_number)} ${gbValue(tx.data_packages?.data_size)}`).join('\n')
      return `=== ${network} ===\n${lines}`
    })
    .join('\n\n')
}

/** Flat "PHONE GB" lines — ready to paste into PurchaseTab's textarea */
function buildPasteText(rows: Transaction[]): string {
  return rows
    .map(tx => `${normalisePhone(tx.phone_number)} ${gbValue(tx.data_packages?.data_size)}`)
    .join('\n')
}

function downloadText(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/plain' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}

export default function PurchasesPage() {
  const [tab,           setTab]           = useState<TabFilter>('placed')
  const [transactions,  setTransactions]  = useState<Transaction[]>([])
  const [loading,       setLoading]       = useState(true)
  const [acting,        setActing]        = useState(false)
  const [search,        setSearch]        = useState('')
  const [query,         setQuery]         = useState('')
  const [page,          setPage]          = useState(1)
  const [total,         setTotal]         = useState(0)
  const [refresh,       setRefresh]       = useState(0)
  const [toast,         setToast]         = useState<{ msg: string; ok: boolean } | null>(null)
  const [exportedPaste, setExportedPaste] = useState<string | null>(null)
  const [review,        setReview]        = useState<{ tx: Transaction; refund: Transaction['order_refunds'][number] } | null>(null)
  const [reviewQuote,   setReviewQuote]   = useState<{ total: number; alreadyCredited: number; remaining: number; parentRemaining: number } | null>(null)

  const showToast = (msg: string, ok = true) => {
    setToast({ msg, ok })
    setTimeout(() => setToast(null), 3500)
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1)
      setQuery(search.trim())
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let active = true
    setLoading(true)
    adminApi.getTransactions(tab, page, PAGE_SIZE, query).then(({ data, total: count }) => {
      if (!active) return
      const lastPage = Math.max(1, Math.ceil(count / PAGE_SIZE))
      if (page > lastPage) {
        setPage(lastPage)
        return
      }
      setTransactions(data)
      setTotal(count)
      setLoading(false)
    }).catch((err: unknown) => {
      if (!active) return
      setTransactions([])
      setTotal(0)
      setLoading(false)
      showToast(err instanceof Error ? err.message : 'Could not load orders', false)
    })
    return () => { active = false }
  }, [tab, page, query, refresh])

  const protectedOrders = transactions.some(tx =>
    tx.fulfillment_dispatch && tx.fulfillment_dispatch !== 'sent')
  const busy = acting || loading || search.trim() !== query
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const openReview = async (tx: Transaction, refund: Transaction['order_refunds'][number]) => {
    if (acting) return
    setActing(true)
    try {
      const { data } = await adminApi.refundQuote(tx.id, refund.id)
      setReviewQuote(data)
      setReview({ tx, refund })
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Could not calculate the refund.', false)
    } finally {
      setActing(false)
    }
  }

  const resolveReview = async () => {
    if (!review || !reviewQuote || acting) return
    const { remaining, parentRemaining } = reviewQuote
    if (!Number.isFinite(remaining) || remaining < 0 || !Number.isFinite(parentRemaining)
      || parentRemaining < 0) {
      showToast('The refund amounts are invalid. Refresh and request a new quote.', false)
      return
    }
    setActing(true)
    try {
      const { message } = await adminApi.resolveRefund(review.tx.id, review.refund.id, {
        remaining, parentRemaining,
      })
      setReview(null)
      setLoading(true)
      setRefresh(value => value + 1)
      showToast(message)
    } catch (error: unknown) {
      showToast(error instanceof Error ? `${error.message} Refresh and check the order before retrying.` : 'Could not confirm the resolution. Refresh and check the order.', false)
    } finally {
      setActing(false)
    }
  }

  const sendOrder = async (tx: Transaction) => {
    if (busy) return
    if (!window.confirm(`Send this order to Mhany for ${tx.phone_number}?\n\nConfirm it has not already been submitted. If the network is held, it will remain queued.`)) return
    setActing(true)
    try {
      const { message } = await adminApi.sendOrder(tx.id)
      showToast(message)
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : 'Could not confirm submission. Check Mhany before retrying.', false)
    } finally {
      setLoading(true)
      setRefresh(value => value + 1)
      setActing(false)
    }
  }

  const handleExportAndProcess = async () => {
    if (busy || !transactions.length || protectedOrders) return
    setActing(true)
    try {
      // 1. Download grouped export file
      downloadText(buildExportText(transactions), `orders-placed-${new Date().toISOString().slice(0, 10)}.txt`)
      // 2. Build paste-ready text and show it in the copy box
      setExportedPaste(buildPasteText(transactions))
      // 3. Move all to processing
      const ids = transactions.map(tx => tx.id)
      await adminApi.bulkUpdateStatus(ids, 'processing')
      showToast(`Exported ${ids.length} orders and moved to Processing`)
      setLoading(true)
      setRefresh(value => value + 1)
    } catch (err: any) {
      showToast(err.message, false)
    } finally {
      setActing(false)
    }
  }

  const handleMarkAllDelivered = async () => {
    if (busy || !transactions.length) return
    setActing(true)
    try {
      const ids = transactions.map(tx => tx.id)
      await adminApi.bulkUpdateStatus(ids, 'delivered')
      showToast(`${ids.length} orders marked as Delivered`)
      setLoading(true)
      setRefresh(value => value + 1)
    } catch (err: any) {
      showToast(err.message, false)
    } finally {
      setActing(false)
    }
  }

  const TABS: { key: TabFilter; label: string }[] = [
    { key: 'placed',     label: 'Placed'     },
    { key: 'processing', label: 'Processing' },
    { key: 'delivered',  label: 'Delivered'  },
    { key: 'rejected',   label: 'Rejected'   },
    { key: 'refunded',   label: 'Refunded'   },
  ]

  const ActionButton = () => {
    if (tab === 'placed') {
      const disabled = busy || transactions.length === 0 || protectedOrders
      return (
        <button onClick={handleExportAndProcess} disabled={disabled} style={{
          padding: '10px 18px', borderRadius: '8px', border: 'none',
          background: disabled ? COLORS.surface : COLORS.blue,
          color: disabled ? COLORS.muted : COLORS.white,
          fontSize: '13px', fontWeight: 600,
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}>
          {acting ? 'Exporting...' : `Export & Mark Processing — This Page (${transactions.length})`}
        </button>
      )
    }
    if (tab === 'processing') {
      const disabled = busy || transactions.length === 0
      return (
        <button onClick={handleMarkAllDelivered} disabled={disabled} style={{
          padding: '10px 18px', borderRadius: '8px', border: 'none',
          background: disabled ? COLORS.surface : '#22c55e',
          color: disabled ? COLORS.muted : '#0f1013',
          fontSize: '13px', fontWeight: 700,
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}>
          {acting ? 'Updating...' : `✓ Mark This Page Delivered (${transactions.length})`}
        </button>
      )
    }
    return null
  }

  return (
    <div style={{ padding: 'clamp(20px, 4vw, 32px) clamp(16px, 3vw, 24px)', maxWidth: '1200px', margin: '0 auto' }}>

      {toast && (
        <div style={{
          position: 'fixed', top: '20px', right: '20px', zIndex: 9999,
          padding: '12px 20px', borderRadius: '10px',
          background: toast.ok ? '#22c55e18' : `${COLORS.red}18`,
          border: `1px solid ${toast.ok ? '#22c55e40' : `${COLORS.red}40`}`,
          color: toast.ok ? '#22c55e' : COLORS.red,
          fontSize: '13px', fontWeight: 600,
        }}>
          {toast.msg}
        </div>
      )}

      {review && reviewQuote && (
        <div role="dialog" aria-modal="true" aria-labelledby="refund-review-title" style={{
          position: 'fixed', inset: 0, zIndex: 9000, background: '#000b',
          display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 16,
        }}>
          <div style={{ background: COLORS.surface, border: `1px solid ${COLORS.border}`, borderRadius: 12, padding: 24, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto', color: COLORS.white }}>
            <h2 id="refund-review-title" style={{ fontSize: 20, margin: '0 0 12px' }}>Refund seller</h2>
            <p style={{ color: COLORS.muted, fontSize: 13 }}>
              The amount excludes payment fees and the seller&apos;s profit already credited. Previous recorded refund credits are deducted.
            </p>
            <p style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
              Order: {review.tx.id}<br />
              Mhany order: {review.refund.provider_order_id}<br />
              Seller: {review.tx.sub_agent_id
                ? `${review.tx.sub_agents?.shop_name ?? 'Sub-agent'} (${review.tx.sub_agent_id})${review.tx.sub_agents?.promoted_at ? ' — promoted agent wallet' : ' — sub-agent wallet'}`
                : `${review.tx.agents?.shop_name ?? review.tx.agents?.full_name ?? 'Agent'} (${review.tx.agent_id}) — agent wallet`}
            </p>
            <p style={{ fontSize: 13 }}>
              Previously credited: GH₵{Number(reviewQuote.alreadyCredited).toFixed(2)}<br />
              Seller wallet credit: GH₵{Number(reviewQuote.remaining).toFixed(2)}<br />
              Parent wallet deduction: GH₵{Number(reviewQuote.parentRemaining).toFixed(2)}
            </p>
            <p style={{ color: COLORS.muted, fontSize: 13 }}>
              Confirm Mhany refunded this order and the seller received their original profit.
              Credit the seller&apos;s wallet and deduct any parent margin shown above?
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
              <button type="button" disabled={acting} onClick={resolveReview}>Yes, refund seller</button>
              <button type="button" disabled={acting} onClick={() => setReview(null)}>No, cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '28px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: 'clamp(22px, 4vw, 28px)', fontWeight: 800, color: COLORS.white, marginBottom: '6px' }}>Orders</h1>
          <p style={{ fontSize: '14px', color: COLORS.muted }}>
            {total} {tab} order{total !== 1 ? 's' : ''}{query ? ' matching your search' : ''}
          </p>
        </div>
        <ActionButton />
      </div>

      {/* ── Paste-ready export box ── */}
      {exportedPaste && (
        <div style={{
          marginBottom: '24px', padding: '16px',
          background: '#22c55e0a', border: '1.5px solid #22c55e40', borderRadius: '12px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <p style={{ fontSize: '13px', fontWeight: 700, color: '#22c55e', margin: 0 }}>
                ✅ Ready to paste into Bulk Purchase
              </p>
              <p style={{ fontSize: '11px', color: COLORS.muted, margin: '3px 0 0' }}>
                All numbers normalised to 0XXXXXXXXX · Copy and paste into the Bulk Purchase tab
              </p>
            </div>
            <button
              onClick={() => { navigator.clipboard.writeText(exportedPaste!); showToast('Copied to clipboard!') }}
              style={{
                padding: '8px 16px', borderRadius: '8px', border: 'none',
                background: '#22c55e', color: '#0f1013',
                fontSize: '12px', fontWeight: 700, cursor: 'pointer',
              }}
            >
              Copy All
            </button>
          </div>
          <textarea
            readOnly
            value={exportedPaste}
            rows={Math.min(exportedPaste.split('\n').length + 1, 12)}
            style={{
              width: '100%', boxSizing: 'border-box',
              background: '#0f1013', border: `1px solid ${COLORS.border}`,
              borderRadius: '8px', padding: '10px 12px',
              color: COLORS.white, fontFamily: 'monospace', fontSize: '12px',
              resize: 'vertical', lineHeight: 1.8, outline: 'none',
            }}
          />
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '20px' }}>
        {TABS.map(t => (
          <button key={t.key} disabled={acting} onClick={() => {
            if (t.key === tab) return
            setLoading(true)
            setTab(t.key)
            setPage(1)
            setSearch('')
            setQuery('')
            setExportedPaste(null)
          }} style={{
            padding: '8px 18px', borderRadius: '8px', fontWeight: 600, fontSize: '13px',
            cursor: 'pointer', transition: 'all 0.18s',
            background: tab === t.key ? STATUS_STYLE[t.key].bg : COLORS.surface,
            border: `1.5px solid ${tab === t.key ? STATUS_STYLE[t.key].color : COLORS.border}`,
            color:  tab === t.key ? STATUS_STYLE[t.key].color : COLORS.muted,
          }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div style={{ marginBottom: '16px' }}>
        <input
          type="text"
          placeholder="Search by phone, package or network..."
          value={search}
          disabled={acting}
          maxLength={100}
          onChange={e => { setSearch(e.target.value); setExportedPaste(null) }}
          style={{
            width: '100%', padding: '10px 14px', boxSizing: 'border-box',
            background: COLORS.surface, border: `1px solid ${COLORS.border}`,
            borderRadius: '8px', color: COLORS.white, fontSize: '14px', outline: 'none',
          }}
        />
      </div>

      {/* Table */}
      <div style={{ background: COLORS.surface, border: `1.5px solid ${COLORS.border}`, borderRadius: '14px', overflow: 'hidden' }}>
        {loading ? (
          <p style={{ color: COLORS.muted, textAlign: 'center', padding: '48px 0' }}>Loading...</p>
        ) : transactions.length === 0 ? (
          <p style={{ color: COLORS.muted, textAlign: 'center', padding: '48px 0' }}>
            {search ? 'No results match your search.' : `No ${tab} orders.`}
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '600px' }}>
              <thead>
                <tr style={{ background: COLORS.bg }}>
                  {['Date & Time', 'Phone', 'Network', 'Package', 'Amount', 'Status', ...(['placed', 'refunded'].includes(tab) ? ['Action'] : [])].map(h => (
                    <th key={h} style={{
                      padding: '10px 14px', textAlign: h === 'Action' ? 'right' : 'left', fontSize: '11px', fontWeight: 700,
                      color: COLORS.muted, textTransform: 'uppercase', letterSpacing: '0.06em',
                      whiteSpace: 'nowrap', borderBottom: `1px solid ${COLORS.border}`,
                      ...(h === 'Action' ? { position: 'sticky', right: 0, background: COLORS.bg, zIndex: 1 } : {}),
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx, i) => {
                  const currentRefund = tx.order_refunds?.find(refund => refund.state === 'refunded' && refund.provider_order_id === tx.mhany_order_id)
                  const eligible = Date.parse(tx.created_at) >= Date.parse('2026-11-20T00:00:00Z') && (tx.sub_agent_id || tx.agent_id)
                  const sendBlocked = !!tx.mhany_order_id || ['sending', 'sent', 'uncertain'].includes(tx.fulfillment_dispatch ?? '')
                  return (
                  <tr key={tx.id}
                    style={{ background: i % 2 === 0 ? 'transparent' : `${COLORS.border}18`, transition: 'background 0.15s' }}
                    onMouseEnter={e => (e.currentTarget.style.background = `${COLORS.blue}10`)}
                    onMouseLeave={e => (e.currentTarget.style.background = i % 2 === 0 ? 'transparent' : `${COLORS.border}18`)}
                  >
                    <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}`, whiteSpace: 'nowrap' }}>
                      <span style={{ fontSize: '13px', color: COLORS.white }}>{formatDate(tx.created_at)}</span>
                    </td>
                    <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}` }}>
                      <span style={{ fontSize: '13px', color: COLORS.white, fontFamily: 'monospace' }}>
                        {normalisePhone(tx.phone_number)}
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}` }}>
                      <NetworkBadge network={tx.data_packages?.network ?? '—'} />
                    </td>
                    <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}` }}>
                      <div style={{ fontSize: '13px', color: COLORS.white }}>{tx.data_packages?.name ?? '—'}</div>
                      <div style={{ fontSize: '11px', color: COLORS.muted, marginTop: '2px' }}>{tx.data_packages?.data_size}</div>
                    </td>
                    <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}`, whiteSpace: 'nowrap' }}>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: COLORS.white }}>GH₵ {(tx.total_paid ?? 0).toFixed(2)}</span>
                    </td>
                    <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}` }}>
                      <OrderBadge status={tx.order_status} />
                      {tx.order_status === 'refunded' && (
                        <div style={{ color: COLORS.muted, fontSize: 11, marginTop: 4 }}>
                          {refundStatus(tx, currentRefund)}
                        </div>
                      )}
                      {tx.order_refunds?.filter(refund => refund.resolved_at).map(refund => (
                        <div key={refund.id} style={{ color: COLORS.muted, fontSize: 11, marginTop: 4, overflowWrap: 'anywhere' }}>
                          Reviewed by {refund.resolved_by} on {formatDate(refund.resolved_at!)}: {refund.resolution_note}
                        </div>
                      ))}
                      {tx.order_refunds?.filter(refund => refund.reprocess_note).map((refund, index) => (
                        <div key={index} style={{ color: COLORS.yellow, fontSize: 11, marginTop: 4 }}>
                          {refund.reprocess_note}
                          {refund.actual_reprocess_price != null && ` (provider quote GH₵${Number(refund.reprocess_provider_price).toFixed(2)}, provider charge GH₵${Number(refund.actual_reprocess_price).toFixed(2)})`}
                        </div>
                      ))}
                      {tx.fulfillment_dispatch && tx.fulfillment_dispatch !== 'sent' && (
                        <div style={{ color: COLORS.yellow, fontSize: 11, marginTop: 4 }}>
                          {tx.fulfillment_dispatch === 'held' ? 'Held for release' : `Fulfillment: ${tx.fulfillment_dispatch}`}
                        </div>
                      )}
                    </td>
                    {(tab === 'placed' || tab === 'refunded') && (
                      <td style={{ padding: '12px 14px', borderBottom: `1px solid ${COLORS.border}`, textAlign: 'right', position: 'sticky', right: 0, background: COLORS.surface }}>
                        {tab === 'placed' && (
                          <button type="button" disabled={busy || sendBlocked}
                            onClick={() => sendOrder(tx)} title={sendBlocked ? 'Check Mhany before taking action' : undefined}
                            style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${COLORS.blue}`,
                              background: `${COLORS.blue}18`, color: COLORS.blueLight, fontSize: 12, fontWeight: 700,
                              cursor: busy || sendBlocked ? 'not-allowed' : 'pointer', opacity: busy || sendBlocked ? 0.5 : 1, whiteSpace: 'nowrap' }}>
                            Send to Mhany
                          </button>
                        )}
                        {tab === 'refunded' && eligible && currentRefund?.settlement_status === 'review' && (
                          <button type="button" disabled={busy} onClick={() => openReview(tx, currentRefund)} style={{
                            padding: '8px 12px', borderRadius: 8, border: `1px solid ${COLORS.blue}`,
                            background: `${COLORS.blue}18`, color: COLORS.blueLight, fontSize: 12, fontWeight: 700,
                            cursor: busy ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                          }}>
                            Refund seller
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginTop: '16px', color: COLORS.muted, fontSize: '13px' }}>
        <span>Page {page} of {pageCount} · {transactions.length} shown</span>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button disabled={busy || page <= 1} onClick={() => { setLoading(true); setPage(value => value - 1); setExportedPaste(null) }}>Previous</button>
          <button disabled={busy || page >= pageCount} onClick={() => { setLoading(true); setPage(value => value + 1); setExportedPaste(null) }}>Next</button>
        </div>
      </div>
    </div>
  )
}