import { Button } from '@base-ui/react/button';
import { useEffect, useState, type ReactNode } from 'react';
import type { Controller } from '../lib/controller';
import { OP_VERB, coveringGroup, isAgent, label, linkedFrom, plural, proposalOf, testsText } from '../lib/model';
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
  return <a className="rid" href={`#${label(n)}`}>{label(n)}</a>;
}

function Test({ n }: { n: SpecNode }) {
  const e = n.item!;
  const p = proposalOf(n);
  const was = testsText(e.test);
  const proposed = !!p && 'test' in p;
  if (!proposed && !was) return null;
  return (
    <Meta name="Test">
      <code>{proposed ? <DiffText was={was} now={testsText(p.test)} inline /> : was}</code>
    </Meta>
  );
}

function scope(n: SpecNode) {
  const p = proposalOf(n);
  if (n.type === 'group' && p && p.op === 'add') return `${plural(n.entries.length, 'entry', 'entries')}. Your decision here also decides every undecided proposal inside.`;
  if (n.type === 'group' && p && p.op === 'remove') return `${plural(n.entries.length, 'entry', 'entries')}, with their tests.`;
  const g = coveringGroup(n);
  return g ? `Part of the proposal to ${OP_VERB[proposalOf(g)!.op]} the group ${g.title}.` : '';
}

export function Card({ ctl, n, pane }: { ctl: Controller; n: SpecNode; pane: Pane }) {
  const [note, setNote] = useState(() => ctl.drafts.get(n.key) || '');
  useEffect(() => setNote(ctl.drafts.get(n.key) || ''), [ctl, n.key, ctl.draftEpoch]);
  const e = n.item!;
  const p = e.proposal;
  const thread = e.thread || [];
  const off = ctl.busy.has(n.key);
  const users = n.kind === 'definition' ? linkedFrom(ctl.model!, n) : [];
  const covered = coveringGroup(n) && !p;
  const scopeText = scope(n);
  const ed = ctl.form && ctl.form.choice === null && ctl.form.key === n.key ? ctl.form : null;
  return (
    <article className="card" data-id={n.key}>
      <dl className="meta">
        <Meta name="ID"><Id n={n} /></Meta>
        {n.type === 'entry' && <Test n={n} />}
        {n.kind === 'definition' && (
          <Meta name="Linked from">
            {users.length ? users.map(u => <a key={u.key} className="rid ref" href={`#${label(u)}`} data-key={u.key}>{label(u)}</a>) : 'nothing yet'}
          </Meta>
        )}
        {scopeText && <Meta name="Scope">{scopeText}</Meta>}
      </dl>
      {!ctl.readonly && thread.length > 0 && (
        <div className="thread">
          {thread.map((m, i) => (
            <div key={i} className="msg">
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
      {!ed && !ctl.readonly && (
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
      {!ed && !ctl.readonly && (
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
