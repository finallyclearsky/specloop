import { Tooltip } from '@base-ui/react/tooltip';
import { memo } from 'react';
import { COVERS, OP_LABEL, OP_VERB, diffOf, isAgent, lastFrom, noun, plural, proposalOf, tally } from '../lib/model';
import { DiffText, Rich } from '../lib/text';
import type { Filters, Pane, SpecNode } from '../lib/types';

const THREAD = {
  owner: ['Sent', 'c-sent', 'You commented. Waiting for the agent.'],
  agent: ['Replied', 'c-replied', 'Agent replied to your comment'],
};
const MARK = { accepted: [' ✓', 'You accepted this proposal. It waits to be applied.'], rejected: [' ✕', 'You rejected this proposal. It waits to be cleared.'] };

function Chip({ text, cls, tip }: { text: string; cls: string; tip: string }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<span className={`chip ${cls}`} />}>{text}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6}>
          <Tooltip.Popup className="tip">{tip}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function ThreadChip({ n }: { n: SpecNode }) {
  const last = lastFrom(n);
  const s = last ? (isAgent(last) ? THREAD.agent : THREAD.owner) : null;
  return s ? <Chip text={s[0]} cls={s[1]} tip={s[2]} /> : null;
}

function ProposalChip({ n }: { n: SpecNode }) {
  const p = proposalOf(n)!;
  const mark = p.decision ? MARK[p.decision] : null;
  const tip = mark ? mark[1] : `Proposal to ${OP_VERB[p.op]} this ${noun(n)}${n.type === 'group' && COVERS[p.op] ? ' with everything in it' : ''}. Not decided yet.`;
  return <Chip text={`${OP_LABEL[p.op]}${mark ? mark[0] : ''}`} cls={`p-${p.op}${p.decision ? ' p-' + p.decision : ''}`} tip={tip} />;
}

function GroupChips({ g, filters }: { g: SpecNode; filters: Filters }) {
  const t = tally(g.nodes, filters);
  return (
    <>
      {t.undecided > 0 && <Chip text={plural(t.undecided, 'proposal', 'proposals')} cls="p-update" tip={`${plural(t.undecided, 'proposal waits', 'proposals wait')} for your decision in this group`} />}
      {t.replied > 0 && <Chip text={`${t.replied} replied`} cls="c-replied" tip={`Agent replied to ${plural(t.replied, 'comment', 'comments')} in this group`} />}
      {t.sent > 0 && <Chip text={`${t.sent} sent`} cls="c-sent" tip={`${plural(t.sent, 'comment waits', 'comments wait')} for the agent in this group`} />}
    </>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11.2 2.8a1.6 1.6 0 0 1 2.25 2.25L5.6 12.9 2.5 13.5l.6-3.1 8.1-7.6Z" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.15" />
      <circle cx="8" cy="8" r="1.15" />
      <circle cx="12.5" cy="8" r="1.15" />
    </svg>
  );
}

function DeleteIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

function DeleteButton({ n }: { n: SpecNode }) {
  if (!n.item) return null;
  const tip = `Delete this ${noun(n)}${n.type === 'group' ? ' with everything in it' : ''}`;
  return <button className="row-act del" type="button" data-act="delete" title={`${tip} ( x )`} aria-label={tip}><DeleteIcon /></button>;
}

function EditButton({ n }: { n: SpecNode }) {
  if (!n.item) return null;
  const tip = `Edit this ${noun(n)}`;
  return <button className="row-act" type="button" data-act="edit" title={`${tip} ( e )`} aria-label={tip}><EditIcon /></button>;
}

function AddButton({ n }: { n: SpecNode }) {
  const tip = n.type === 'entry' ? `Add a ${n.kind} after this one` : n.item ? 'Add an entry or a group in this group, or a group after it' : 'Add a guideline, or a group at the top';
  return <button className="row-act" type="button" data-act="add" title={`${tip} ( n )`} aria-label={tip}><PlusIcon /></button>;
}

function HoverActions({ n, busy }: { n: SpecNode; busy: boolean }) {
  const p = proposalOf(n);
  if (!p) return null;
  return (
    <span className="hacts">
      <button className={`hbtn ok${p.decision === 'accepted' ? ' on' : ''}`} type="button" data-act="acceptProposal" title="Accept ( a ). Click again to undo." disabled={busy}>Accept</button>
      <button className={`hbtn no${p.decision === 'rejected' ? ' on' : ''}`} type="button" data-act="rejectProposal" title="Reject ( r ). Click again to undo." disabled={busy}>Reject</button>
    </span>
  );
}

function Changed({ n, field, value }: { n: SpecNode; field: 'title' | 'description' | 'text'; value: string }) {
  const p = proposalOf(n);
  return p && p.op === 'update' && field in p ? <DiffText was={value} now={p[field]} /> : <Rich text={value} />;
}

function Why({ n }: { n: SpecNode }) {
  const p = proposalOf(n);
  return p && p.reason ? <span className="why"><Rich text={p.reason} /></span> : null;
}

function GroupBody({ g }: { g: SpecNode }) {
  return (
    <span className="gmain text">
      {proposalOf(g) && <ProposalChip n={g} />}
      <span className="gtitle"><Changed n={g} field="title" value={g.title} /></span>
      <span className="count" title={`${plural(g.entries.length, 'entry', 'entries')} in this group`}>{g.entries.length}</span>
      {g.description && <span className="gdesc"><Changed n={g} field="description" value={g.description} /></span>}
      <Why n={g} />
    </span>
  );
}

function EntryBody({ n }: { n: SpecNode }) {
  if (n.kind === 'definition') {
    return (
      <span className="text">
        <span className="term-line">
          {proposalOf(n) && <ProposalChip n={n} />}
          <span className="term">{n.item!.title || n.item!.id}</span>
        </span>
        <span className="entry-text def-text"><Changed n={n} field="text" value={n.item!.text || ''} /></span>
        <Why n={n} />
      </span>
    );
  }
  const guideline = n.kind === 'guideline' && !!n.parent!.item;
  return (
    <span className="text">
      {guideline && (
        <span className="entry-head">
          <Chip text="Guideline" cls="c-kind" tip="A guideline: a rule for how the code is built, with no test of its own" />
        </span>
      )}
      {proposalOf(n) && <ProposalChip n={n} />}
      <span className="entry-text"><Changed n={n} field="text" value={n.item!.text || ''} /></span>
      <Why n={n} />
    </span>
  );
}

function EntryChips({ n, busy }: { n: SpecNode; busy: boolean }) {
  return (
    <>
      <ThreadChip n={n} />
      <HoverActions n={n} busy={busy} />
    </>
  );
}

function diffClass(n: SpecNode) {
  const d = diffOf(n);
  return d ? ` d-${d.op}${d.rejected ? ' d-rejected' : ''}` : '';
}

type RowProps = { n: SpecNode; pane: Pane; current: boolean; open: boolean; busy: boolean; cardOn: boolean; filters: Filters; readonly: boolean };

export const Row = memo(function Row({ n, pane, current, open, busy, cardOn, filters, readonly }: RowProps) {
  const group = n.type === 'group';
  const tree = pane === 'tree';
  const edits = tree && !readonly;
  const classes = `row ${n.type}${group && tree && n.depth === 0 ? ' root' : ''}${current ? ' current' : ''}${diffClass(n)}`;
  return (
    <div className={classes} role="treeitem" aria-level={n.depth + 1} aria-expanded={open} data-row={n.key} tabIndex={-1} style={{ '--depth': n.depth } as React.CSSProperties}>
      <span className="tw" aria-hidden="true">{open ? '▾' : '▸'}</span>
      {group ? <GroupBody g={n} /> : <EntryBody n={n} />}
      <span className="chips">
        {!group && <EntryChips n={n} busy={busy} />}
        {group && !tree && (
          <>
            <ThreadChip n={n} />
            <HoverActions n={n} busy={busy} />
          </>
        )}
        {group && tree && (
          <>
            <ThreadChip n={n} />
            <GroupChips g={n} filters={filters} />
            <HoverActions n={n} busy={busy} />
          </>
        )}
        {edits && <AddButton n={n} />}
        {!readonly && <EditButton n={n} />}
        {edits && group && n.item && <button className="row-act" type="button" data-act="toggleCard" aria-pressed={cardOn} title="Open this group's card to comment" aria-label="Open this group's card"><MoreIcon /></button>}
        {!readonly && <DeleteButton n={n} />}
      </span>
    </div>
  );
});

export function ContextRow({ g }: { g: SpecNode }) {
  return (
    <div className={`row group context${g.depth === 0 ? ' root' : ''}`} aria-hidden="true" style={{ '--depth': g.depth } as React.CSSProperties}>
      <span className="tw" />
      <span className="gmain text"><span className="gtitle">{g.title}</span></span>
      <span className="chips" />
    </div>
  );
}
