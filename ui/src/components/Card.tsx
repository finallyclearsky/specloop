import { Button } from '@base-ui/react/button';
import { useEffect, useState, type ReactNode } from 'react';
import type { Controller } from '../lib/controller';
import { RESOLVE, coveringGroup, isDecision, isMarked, label, linkedFrom, noun, plural, proposalOf, stateOf, testsText } from '../lib/model';
import { DiffText, Rich } from '../lib/text';
import type { Pane, SpecNode } from '../lib/types';

function Meta({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Id({ n }: { n: SpecNode }) {
  const p = proposalOf(n);
  if (!p || !('id' in p)) return <a className="rid" href={`#${label(n)}`}>{label(n)}</a>;
  const next = n.type === 'group' ? p.id : label(n).replace(/[^.]+$/, p.id || '');
  return <span className="rid"><DiffText was={label(n)} now={next} inline /></span>;
}

function Test({ n }: { n: SpecNode }) {
  const e = n.item!;
  const p = proposalOf(n);
  const was = testsText(e.test);
  const proposed = !!p && 'test' in p;
  if (!proposed && !was) return null;
  const needs = (p && p.needs) || e.needs || [];
  return (
    <Meta name="Test">
      <code>{proposed ? <DiffText was={was} now={testsText(p.test)} inline /> : was}</code>
      {needs.includes('write the test') && <span className="hint"> to write</span>}
    </Meta>
  );
}

function scope(n: SpecNode) {
  const p = proposalOf(n);
  if (n.type === 'group' && p && p.op === 'add') return `${plural(n.entries.length, 'entry', 'entries')}. Your decision here also decides every undecided proposal inside.`;
  if (n.type === 'group' && p && p.op === 'remove') return `${plural(n.entries.length, 'entry', 'entries')}, with their tests.`;
  const g = coveringGroup(n);
  return g ? `Part of the p-${proposalOf(g)!.op} on the group ${g.title}.` : '';
}

export function Card({ ctl, n, pane }: { ctl: Controller; n: SpecNode; pane: Pane }) {
  const [note, setNote] = useState(() => ctl.drafts.get(n.key) || '');
  useEffect(() => setNote(ctl.drafts.get(n.key) || ''), [ctl, n.key, ctl.draftEpoch]);
  const e = n.item!;
  const p = e.proposal;
  const thread = (e.review && e.review.thread) || [];
  const state = stateOf(n);
  const shown = (e.needs || []).filter(x => x !== 'write the test');
  const off = ctl.busy.has(n.key);
  const users = n.kind === 'definition' ? linkedFrom(ctl.model!, n) : [];
  const covered = coveringGroup(n) && !p;
  const scopeText = scope(n);
  return (
    <article className="card" data-id={n.key}>
      <dl className="meta">
        <Meta name="ID"><Id n={n} /></Meta>
        {p && p.kind && <Meta name="Kind"><DiffText was={n.kind} now={p.kind} inline /></Meta>}
        {n.type === 'entry' && <Test n={n} />}
        {e.status && e.status !== 'current' && <Meta name="Status">{e.status}</Meta>}
        {shown.length > 0 && (
          <Meta name="Needs">
            {shown.map((x, i) => (
              <span key={i} className={`need${isDecision(x) ? ' dec' : ''}`}><Rich text={x} /></span>
            ))}
          </Meta>
        )}
        {n.kind === 'definition' && (
          <Meta name="Linked from">
            {users.length ? users.map(u => <a key={u.key} className="rid ref" href={`#${label(u)}`} data-key={u.key}>{label(u)}</a>) : 'nothing yet'}
          </Meta>
        )}
        {scopeText && <Meta name="Scope">{scopeText}</Meta>}
        {isMarked(n) && <Meta name="Removal">You marked this {noun(n)} for removal.</Meta>}
      </dl>
      {thread.length > 0 && (
        <div className="thread">
          {thread.map((m, i) => (
            <div key={i} className={`msg ${m.from === 'claude' ? 'claude' : 'owner'}`}>
              <span className="who">{m.from === 'claude' ? 'Claude' : 'You'}</span>
              <p><Rich text={m.text} /></p>
            </div>
          ))}
        </div>
      )}
      <div className="note">
        <textarea
          value={note}
          placeholder={p ? 'Note for Claude. It goes with Accept, Reject or Flag.' : 'Note for Claude. It goes with Flag.'}
          aria-label={`Note for ${label(n)}`}
          onChange={event => {
            setNote(event.target.value);
            ctl.setDraft(n.key, event.target.value);
          }}
          onKeyDown={event => {
            ctl.pane = pane;
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              ctl.sendFlag(n.key);
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              ctl.focusTarget(n.key);
            }
          }}
        />
      </div>
      <div className="actions">
        {!covered && p && (
          <>
            <Button className="btn accept" data-act="acceptProposal" aria-pressed={p.decision === 'accepted'} disabled={off}>{p.decision === 'accepted' ? 'Undo accept' : 'Accept'}</Button>
            <Button className="btn" data-act="rejectProposal" aria-pressed={p.decision === 'rejected'} disabled={off}>{p.decision === 'rejected' ? 'Undo reject' : 'Reject'}</Button>
          </>
        )}
        {!covered && !p && (
          <>
            {RESOLVE[state] && <Button className="btn accept" data-act="resolve" title={RESOLVE[state]} disabled={off}>Resolve</Button>}
            <Button className="btn" data-act="toggleRemove" disabled={off}>{isMarked(n) ? 'Unmark for removal' : 'Mark for removal'}</Button>
          </>
        )}
        <Button className="btn flag" data-act="flag" title="Flag with the note ( ⌘Enter )" disabled={off}>Flag</Button>
      </div>
    </article>
  );
}
