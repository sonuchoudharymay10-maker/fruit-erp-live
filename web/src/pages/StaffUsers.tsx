import { useState } from 'react';
import { KeyRound, Pencil, Plus, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { Badge, Button, Card, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, Select, useFetch, useToast } from '../components/ui';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, errorMessage, formatDate } from '../lib/format';
import { useAuth } from '../lib/auth';

type AnyRec = Record<string, any>;
const emptyForm = { name: '', email: '', password: '', role: 'BILLING', active: true };
const ROLES = ['OWNER', 'BILLING', 'STOCK', 'COLLECTION', 'ACCOUNTANT'];

export default function StaffUsers() {
  const { user: me } = useAuth();
  const { push } = useToast();
  const { data, loading, error, reload } = useFetch<AnyRec[]>('/users');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AnyRec | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const users = data || [];

  const openCreate = () => { setEditing(null); setForm(emptyForm); setOpen(true); };
  const openEdit = (u: AnyRec) => { setEditing(u); setForm({ name: u.name, email: u.email, password: '', role: u.role, active: u.active }); setOpen(true); };

  const save = async () => {
    if (form.name.trim().length < 2) return push('Name is required.', 'error');
    const passwordOk = (p: string) => p.length >= 8 && /[A-Za-z]/.test(p) && /[0-9]/.test(p);
    if (!editing) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return push('Enter a valid email address.', 'error');
      if (!passwordOk(form.password)) return push('Password must be at least 8 characters and contain a letter and a number.', 'error');
    } else if (form.password && !passwordOk(form.password)) {
      return push('New password must be at least 8 characters and contain a letter and a number.', 'error');
    }
    setSaving(true);
    try {
      if (editing) {
        const payload: AnyRec = { name: form.name.trim(), role: form.role, active: form.active };
        if (form.password) payload.password = form.password;
        await api.patch(`/users/${editing.id}`, payload);
        push(`User ${editing.email} updated.${form.password ? ' Their other sessions were signed out.' : ''}`);
        if (editing.id === me?.id && form.password) {
          // The current session stays valid; nothing else to do here.
        }
      } else {
        await api.post('/users', { name: form.name.trim(), email: form.email.trim(), password: form.password, role: form.role });
        push(`User ${form.email.trim().toLowerCase()} created.`);
      }
      setOpen(false);
      reload();
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader title="Staff & Users" subtitle="Create staff logins and assign roles. Roles are enforced on the backend for every API request." actions={<Button onClick={openCreate}><UserPlus className="h-4 w-4" /> Add user</Button>} />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {ROLES.map((r) => (
          <div key={r} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-bold text-brand-900"><ShieldCheck className="h-4 w-4 text-brand-600" /> {ROLE_LABELS[r]}</div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{ROLE_DESCRIPTIONS[r]}</p>
            <div className="mt-2 text-[11px] font-semibold text-slate-600">{users.filter((u) => u.role === r && u.active).length} active user(s)</div>
          </div>
        ))}
      </div>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card title="User accounts" subtitle={`${users.length} account(s)`}>
        {loading && !data ? <LoadingBlock /> : (
          <div className="table-wrap">
            <table className="table min-w-[860px]">
              <thead><tr><th>Name</th><th>Email (login)</th><th>Role</th><th>Status</th><th>Created</th><th></th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><div className="font-semibold text-slate-800">{u.name}{u.id === me?.id && <span className="ml-1.5 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">You</span>}</div></td>
                    <td className="font-mono text-xs">{u.email}</td>
                    <td><Badge tone={u.role === 'OWNER' ? 'green' : 'slate'}>{ROLE_LABELS[u.role] || u.role}</Badge></td>
                    <td><Badge tone={u.active ? 'green' : 'red'}>{u.active ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="text-xs">{formatDate(u.createdAt)}</td>
                    <td className="text-right"><Button variant="ghost" size="sm" onClick={() => openEdit(u)}><Pencil className="h-3.5 w-3.5" /> Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-[11px] leading-relaxed text-slate-500">Users are never deleted so audit logs stay meaningful. Set a user Inactive to block login immediately and sign out all their other sessions. You cannot deactivate your own account or remove the last active Owner.</p>

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? `Edit ${editing.name}` : 'Add user'} subtitle={editing ? editing.email : 'The new user signs in with this email and password. Share the password securely and ask them to change it in My Account.'}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}><KeyRound className="h-4 w-4" /> {editing ? 'Save changes' : 'Create user'}</Button></>}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Full name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Email (login)"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} disabled={Boolean(editing)} /></Field>
          <Field label="Role" className="sm:col-span-2">
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </Select>
            <p className="mt-1.5 text-[11px] text-slate-500">{ROLE_DESCRIPTIONS[form.role]}</p>
          </Field>
          <Field label={editing ? 'New password (leave blank to keep current)' : 'Password'} hint="At least 8 characters with a letter and a number.">
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
          </Field>
          {editing && (
            <Field label="Account status">
              <Select value={form.active ? 'true' : 'false'} onChange={(e) => setForm({ ...form, active: e.target.value === 'true' })} disabled={editing.id === me?.id}>
                <option value="true">Active</option><option value="false">Inactive (block login, sign out sessions)</option>
              </Select>
            </Field>
          )}
        </div>
      </Modal>
    </div>
  );
}
