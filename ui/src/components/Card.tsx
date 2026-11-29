import { Button } from '@base-ui/react/button';
import { useEffect, useState, type ReactNode } from 'react';
import type { Controller } from '../lib/controller';
import { coveringGroup, isAgent, isDecision, label, linkedFrom, plural, proposalOf, testsText } from '../lib/model';
import { DiffText, Rich } from '../lib/text';
import type { Pane, SpecNode } from '../lib/types';
import { ItemForm } from './ItemForm';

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
  const thread = e.thread || [];
  const shown = (e.needs || []).filter(x => x !== 'write the test');
  const off = ctl.busy.has(n.key);
  const users = n.kind === 'definition' ? linkedFrom(ctl.model!, n) : [];
  const covered = coveringGroup(n) && !p;
  const scopeText = scope(n);
  const ed = ctl.form && ctl.form.choice === null && ctl.form.key === n.key ? ctl.form : null;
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
      </dl>
      {thread.length > 0 && (
        <div className="thread">
          {thread.map((m, i) => (
            <div key={i} className={`msg ${isAgent(m.from) ? 'agent' : 'owner'}`}>
              <span className="who">
                {isAgent(m.from) ? 'Agent' : 'You'}
                <Button className="link" data-act="deleteComment" data-index={i} title="Delete this comment" aria-label={`Delete this comment from ${isAgent(m.from) ? 'the agent' : 'you'}`} disabled={off}>Delete</Button>
              </span>
              <p><Rich text={m.text} /></p>
            </div>
          ))}
          <Button className="link" data-act="closeThread" title="Delete all the comments here" disabled={off}>Delete all comments</Button>
        </div>
      )}
      {ed && <ItemForm ctl={ctl} form={ed} n={n} />}
      {!ed && (
        <div className="comment">
          <textarea
            value={note}
            placeholder={p && !covered ? 'Comment for the agent. Accept and Reject send it too.' : 'Comment for the agent'}
            aria-label={`Comment on ${label(n)}`}
            onChange={event => {
              setNote(event.target.value);
              ctl.setDraft(n.key, event.target.value);
            }}
            onKeyDown={event => {
              ctl.pane = pane;
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                ctl.comment(n.key);
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                ctl.focusTarget(n.key);
              }
            }}
          />
          <Button className="btn" data-act="comment" title="Send the comment to the agent ( Enter )" disabled={off || !note.trim()}>Send</Button>
        </div>
      )}
      {!ed && (
        <div className="actions">
          {!covered && p && (
            <>
              <Button className="btn accept" data-act="acceptProposal" aria-pressed={p.decision === 'accepted'} title="Accept the proposal ( a )" disabled={off}>{p.decision === 'accepted' ? 'Undo accept' : 'Accept'}</Button>
              <Button className="btn" data-act="rejectProposal" aria-pressed={p.decision === 'rejected'} title="Reject the proposal ( r )" disabled={off}>{p.decision === 'rejected' ? 'Undo reject' : 'Reject'}</Button>
            </>
          )}
          <Button className="btn" data-act="edit" title="Edit ( e )" disabled={off}>Edit</Button>
          <Button className="btn" data-act="delete" title="Delete ( x )" disabled={off}>Delete</Button>
        </div>
      )}
    </article>
  );
}
