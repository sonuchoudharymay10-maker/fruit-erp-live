import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, Boxes, CloudOff, Leaf, LockKeyhole, ReceiptText, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { errorMessage } from '../lib/format';
import { Button, Field, Input } from '../components/ui';

export default function Login() {
  const { user, login, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) return <Navigate to="/" replace />;

  const from = (location.state as { from?: string } | null)?.from || '/';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = () => {
    setEmail('admin@fruiterp.local');
    setPassword('Owner@12345');
    setError('');
  };

  return (
    <div className="flex min-h-screen bg-mist">
      <div className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-brand-900 p-10 text-white lg:flex xl:p-14">
        <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-600/30 blur-3xl" />
        <div className="absolute -bottom-28 -left-20 h-96 w-96 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-500 shadow-lg">
            <Leaf className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-extrabold tracking-wider">FRUIT</div>
            <div className="text-xs font-medium text-brand-200">Wholesale Business ERP</div>
          </div>
        </div>
        <div className="relative">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-brand-300">Built for fruit wholesale</p>
          <h1 className="mt-3 text-4xl font-extrabold leading-tight xl:text-5xl">
            Buy right.
            <br />
            Sell fast.
            <br />
            Know your profit.
          </h1>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-brand-100/80">
            Lot-wise stock, FIFO costing, customer ledgers and offline billing in one place. Built for 50–60 bills a day and ready to grow.
          </p>
        </div>
        <div className="relative grid grid-cols-2 gap-3 text-xs">
          {[
            { icon: ReceiptText, title: 'Fast billing', text: 'Cash, UPI, bank, credit or split payments.' },
            { icon: Boxes, title: 'Actual KG stock', text: 'Every purchase becomes a FIFO lot.' },
            { icon: CloudOff, title: 'Offline billing', text: 'Bill without internet. Sync when it returns.' },
            { icon: BarChart3, title: 'True profit', text: 'FIFO cost, expenses and wastage, not guesswork.' },
          ].map((f) => (
            <div key={f.title} className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur">
              <f.icon className="mb-2 h-5 w-5 text-brand-300" />
              <div className="font-semibold text-white">{f.title}</div>
              <div className="mt-0.5 text-[11px] leading-relaxed text-brand-200/80">{f.text}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-900 text-white">
              <Leaf className="h-6 w-6" />
            </div>
            <div>
              <div className="text-xl font-extrabold tracking-wider text-brand-900">FRUIT</div>
              <div className="text-[11px] text-slate-500">Wholesale Business ERP</div>
            </div>
          </div>
          <div className="mb-6">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">Sign in to your business</h2>
            <p className="mt-1 text-sm text-slate-500">Use the account given by your owner or administrator.</p>
          </div>
          <form onSubmit={submit} className="card space-y-4 p-5 sm:p-6">
            {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</div>}
            <Field label="Email address">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@business.com" autoComplete="username" required autoFocus />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" required />
            </Field>
            <Button type="submit" loading={submitting} className="w-full py-2.5">
              <LockKeyhole className="h-4 w-4" /> Sign in
            </Button>
            {import.meta.env.DEV && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-brand-600" /> Demo Owner account
                </span>
                <button type="button" onClick={fillDemo} className="font-semibold text-brand-700 hover:underline">
                  Fill demo login
                </button>
              </div>
            )}
          </form>
          <p className="mt-5 text-center text-[11px] leading-relaxed text-slate-400">
            Protected by role-based access and secure sessions. Staff accounts cannot change financial history without an audit entry.
          </p>
        </div>
      </div>
    </div>
  );
}
