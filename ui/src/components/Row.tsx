import { Tooltip } from '@base-ui/react/tooltip';
import { memo } from 'react';
import {
  COVERS, OP_VERB, diffOf, isAgent, isDecision, lastFrom, noun, plural, proposalOf, tally,
} from '../lib/model';
import { DiffText, Rich } from '../lib/text';
import type { Filters, Pane, SpecNode } from '../lib/types';

const THREAD = {
  owner: ['Sent', 'c-sent', 'You commented. Waiting for the agent.'],
  agent: ['Replied', 'c-replied', 'Agent replied to your comment'],
};
const STATUS: Record<string, [string, string, string]> = {
  'open defect': ['Defect', 'c-defect', 'Open defect: the code does not do this yet'],
  'not checked': ['Unchecked', 'c-unchecked', 'Not checked against the code yet'],
};
const MARK = { accepted: [' ✓', 'You accepted this proposal. It waits to be applied.'], rejected: [' ✕', 'You rejected this proposal. It waits to be cleared.'] };
const DIFF_MARK = { add: '+', remove: '−', update: '~' };

export function Chip({ text, cls, tip }: { text: string; cls: string; tip: string }) {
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
  return <Chip text={`p-${p.op}${mark ? mark[0] : ''}`} cls={`p-${p.op}${p.decision ? ' p-' + p.decision : ''}`} tip={tip} />;
}

function GroupChips({ g, filters }: { g: SpecNode; filters: Filters }) {
  const t = tally(g.nodes, filters);
  return (
    <>
      {t.undecided > 0 && <Chip text={`${t.undecided} p-`} cls="p-update" tip={`${plural(t.undecided, 'proposal waits', 'proposals wait')} for your decision in this group`} />}
      {t.replied > 0 && <Chip text={`${t.replied} replied`} cls="c-replied" tip={`Agent replied to ${plural(t.replied, 'comment', 'comments')} in this group`} />}
      {t.sent > 0 && <Chip text={`${t.sent} sent`} cls="c-sent" tip={`${plural(t.sent, 'comment waits', 'comments wait')} for the agent in this group`} />}
      {t.defect > 0 && <Chip text={`${t.defect} ${t.defect === 1 ? 'defect' : 'defects'}`} cls="c-defect" tip={`${plural(t.defect, 'entry is an open defect', 'entries are open defects')}: the code does not do this yet`} />}
    </>
  );
}

function DeleteButton({ n }: { n: SpecNode }) {
  if (!n.item) return null;
  const tip = `Delete this ${noun(n)}${n.type === 'group' ? ' with everything in it' : ''}`;
  return <button className="del" type="button" data-act="delete" title={`${tip} ( x )`} aria-label={tip}>✕</button>;
}

function AddButton({ n }: { n: SpecNode }) {
  const tip = n.type === 'entry' ? `Add a ${n.kind} after this one` : n.item ? 'Add an entry or a group in this group, or a group after it' : 'Add a principle, or a group at the top';
  return <button className="more" type="button" data-act="add" title={`${tip} ( n )`} aria-label={tip}>+</button>;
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

function Mark({ n }: { n: SpecNode }) {
  const d = diffOf(n);
  return d && !d.own ? <span className="d-mark" aria-hidden="true">{DIFF_MARK[d.op]}</span> : null;
}

function GroupBody({ g }: { g: SpecNode }) {
  return (
    <span className="gmain text">
      <Mark n={g} />
      {proposalOf(g) && <ProposalChip n={g} />}
      <span className="gtitle"><Changed n={g} field="title" value={g.title} /></span>
      <span className="count" title={`${plural(g.entries.length, 'entry', 'entries')} in this group`}>{g.entries.length}</span>
      {g.description && <span className="gdesc"><Changed n={g} field="description" value={g.description} /></span>}
      <Why n={g} />
    </span>
  );
}

function EntryBody({ n }: { n: SpecNode }) {
  return (
    <span className="text">
      <Mark n={n} />
      {proposalOf(n) && <ProposalChip n={n} />}
      {n.kind === 'definition' && <span className="term">{n.item!.title || n.item!.id}</span>}
      <span className="entry-text"><Changed n={n} field="text" value={n.item!.text || ''} /></span>
      <Why n={n} />
    </span>
  );
}

function EntryChips({ n, busy }: { n: SpecNode; busy: boolean }) {
  const e = n.item!;
  const needs = e.needs || [];
  const shown = needs.filter(x => x !== 'write the test');
  const decision = shown.some(isDecision);
  const kind = n.kind === 'guideline' ? <Chip text="Guideline" cls="c-kind" tip="A guideline: a rule for how the code is built, with no test of its own" /> : null;
  if (diffOf(n)) {
    return (
      <>
        <ThreadChip n={n} />
        {kind}
        <HoverActions n={n} busy={busy} />
      </>
    );
  }
  const status = e.status ? STATUS[e.status] : null;
  return (
    <>
      <ThreadChip n={n} />
      {status && <Chip text={status[0]} cls={status[1]} tip={status[2]} />}
      {kind}
      {n.kind === 'behavior' && needs.includes('write the test') && <Chip text="No test" cls="c-test" tip="The test for this entry is not written yet" />}
      {shown.length > 0 && (
        <Chip
          text={decision ? 'Decision' : plural(shown.length, 'need', 'needs')}
          cls={decision ? 'c-decision' : 'c-test'}
          tip={(decision ? 'Waits for your decision.\n' : 'Work this entry still needs:\n') + shown.join('\n')}
        />
      )}
      <HoverActions n={n} busy={busy} />
    </>
  );
}

function diffClass(n: SpecNode) {
  const d = diffOf(n);
  return d ? ` d-${d.op}${d.rejected ? ' d-rejected' : ''}` : '';
}

type RowProps = { n: SpecNode; pane: Pane; current: boolean; open: boolean; busy: boolean; cardOn: boolean; filters: Filters };

export const Row = memo(function Row({ n, pane, current, open, busy, cardOn, filters }: RowProps) {
  const group = n.type === 'group';
  const tree = pane === 'tree';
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
        {tree && <AddButton n={n} />}
        {tree && group && n.item && <button className="more" type="button" data-act="toggleCard" aria-pressed={cardOn} title="Open this group's card: comment, edit or delete">⋯</button>}
        {tree && <DeleteButton n={n} />}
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
