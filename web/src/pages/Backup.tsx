import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CloudDownload, DatabaseBackup, FileUp, History, RotateCcw } from 'lucide-react';
import { api, downloadWithAuth } from '../lib/api';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, PageHeader, useFetch, useToast } from '../components/ui';
import { errorMessage, formatDateTime, num } from '../lib/format';

type AnyRec = Record<string, any>;
type RestoreTarget = { kind: 'saved'; id: number; filename: string; createdAt?: string; sizeBytes?: number } | { kind: 'file'; filename: string; sizeBytes: number; backup: unknown };

function fileSize(bytes: unknown): string {
  const n = num(bytes);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

export default function Backup() {
  const { push } = useToast();
  const { data, loading, error, reload } = useFetch<AnyRec[]>('/backup');
  const syncFetch = useFetch<AnyRec[]>('/sync/logs?limit=25');
  const [creating, setCreating] = useState(false);
  const [tick, setTick] = useState(0);
  const [target, setTarget] = useState<RestoreTarget | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [downloading, setDownloading] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logs = data || [];

  useEffect(() => {
    if (tick > 0) { reload(); syncFetch.reload(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const create = async () => {
    setCreating(true);
    try {
      const log = await api.post<AnyRec>('/backup');
      push(`Backup created: ${log.filename} (${fileSize(log.sizeBytes)}).`);
      setTick((n) => n + 1);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  const download = async (log: AnyRec) => {
    setDownloading(log.id);
    try {
      await downloadWithAuth(`/backup/${log.id}/download`, log.filename);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setDownloading(null);
    }
  };

  const pickFile = (file: File | null) => {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) return push('Backup file is too large. Maximum is 50 MB.', 'error');
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (!parsed || parsed.format !== 'fruit-erp-backup' || parsed.version !== 1 || !parsed.tables) {
          return push('This file is not a valid FRUIT ERP backup (version 1).', 'error');
        }
        setConfirmText('');
        setTarget({ kind: 'file', filename: file.name, sizeBytes: file.size, backup: parsed });
      } catch {
        push('Could not read the backup file. It is not valid JSON.', 'error');
      }
      if (fileRef.current) fileRef.current.value = '';
    };
    reader.onerror = () => push('Could not read the selected file.', 'error');
    reader.readAsText(file);
  };

  const doRestore = async () => {
    if (!target) return;
    if (confirmText.trim() !== 'RESTORE') return push('Type RESTORE exactly to confirm.', 'error');
    setRestoring(true);
    try {
      const result = target.kind === 'saved'
        ? await api.post<AnyRec>('/backup/restore', { backupId: target.id, confirm: 'RESTORE' })
        : await api.post<AnyRec>('/backup/restore', { backup: target.backup, confirm: 'RESTORE' });
      setTarget(null);
      setConfirmText('');
      push(`Restore complete. Safety backup saved as ${result.safetyBackup}. All sessions were cleared — please log in again.`);
      window.setTimeout(() => window.dispatchEvent(new Event('fruit:unauthorized')), 900);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Backup & Restore"
        subtitle="Create downloadable JSON backups, restore from a saved backup or upload a backup file. Restore replaces all business data and clears every login session."
        actions={
          <>
            <Button variant="secondary" onClick={() => fileRef.current?.click()}><FileUp className="h-4 w-4" /> Restore from file</Button>
            <Button loading={creating} onClick={() => void create()}><DatabaseBackup className="h-4 w-4" /> Create backup now</Button>
            <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => pickFile(e.target.files?.[0] || null)} />
          </>
        }
      />

      <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <strong>Backup contents:</strong> users (including password hashes), customers, suppliers, products, purchases, FIFO lots, sales, payments, ledgers, returns, wastage, expenses, adjustments and audit logs. Login sessions, backup history and sync logs are excluded.
          <br /><strong>Restore safety:</strong> the server automatically takes a safety backup of current data before restoring. If the backup has no Owner account or is missing tables, restore is refused. All users must log in again after a restore.
        </div>
      </div>

      {error && !data && <ErrorBox message={error} onRetry={reload} />}
      <Card title="Saved backups" subtitle="Stored on the server in the backups folder. Download important backups and keep a copy on another device.">
        {loading && !data ? <LoadingBlock /> : logs.length === 0 ? (
          <EmptyState title="No backups yet" message="Click “Create backup now” to make your first backup. Scheduled backups also appear here when enabled in Settings." icon={<DatabaseBackup className="h-5 w-5" />} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[920px]">
              <thead><tr><th>File</th><th>Type</th><th>Status</th><th className="text-right">Size</th><th>Created</th><th>Created By</th><th></th></tr></thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td><div className="font-mono text-xs font-semibold text-slate-800">{log.filename}</div>{!log.available && <div className="text-[11px] font-semibold text-rose-600">File missing from disk</div>}</td>
                    <td><Badge tone={log.type === 'MANUAL' ? 'blue' : 'slate'}>{log.type === 'MANUAL' ? 'Manual' : 'Scheduled / safety'}</Badge></td>
                    <td><Badge tone={log.status === 'COMPLETED' ? 'green' : 'amber'}>{log.status || 'COMPLETED'}</Badge></td>
                    <td className="text-right whitespace-nowrap">{fileSize(log.sizeBytes)}</td>
                    <td className="whitespace-nowrap text-xs">{formatDateTime(log.createdAt)}</td>
                    <td className="text-xs">{log.createdBy?.name || 'Scheduler / System'}</td>
                    <td className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="sm" disabled={!log.available || downloading === log.id} onClick={() => void download(log)}><CloudDownload className="h-3.5 w-3.5" /> Download</Button>
                      <Button variant="ghost" size="sm" disabled={!log.available} onClick={() => { setConfirmText(''); setTarget({ kind: 'saved', id: log.id, filename: log.filename, createdAt: log.createdAt, sizeBytes: log.sizeBytes }); }}><RotateCcw className="h-3.5 w-3.5 text-rose-600" /> Restore</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="mt-5">
        <Card title="Recent offline billing sync log" subtitle="Server record of offline invoices received from devices. Synced = posted once; Conflict/Failed = not posted and shown on the device that created them.">
          {syncFetch.loading && !syncFetch.data ? <LoadingBlock /> : (syncFetch.data || []).length === 0 ? (
            <EmptyState title="No sync activity yet" message="Offline invoices appear here when a device syncs with the server." icon={<History className="h-5 w-5" />} />
          ) : (
            <div className="table-wrap">
              <table className="table min-w-[840px]">
                <thead><tr><th>Time</th><th>Client Txn ID</th><th>Invoice</th><th>Status</th><th>Message</th><th>User</th></tr></thead>
                <tbody>
                  {(syncFetch.data || []).map((s) => (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap text-xs">{formatDateTime(s.createdAt)}</td>
                      <td className="max-w-[220px] truncate font-mono text-[11px]">{s.clientTxnId || '—'}</td>
                      <td className="font-semibold text-slate-800">{s.invoiceNo || '—'}</td>
                      <td><Badge tone={s.status === 'SYNCED' ? 'green' : s.status === 'CONFLICT' ? 'amber' : 'red'}>{s.status}</Badge></td>
                      <td className="max-w-[280px] text-xs text-slate-500">{s.message || '—'}</td>
                      <td className="text-xs">{s.user?.name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(target)}
        onClose={() => { if (!restoring) { setTarget(null); setConfirmText(''); } }}
        title="Restore backup — this replaces all current data"
        subtitle={target ? `${target.filename} · ${fileSize(target.sizeBytes)}${target.kind === 'saved' && target.createdAt ? ` · created ${formatDateTime(target.createdAt)}` : ''}` : ''}
        size="md"
        footer={<><Button variant="secondary" onClick={() => { setTarget(null); setConfirmText(''); }} disabled={restoring}>Cancel</Button><Button variant="danger" loading={restoring} disabled={confirmText.trim() !== 'RESTORE'} onClick={() => void doRestore()}><RotateCcw className="h-4 w-4" /> Restore backup</Button></>}
      >
        <div className="space-y-3 text-sm">
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-relaxed text-rose-800">
            <strong>Warning:</strong> every customer, supplier, product, purchase, sale, payment, expense, stock lot and audit entry currently in the database will be deleted and replaced by the backup contents. The server first creates a safety backup of current data, so you can restore it if needed. Every user is signed out and must log in again with the credentials stored in the backup.
          </div>
          {target?.kind === 'file' && <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">Uploaded file validated as a FRUIT ERP backup (version 1).</div>}
          <Field label="Type RESTORE to confirm" hint="This extra step prevents accidental restores.">
            <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="RESTORE" autoComplete="off" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
