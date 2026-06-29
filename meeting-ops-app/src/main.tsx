import React, { useState, useEffect, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  AuthGuard,
  useCurrentUser,
  useRecords,
  useWorkflowRun,
  useUpdateRecord,
} from 'lemma-sdk/react'
import {
  ClipboardList,
  CheckCircle2,
  ArrowLeft,
  Copy,
  Check,
  Zap,
  ListChecks,
  MessageSquare,
  ChevronRight,
  AlertCircle,
  Trash2,
  Mail,
  SlidersHorizontal,
} from 'lucide-react'
import { lemmaClient } from './lemma-client'
import './styles.css'

type View = 'submit' | 'list' | 'detail'
type FollowUpTab = 'slack' | 'email'

interface Meeting extends Record<string, unknown> {
  id: string
  title: string
  participants?: string
  transcript?: string
  status: string
  created_at?: string
}

interface ActionItem extends Record<string, unknown> {
  id: string
  meeting_id: string
  task: string
  owner?: string
  deadline?: string
  priority: 'high' | 'medium' | 'low'
  status: 'open' | 'in_progress' | 'done'
}

interface FollowUp extends Record<string, unknown> {
  id: string
  meeting_id: string
  draft_message: string
  channel_type: string
}

const queryClient = new QueryClient()

function formatDate(iso?: string) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

const STATUS_CYCLE: Record<string, string> = { open: 'in_progress', in_progress: 'done', done: 'open' }
const STATUS_LABEL: Record<string, string> = { open: 'Open', in_progress: 'In Progress', done: 'Done' }
const PRIORITY_EMOJI: Record<string, string> = { high: '🔴', medium: '🟡', low: '🟢' }

const PIPELINE_STEPS = [
  { id: 'create_meeting', label: 'Saving meeting' },
  { id: 'parse',          label: 'Extracting action items' },
  { id: 'store_items',    label: 'Storing action items' },
  { id: 'draft',          label: 'Drafting follow-up message' },
  { id: 'store_followup', label: 'Saving follow-up' },
]

function generateEmailDraft(meeting: Meeting, items: ActionItem[]): string {
  const priorityMap: Record<string, string> = { high: '[HIGH]', medium: '[MEDIUM]', low: '[LOW]' }
  return [
    `Subject: Meeting Follow-up: ${meeting.title}`,
    '',
    `Hi ${meeting.participants || 'team'},`,
    '',
    `Here's a summary of today's ${meeting.title} meeting:`,
    '',
    'Action items:',
    ...items.map(item =>
      `• ${item.task} → ${item.owner || 'Unassigned'} (by ${item.deadline || 'TBD'}) ${priorityMap[item.priority] || '[MEDIUM]'}`
    ),
    '',
    "Please confirm you're clear on your tasks. Reach out if anything needs clarification.",
    '',
    'Best regards',
  ].join('\n')
}

// ── Pipeline Progress ─────────────────────────────────────────────────────────

function PipelineProgress({
  executionContext,
  currentNodeId,
  isCompleted,
}: {
  executionContext: Record<string, unknown>
  currentNodeId: string | null
  isCompleted: boolean
}) {
  return (
    <div className="progress-steps">
      {PIPELINE_STEPS.map((step, i) => {
        const isDone = isCompleted || Boolean(executionContext[step.id])
        const isActive = !isDone && currentNodeId === step.id
        const state = isDone ? 'done' : isActive ? 'active' : 'pending'
        return (
          <div key={step.id} className={`progress-step ${state}`}>
            <div className="progress-step-icon">
              {isDone
                ? <Check size={11} />
                : isActive
                ? <div className="mini-spinner" />
                : <span>{i + 1}</span>}
            </div>
            <span>{step.label}</span>
          </div>
        )
      })}
    </div>
  )
}

// ── Action Item Row ───────────────────────────────────────────────────────────

function ActionItemRow({
  item,
  statusOverride,
  onStatusChange,
}: {
  item: ActionItem
  statusOverride?: string
  onStatusChange: (id: string, status: string) => void
}) {
  const currentStatus = statusOverride ?? item.status ?? 'open'

  const { update, isSubmitting } = useUpdateRecord({
    client: lemmaClient,
    tableName: 'action_items',
    recordId: item.id,
  })

  const cycleStatus = async () => {
    const next = STATUS_CYCLE[currentStatus] ?? 'open'
    onStatusChange(item.id, next)
    try {
      await update({ status: next })
    } catch {
      onStatusChange(item.id, currentStatus)
    }
  }

  return (
    <tr className={currentStatus === 'done' ? 'row-done' : ''}>
      <td><span className="task-text">{item.task}</span></td>
      <td><span className="owner-text">{item.owner ?? 'Unassigned'}</span></td>
      <td className="muted" style={{ fontSize: 13 }}>{item.deadline ?? '—'}</td>
      <td>
        <span className={`badge badge-${item.priority ?? 'medium'}`}>
          {PRIORITY_EMOJI[item.priority ?? 'medium']} {item.priority ?? 'medium'}
        </span>
      </td>
      <td>
        <button
          className={`status-btn status-${currentStatus.replace('_', '-')}`}
          onClick={cycleStatus}
          disabled={isSubmitting}
          title="Click to cycle status"
        >
          {isSubmitting ? '…' : STATUS_LABEL[currentStatus] ?? currentStatus}
        </button>
      </td>
    </tr>
  )
}

// ── Submit View ───────────────────────────────────────────────────────────────

function SubmitView({ onSuccess }: { onSuccess: () => void }) {
  const [title, setTitle] = useState('')
  const [participants, setParticipants] = useState('')
  const [transcript, setTranscript] = useState('')

  const run = useWorkflowRun({
    client: lemmaClient,
    workflowName: 'process-meeting',
    autoPoll: true,
    pollIntervalMs: 2500,
  })

  const isProcessing = run.status === 'RUNNING' || run.status === 'WAITING' || run.status === 'PENDING'
  const isSuccess = run.isFinished && run.status === 'COMPLETED'
  const isFailed = run.isFinished && (run.status === 'FAILED' || run.status === 'CANCELLED')

  const executionContext: Record<string, unknown> = (run.run as any)?.execution_context ?? {}
  const currentNodeId: string | null = (run.run as any)?.current_node_id ?? null

  useEffect(() => {
    if (isSuccess) {
      const timer = setTimeout(() => onSuccess(), 2000)
      return () => clearTimeout(timer)
    }
  }, [isSuccess, onSuccess])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !transcript.trim()) return
    await run.start({ meeting_title: title.trim(), participants: participants.trim(), transcript: transcript.trim() })
  }

  const loadExample = () => {
    setTitle('Product Standup — June 29')
    setParticipants('Rahul, Priya, Aarav, Sneha')
    setTranscript(`Rahul: Alright, let's get started. The auth bug from last week — Aarav, where are we?

Aarav: I fixed the token refresh issue. Will push the PR by end of today. Priya can you review it by tomorrow morning?

Priya: Sure, I'll review by 9am tomorrow.

Rahul: Great. Sneha, what about the dashboard loading time?

Sneha: I identified the bottleneck. It's the N+1 query on the reports endpoint. I need to rewrite that query. Should take me 2–3 days. I'll have it done by Wednesday.

Rahul: Ok, make sure you add caching too, not just fix the query. Aarav, after your PR is merged, can you update the deployment docs? We've been getting questions from the ops team.

Aarav: I'll do that by end of week.

Priya: Also, we need to schedule a design review for the new onboarding flow. I'll send out calendar invites today.

Rahul: Perfect. One more thing — Sneha, can you write up the incident report for last Friday's downtime and share it with the team on Slack by EOD?

Sneha: Yes, I'll do that today.

Rahul: Ok we're done. Thanks everyone.`)
  }

  if (isSuccess) {
    return (
      <div className="panel">
        <div className="status-box">
          <div className="success-icon"><CheckCircle2 size={22} /></div>
          <p className="status-label">Meeting processed successfully</p>
          <p className="status-sub">Action items extracted. Redirecting to your meetings...</p>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="panel">
      <div className="section-title">
        <Zap size={17} />
        New Meeting
      </div>

      {isProcessing ? (
        <div className="processing-box">
          <p className="status-label" style={{ marginBottom: 20 }}>AI is processing your meeting...</p>
          <PipelineProgress
            executionContext={executionContext}
            currentNodeId={currentNodeId}
            isCompleted={isSuccess}
          />
          <p className="status-sub" style={{ marginTop: 20 }}>This takes about 30–60 seconds</p>
        </div>
      ) : (
        <>
          {(run.error || isFailed) && (
            <div className="alert">
              <AlertCircle size={14} style={{ display: 'inline', marginRight: 6 }} />
              {run.error?.message ?? 'Processing failed. Please try again.'}
            </div>
          )}

          <div className="form-group">
            <label htmlFor="title">Meeting Title *</label>
            <input
              id="title"
              type="text"
              placeholder="e.g. Product Standup — June 29"
              value={title}
              onChange={e => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="participants">Participants</label>
            <input
              id="participants"
              type="text"
              placeholder="e.g. Rahul, Priya, Aarav"
              value={participants}
              onChange={e => setParticipants(e.target.value)}
            />
            <span className="hint">Comma-separated names</span>
          </div>

          <div className="form-group">
            <label htmlFor="transcript">Meeting Notes / Transcript *</label>
            <textarea
              id="transcript"
              className="large"
              placeholder="Paste your meeting notes or transcript here. Include who said what, decisions made, and anything that sounds like a task or commitment..."
              value={transcript}
              onChange={e => setTranscript(e.target.value)}
              required
            />
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
            <button type="button" className="btn btn-secondary" onClick={loadExample}>
              Load example
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!title.trim() || !transcript.trim()}
            >
              <Zap size={15} />
              Extract Action Items
            </button>
          </div>
        </>
      )}
    </form>
  )
}

// ── Meetings List ─────────────────────────────────────────────────────────────

function MeetingsView({ onSelect }: { onSelect: (id: string) => void }) {
  const meetings = useRecords<Meeting>({
    client: lemmaClient,
    tableName: 'meetings',
    sort: [{ field: 'created_at', direction: 'desc' }],
    limit: 50,
  })

  const actionItems = useRecords<ActionItem>({
    client: lemmaClient,
    tableName: 'action_items',
    limit: 500,
  })

  const countFor = useCallback(
    (meetingId: string) => actionItems.records.filter(a => a.meeting_id === meetingId).length,
    [actionItems.records]
  )

  const totalOpen = actionItems.records.filter(a => (a.status ?? 'open') === 'open').length
  const totalInProgress = actionItems.records.filter(a => a.status === 'in_progress').length
  const totalDone = actionItems.records.filter(a => a.status === 'done').length

  if (meetings.isLoading) {
    return (
      <div className="panel">
        <div className="status-box">
          <div className="spinner" />
          <p className="muted">Loading meetings...</p>
        </div>
      </div>
    )
  }

  if (!meetings.records.length) {
    return (
      <div className="panel">
        <div className="empty-state">
          <ClipboardList size={32} style={{ opacity: 0.3, marginBottom: 12 }} />
          <p>No meetings yet. Submit your first meeting to get started.</p>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="stats-bar">
        <span className="stat"><strong>{meetings.records.length}</strong> meeting{meetings.records.length !== 1 ? 's' : ''}</span>
        <span className="stat-sep">·</span>
        <span className="stat"><strong>{totalOpen}</strong> open</span>
        {totalInProgress > 0 && (
          <>
            <span className="stat-sep">·</span>
            <span className="stat stat-inprogress"><strong>{totalInProgress}</strong> in progress</span>
          </>
        )}
        <span className="stat-sep">·</span>
        <span className="stat stat-done"><strong>{totalDone}</strong> done</span>
      </div>

      <div className="section-title" style={{ paddingLeft: 4 }}>
        <ListChecks size={17} />
        All Meetings
      </div>

      {meetings.records.map(m => (
        <div key={m.id} className="meeting-card" onClick={() => onSelect(m.id)}>
          <div>
            <p className="meeting-card-title">{m.title}</p>
            <p className="meeting-card-meta">
              {formatDate(m.created_at)}
              {m.participants ? ` · ${m.participants}` : ''}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            {countFor(m.id) > 0 && (
              <span className="badge badge-processed">
                {countFor(m.id)} task{countFor(m.id) !== 1 ? 's' : ''}
              </span>
            )}
            <span className={`badge badge-${m.status}`}>{m.status}</span>
            <ChevronRight size={16} color="var(--muted)" />
          </div>
        </div>
      ))}
    </div>
  )
}

// ── Detail View ───────────────────────────────────────────────────────────────

function DetailView({ meetingId, onBack }: { meetingId: string; onBack: () => void }) {
  const [copiedDraft, setCopiedDraft] = useState(false)
  const [followUpTab, setFollowUpTab] = useState<FollowUpTab>('slack')
  const [ownerFilter, setOwnerFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({})
  const [isDeleting, setIsDeleting] = useState(false)

  const meetings = useRecords<Meeting>({
    client: lemmaClient,
    tableName: 'meetings',
    filters: [{ field: 'id', op: 'eq', value: meetingId }],
    limit: 1,
  })

  const actionItems = useRecords<ActionItem>({
    client: lemmaClient,
    tableName: 'action_items',
    filters: [{ field: 'meeting_id', op: 'eq', value: meetingId }],
    limit: 100,
    sort: [{ field: 'priority', direction: 'asc' }],
  })

  const followUps = useRecords<FollowUp>({
    client: lemmaClient,
    tableName: 'follow_ups',
    filters: [{ field: 'meeting_id', op: 'eq', value: meetingId }],
    limit: 1,
  })

  const meeting = meetings.records[0]
  const followUp = followUps.records[0]

  const uniqueOwners = [...new Set(
    actionItems.records.map(a => a.owner).filter((o): o is string => Boolean(o))
  )]

  const filteredItems = actionItems.records.filter(item => {
    if (ownerFilter !== 'all' && item.owner !== ownerFilter) return false
    if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false
    return true
  })

  const handleStatusChange = (id: string, status: string) => {
    setStatusOverrides(prev => ({ ...prev, [id]: status }))
  }

  const openCount = actionItems.records.filter(
    a => (statusOverrides[a.id] ?? a.status ?? 'open') === 'open'
  ).length
  const doneCount = actionItems.records.filter(
    a => (statusOverrides[a.id] ?? a.status) === 'done'
  ).length

  const currentDraft =
    followUpTab === 'email' && meeting
      ? generateEmailDraft(meeting, actionItems.records)
      : (followUp?.draft_message ?? '')

  const copyDraft = () => {
    if (!currentDraft) return
    navigator.clipboard.writeText(currentDraft)
    setCopiedDraft(true)
    setTimeout(() => setCopiedDraft(false), 2000)
  }

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${meeting?.title ?? 'this meeting'}" and all its data? This cannot be undone.`)) return
    setIsDeleting(true)
    try {
      if (actionItems.records.length > 0) {
        await lemmaClient.records.bulk.delete('action_items', actionItems.records.map(a => a.id))
      }
      if (followUps.records.length > 0) {
        await lemmaClient.records.bulk.delete('follow_ups', followUps.records.map(f => f.id))
      }
      await lemmaClient.records.delete('meetings', meetingId)
      onBack()
    } catch (err) {
      console.error('Delete failed:', err)
      setIsDeleting(false)
    }
  }

  const isLoading = meetings.isLoading || actionItems.isLoading || followUps.isLoading

  if (isLoading) {
    return (
      <div className="panel">
        <div className="status-box">
          <div className="spinner" />
          <p className="muted">Loading meeting details...</p>
        </div>
      </div>
    )
  }

  if (!meeting) {
    return (
      <div className="panel"><p className="muted">Meeting not found.</p></div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Back + Delete */}
      <div className="back-row" style={{ justifyContent: 'space-between' }}>
        <button className="btn btn-secondary" onClick={onBack} type="button">
          <ArrowLeft size={15} />
          All Meetings
        </button>
        <button
          className="btn btn-danger"
          onClick={handleDelete}
          disabled={isDeleting}
          type="button"
        >
          <Trash2 size={14} />
          {isDeleting ? 'Deleting...' : 'Delete'}
        </button>
      </div>

      {/* Header */}
      <div className="detail-header">
        <h1 className="detail-title">{meeting.title}</h1>
        <p className="detail-meta">
          {formatDate(meeting.created_at)}
          {meeting.participants ? ` · ${meeting.participants}` : ''}
        </p>
        {actionItems.records.length > 0 && (
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <span className="badge badge-open">{openCount} open</span>
            <span className="badge badge-done">{doneCount} done</span>
          </div>
        )}
      </div>

      {/* Action Items */}
      <div className="panel" style={{ padding: '20px 0', gap: 0 }}>
        <div style={{ padding: '0 20px 12px' }}>
          <div className="section-title">
            <ListChecks size={16} />
            Action Items ({filteredItems.length}{filteredItems.length !== actionItems.records.length ? ` of ${actionItems.records.length}` : ''})
          </div>
        </div>

        {actionItems.records.length > 0 && (
          <div className="filter-bar">
            <SlidersHorizontal size={13} style={{ color: 'var(--muted)', flexShrink: 0 }} />
            {uniqueOwners.length > 1 && (
              <div className="filter-group">
                {['all', ...uniqueOwners].map(owner => (
                  <button
                    key={owner}
                    className={`chip ${ownerFilter === owner ? 'chip-active' : ''}`}
                    onClick={() => setOwnerFilter(owner)}
                  >
                    {owner === 'all' ? 'All owners' : owner}
                  </button>
                ))}
              </div>
            )}
            <div className="filter-group">
              {['all', 'high', 'medium', 'low'].map(p => (
                <button
                  key={p}
                  className={`chip ${priorityFilter === p ? 'chip-active' : ''}`}
                  onClick={() => setPriorityFilter(p)}
                >
                  {p === 'all' ? 'All priority' : `${PRIORITY_EMOJI[p]} ${p}`}
                </button>
              ))}
            </div>
          </div>
        )}

        {filteredItems.length === 0 ? (
          <div className="empty-state">
            {actionItems.records.length === 0
              ? 'No action items extracted yet. The AI may still be processing.'
              : 'No items match the current filter.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: '38%' }}>Task</th>
                  <th>Owner</th>
                  <th>Deadline</th>
                  <th>Priority</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map(item => (
                  <ActionItemRow
                    key={item.id}
                    item={item}
                    statusOverride={statusOverrides[item.id]}
                    onStatusChange={handleStatusChange}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Follow-up */}
      <div className="panel">
        <div className="followup-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="section-title">
              <MessageSquare size={16} />
              Follow-up Draft
            </div>
            <div className="tab-row">
              <button
                className={`tab-btn ${followUpTab === 'slack' ? 'tab-active' : ''}`}
                onClick={() => setFollowUpTab('slack')}
              >
                Slack
              </button>
              <button
                className={`tab-btn ${followUpTab === 'email' ? 'tab-active' : ''}`}
                onClick={() => setFollowUpTab('email')}
              >
                <Mail size={11} />
                Email
              </button>
            </div>
          </div>
          {(followUp || followUpTab === 'email') && (
            <button className="btn-copy" onClick={copyDraft} type="button">
              {copiedDraft ? <Check size={14} /> : <Copy size={14} />}
              {copiedDraft ? 'Copied!' : 'Copy'}
            </button>
          )}
        </div>

        {!followUp && followUpTab === 'slack' ? (
          <div className="empty-state">Follow-up draft not ready yet. The AI may still be processing.</div>
        ) : (
          <div className="draft-box">{currentDraft}</div>
        )}
      </div>
    </div>
  )
}

// ── App Shell ─────────────────────────────────────────────────────────────────

function App() {
  const [view, setView] = useState<View>('submit')
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null)
  const { user } = useCurrentUser({ client: lemmaClient })

  const goToDetail = (id: string) => {
    setSelectedMeetingId(id)
    setView('detail')
  }

  const goToList = useCallback(() => {
    setView('list')
    setSelectedMeetingId(null)
  }, [])

  return (
    <main className="app-shell">
      <header className="hero">
        <div className="brand" onClick={() => setView('submit')}>
          <ClipboardList size={22} />
          <div>
            <p>Meeting Ops</p>
            <span>AI Meeting to Execution Operator</span>
          </div>
        </div>
        <nav className="nav-row">
          <button
            type="button"
            className={`btn ${view === 'submit' ? 'btn-active' : 'btn-secondary'}`}
            onClick={() => setView('submit')}
          >
            <Zap size={14} />
            New
          </button>
          <button
            type="button"
            className={`btn ${view === 'list' || view === 'detail' ? 'btn-active' : 'btn-secondary'}`}
            onClick={goToList}
          >
            <ListChecks size={14} />
            Meetings
          </button>
        </nav>
      </header>

      {view === 'submit' && <SubmitView onSuccess={goToList} />}
      {view === 'list' && <MeetingsView onSelect={goToDetail} />}
      {view === 'detail' && selectedMeetingId && (
        <DetailView meetingId={selectedMeetingId} onBack={goToList} />
      )}

      <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
        Signed in as {user?.email ?? '—'} · Powered by Lemma SDK
      </p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthGuard
        client={lemmaClient}
        loadingFallback={
          <main className="app-shell">
            <div className="panel">
              <div className="status-box">
                <div className="spinner" />
                <p className="muted">Authenticating...</p>
              </div>
            </div>
          </main>
        }
      >
        <App />
      </AuthGuard>
    </QueryClientProvider>
  </React.StrictMode>,
)
