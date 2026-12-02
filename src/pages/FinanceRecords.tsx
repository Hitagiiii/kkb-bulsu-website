import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { peso } from '../lib/finance'
import { subtleButtonClass } from '../components/ui'
import PageHeader from '../components/PageHeader'

type Tab = 'merch' | 'attendance'

type MerchOrder = {
  id: string
  item_id: string
  user_id: string | null
  buyer_name: string
  variant: string | null
  quantity: number
  unit_price: number
  amount_paid: number
  claimed_at: string | null
  cancelled_at: string | null
  created_at: string
}

type AttendanceRecord = {
  id: string
  event_id: string
  user_id: string
  method: string
  checked_in_at: string
}

type Lookup = Record<string, string>

function formatDate(value: string) {
  return new Date(value).toLocaleString('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function orderStatus(order: MerchOrder) {
  if (order.cancelled_at) return 'Cancelled'
  const total = order.quantity * order.unit_price
  if (order.claimed_at) return 'Claimed'
  if (order.amount_paid >= total) return 'Paid'
  if (order.amount_paid > 0) return 'Partial'
  return 'Unpaid'
}

function statusClass(status: string) {
  if (status === 'Paid' || status === 'Claimed') return 'text-success-deep'
  if (status === 'Partial') return 'text-accent-700'
  if (status === 'Cancelled') return 'text-error'
  return 'text-muted'
}

function csvCell(value: string | number) {
  return `"${String(value).replaceAll('"', '""')}"`
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export default function FinanceRecords() {
  const { profile } = useAuth()
  const [tab, setTab] = useState<Tab>('merch')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [orders, setOrders] = useState<MerchOrder[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [items, setItems] = useState<Lookup>({})
  const [people, setPeople] = useState<Lookup>({})
  const [events, setEvents] = useState<Lookup>({})

  const load = useCallback(async () => {
    if (profile?.role !== 'treasurer') return
    setLoading(true)

    const [ordersResult, attendanceResult, itemsResult, peopleResult, eventsResult] = await Promise.all([
      supabase.from('merch_orders').select('id,item_id,user_id,buyer_name,variant,quantity,unit_price,amount_paid,claimed_at,cancelled_at,created_at').order('created_at', { ascending: false }),
      supabase.from('event_attendance').select('id,event_id,user_id,method,checked_in_at').order('checked_in_at', { ascending: false }),
      supabase.from('merch_items').select('id,name'),
      supabase.from('profiles').select('id,full_name').eq('approved', true),
      supabase.from('events').select('id,title'),
    ])

    const firstError = ordersResult.error ?? attendanceResult.error ?? itemsResult.error ?? peopleResult.error ?? eventsResult.error
    if (firstError) {
      setError(firstError.message)
      setLoading(false)
      return
    }

    setOrders((ordersResult.data ?? []) as MerchOrder[])
    setAttendance((attendanceResult.data ?? []) as AttendanceRecord[])
    setItems(Object.fromEntries((itemsResult.data ?? []).map((row) => [row.id, row.name])))
    setPeople(Object.fromEntries((peopleResult.data ?? []).map((row) => [row.id, row.full_name])))
    setEvents(Object.fromEntries((eventsResult.data ?? []).map((row) => [row.id, row.title])))
    setError(null)
    setLoading(false)
  }, [profile?.role])

  useEffect(() => {
    void load()
    const channel = supabase
      .channel('finance-records')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'merch_orders' }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_attendance' }, () => void load())
      .subscribe()
    return () => void supabase.removeChannel(channel)
  }, [load])

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return orders
    return orders.filter((order) => {
      const haystack = [
        order.buyer_name,
        people[order.user_id ?? ''],
        items[order.item_id],
        order.variant ?? '',
        orderStatus(order),
      ].join(' ').toLowerCase()
      return haystack.includes(q)
    })
  }, [orders, search, people, items])

  const filteredAttendance = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return attendance
    return attendance.filter((record) => {
      const haystack = [people[record.user_id], events[record.event_id], record.method].join(' ').toLowerCase()
      return haystack.includes(q)
    })
  }, [attendance, search, people, events])

  const merchTotal = orders.reduce((sum, order) => sum + order.quantity * order.unit_price, 0)
  const merchPaid = orders.reduce((sum, order) => sum + order.amount_paid, 0)
  const merchOutstanding = Math.max(0, merchTotal - merchPaid)
  const uniqueAttendees = new Set(attendance.map((row) => row.user_id)).size

  function exportCurrent() {
    if (tab === 'merch') {
      downloadCsv(
        'kkb-finance-merch-orders.csv',
        ['Order ID', 'Buyer', 'Item', 'Variant', 'Qty', 'Unit Price', 'Total', 'Paid', 'Balance', 'Status', 'Created'],
        filteredOrders.map((order) => {
          const total = order.quantity * order.unit_price
          return [order.id, order.buyer_name || people[order.user_id ?? ''] || 'Unknown', items[order.item_id] || 'Unknown item', order.variant || '', order.quantity, order.unit_price, total, order.amount_paid, Math.max(0, total - order.amount_paid), orderStatus(order), formatDate(order.created_at)]
        }),
      )
    } else {
      downloadCsv(
        'kkb-finance-attendance.csv',
        ['Attendance ID', 'Member', 'Event', 'Method', 'Checked In'],
        filteredAttendance.map((record) => [record.id, people[record.user_id] || 'Unknown member', events[record.event_id] || 'Unknown event', record.method, formatDate(record.checked_in_at)]),
      )
    }
  }

  if (profile?.role !== 'treasurer') return null

  return (
    <div className="w-full">
      <Link to="/finance" className="inline-block py-1 text-sm font-medium text-brand-700 hover:underline">
        ← Back to Finance
      </Link>

      <div className="mt-3">
        <PageHeader
          eyebrow="Finance records"
          title="Records workspace"
          subtitle="A spreadsheet-style view of merchandise orders and event attendance. Readable, searchable and kept in sync with the existing records."
          action={
            <button type="button" onClick={exportCurrent} className={subtleButtonClass}>
              Export CSV
            </button>
          }
        />
      </div>

      {error && <p role="alert" className="mt-5 border-l-4 border-brand-700 bg-soft px-3 py-2 text-sm text-brand-700">{error}</p>}

      <div className="mt-6 grid grid-cols-2 border border-border bg-surface sm:grid-cols-4">
        <Metric label="Merch orders" value={orders.length} />
        <Metric label="Merch collected" value={peso(merchPaid)} />
        <Metric label="Outstanding" value={peso(merchOutstanding)} />
        <Metric label="Unique attendees" value={uniqueAttendees} />
      </div>

      <div className="mt-6 flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-h-11 border border-border bg-surface" role="tablist" aria-label="Finance record type">
          <button type="button" role="tab" aria-selected={tab === 'merch'} onClick={() => setTab('merch')} className={'min-h-11 px-4 text-sm font-semibold transition-colors ' + (tab === 'merch' ? 'bg-brand-700 text-white' : 'text-muted hover:bg-surface-sunken hover:text-ink')}>
            Merch orders
          </button>
          <button type="button" role="tab" aria-selected={tab === 'attendance'} onClick={() => setTab('attendance')} className={'min-h-11 border-l border-border px-4 text-sm font-semibold transition-colors ' + (tab === 'attendance' ? 'bg-brand-700 text-white' : 'text-muted hover:bg-surface-sunken hover:text-ink')}>
            Attendance
          </button>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tab === 'merch' ? 'Search orders…' : 'Search members or events…'} className="min-h-11 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink placeholder:text-muted focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-soft sm:w-72" />
          {search && <button type="button" onClick={() => setSearch('')} className={subtleButtonClass}>Clear</button>}
        </div>
      </div>

      {loading ? (
        <p className="mt-6 text-sm text-muted">Loading records…</p>
      ) : tab === 'merch' ? (
        <MerchSheet orders={filteredOrders} items={items} people={people} />
      ) : (
        <AttendanceSheet records={filteredAttendance} people={people} events={events} />
      )}
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="border-r border-border p-3 last:border-r-0 sm:p-4">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">{label}</p>
      <p className="mt-1 text-base font-semibold tabular-nums text-ink sm:text-lg">{value}</p>
    </div>
  )
}

function SheetFrame({ children, count, empty }: { children: React.ReactNode; count: number; empty: string }) {
  return (
    <div className="mt-4 overflow-hidden border border-border bg-surface">
      <div className="flex min-h-10 items-center justify-between border-b border-border bg-surface-sunken px-3 text-xs text-muted">
        <span>{count} record{count === 1 ? '' : 's'}</span>
        <span className="hidden sm:inline">Live records · horizontal scroll on smaller screens</span>
      </div>
      {count === 0 ? <p className="px-4 py-8 text-sm text-muted">{empty}</p> : <div className="overflow-x-auto">{children}</div>}
    </div>
  )
}

function MerchSheet({ orders, items, people }: { orders: MerchOrder[]; items: Lookup; people: Lookup }) {
  return (
    <SheetFrame count={orders.length} empty="No merchandise orders match your search.">
      <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-border bg-surface-sunken text-[10px] font-semibold uppercase tracking-[0.07em] text-muted">
            <th className="w-12 border-r border-border px-3 py-2 text-center">#</th>
            <th className="border-r border-border px-3 py-2">Buyer</th>
            <th className="border-r border-border px-3 py-2">Item</th>
            <th className="border-r border-border px-3 py-2">Variant</th>
            <th className="border-r border-border px-3 py-2 text-right">Qty</th>
            <th className="border-r border-border px-3 py-2 text-right">Unit</th>
            <th className="border-r border-border px-3 py-2 text-right">Total</th>
            <th className="border-r border-border px-3 py-2 text-right">Paid</th>
            <th className="border-r border-border px-3 py-2 text-right">Balance</th>
            <th className="border-r border-border px-3 py-2">Status</th>
            <th className="px-3 py-2">Created</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order, index) => {
            const total = order.quantity * order.unit_price
            const balance = Math.max(0, total - order.amount_paid)
            const status = orderStatus(order)
            return (
              <tr key={order.id} className="border-b border-border last:border-b-0 hover:bg-surface-sunken">
                <td className="border-r border-border px-3 py-2 text-center font-mono text-muted">{index + 1}</td>
                <td className="border-r border-border px-3 py-2 font-medium text-ink">{order.buyer_name || people[order.user_id ?? ''] || 'Unknown member'}</td>
                <td className="border-r border-border px-3 py-2 text-ink">{items[order.item_id] || 'Unknown item'}</td>
                <td className="border-r border-border px-3 py-2 text-muted">{order.variant || '—'}</td>
                <td className="border-r border-border px-3 py-2 text-right tabular-nums text-ink">{order.quantity}</td>
                <td className="border-r border-border px-3 py-2 text-right tabular-nums text-muted">{peso(order.unit_price)}</td>
                <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-ink">{peso(total)}</td>
                <td className="border-r border-border px-3 py-2 text-right tabular-nums text-ink">{peso(order.amount_paid)}</td>
                <td className="border-r border-border px-3 py-2 text-right tabular-nums text-ink">{peso(balance)}</td>
                <td className={'border-r border-border px-3 py-2 font-semibold ' + statusClass(status)}>{status}</td>
                <td className="px-3 py-2 whitespace-nowrap text-muted">{formatDate(order.created_at)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </SheetFrame>
  )
}

function AttendanceSheet({ records, people, events }: { records: AttendanceRecord[]; people: Lookup; events: Lookup }) {
  return (
    <SheetFrame count={records.length} empty="No attendance records match your search.">
      <table className="w-full min-w-[820px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-border bg-surface-sunken text-[10px] font-semibold uppercase tracking-[0.07em] text-muted">
            <th className="w-12 border-r border-border px-3 py-2 text-center">#</th>
            <th className="border-r border-border px-3 py-2">Member</th>
            <th className="border-r border-border px-3 py-2">Event</th>
            <th className="border-r border-border px-3 py-2">Method</th>
            <th className="border-r border-border px-3 py-2">Checked in</th>
            <th className="px-3 py-2">Attendance ID</th>
          </tr>
        </thead>
        <tbody>
          {records.map((record, index) => (
            <tr key={record.id} className="border-b border-border last:border-b-0 hover:bg-surface-sunken">
              <td className="border-r border-border px-3 py-2 text-center font-mono text-muted">{index + 1}</td>
              <td className="border-r border-border px-3 py-2 font-medium text-ink">{people[record.user_id] || 'Unknown member'}</td>
              <td className="border-r border-border px-3 py-2 text-ink">{events[record.event_id] || 'Unknown event'}</td>
              <td className="border-r border-border px-3 py-2 capitalize text-muted">{record.method}</td>
              <td className="border-r border-border px-3 py-2 whitespace-nowrap text-muted">{formatDate(record.checked_in_at)}</td>
              <td className="px-3 py-2 font-mono text-[10px] text-muted">{record.id}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </SheetFrame>
  )
}
