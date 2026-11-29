import type { Controller } from '../lib/controller';
import { addChoices, kindOf } from '../lib/model';
import type { Form, SpecNode } from '../lib/types';
import { Picker } from './Picker';

export function ItemForm({ ctl, form, n }: { ctl: Controller; form: Form; n: SpecNode }) {
  const choices = form.choice === null ? [] : addChoices(n);
  const kind = kindOf(n, form.choice);
  const text = (
    <textarea
      key={`${kind}-text`}
      autoFocus={kind !== 'definition'}
      value={form.text}
      placeholder={kind === 'definition' ? 'Description: what the term means' : 'Text. Link a definition as [label](definition-id).'}
      aria-label={kind === 'definition' ? 'Description' : 'Text'}
      onChange={e => ctl.setForm({ text: e.target.value })}
    />
  );
  return (
    <form
      className="form"
      onSubmit={e => {
        e.preventDefault();
        ctl.submitForm();
      }}
      onKeyDown={e => {
        const target = e.target as HTMLElement;
        if (!e.currentTarget.contains(target)) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          ctl.cancelForm();
        } else if (e.key === 'Enter' && !e.shiftKey && target.tagName === 'TEXTAREA') {
          e.preventDefault();
          ctl.submitForm();
        }
      }}
    >
      {choices.length > 1 && <Picker label="What to add" value={form.choice!} items={choices} onChange={choice => ctl.setForm({ choice })} />}
      {choices.length === 1 && <span className="form-title">{choices[0].label}</span>}
      {kind === 'group' && (
        <>
          <input key="title" autoFocus value={form.title} placeholder="Title" aria-label="Title" onChange={e => ctl.setForm({ title: e.target.value })} />
          <textarea value={form.description} placeholder="Description. You can leave it empty." aria-label="Description" onChange={e => ctl.setForm({ description: e.target.value })} />
        </>
      )}
      {kind === 'definition' && <input key="term" autoFocus value={form.title} placeholder="Term" aria-label="Term" onChange={e => ctl.setForm({ title: e.target.value })} />}
      {kind !== 'group' && text}
      <label className="form-id">
        ID
        <input value={form.id} placeholder="short-id" spellCheck={false} aria-label="ID" onChange={e => ctl.setForm({ id: e.target.value })} />
      </label>
      {form.error && <p className="hint bad" role="alert">{form.error}</p>}
      <div className="actions">
        <button className="btn accept" type="submit" disabled={ctl.busy.has('form')}>{form.choice === null ? 'Save' : 'Add'}</button>
        <button className="btn" type="button" onClick={() => ctl.cancelForm()}>Cancel</button>
        <span className="hint">Enter {form.choice === null ? 'saves' : 'adds'}. Esc cancels.</span>
      </div>
    </form>
  );
}
