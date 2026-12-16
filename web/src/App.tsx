import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, roleCan, useAuth } from './lib/auth';
import { SyncProvider } from './lib/sync';
import { ToastProvider } from './components/ui';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Billing from './pages/Billing';
import Invoices from './pages/Invoices';
import Customers from './pages/Customers';
import CustomerPayments from './pages/CustomerPayments';
import Suppliers from './pages/Suppliers';
import SupplierPayments from './pages/SupplierPayments';
import Purchases from './pages/Purchases';
import Products from './pages/Products';
import Inventory from './pages/Inventory';
import StockMovements from './pages/StockMovements';
import Wastage from './pages/Wastage';
import Expenses from './pages/Expenses';
import Accounting from './pages/Accounting';
import Reports from './pages/Reports';
import StaffUsers from './pages/StaffUsers';
import Settings from './pages/Settings';
import Backup from './pages/Backup';

function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="text-center">
        <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-brand-200 border-t-brand-700" />
        <p className="text-sm font-medium text-slate-500">Loading FRUIT ERP…</p>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Splash />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

function Page({ area, children }: { area: string; children: ReactNode }) {
  const { user } = useAuth();
  if (!roleCan(user?.role, area)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <SyncProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route
                element={
                  <RequireAuth>
                    <Layout />
                  </RequireAuth>
                }
              >
                <Route path="/" element={<Dashboard />} />
                <Route path="/billing" element={<Page area="billing"><Billing /></Page>} />
                <Route path="/invoices" element={<Page area="invoices"><Invoices /></Page>} />
                <Route path="/customers" element={<Page area="customers"><Customers /></Page>} />
                <Route path="/customer-payments" element={<Page area="customerPayments"><CustomerPayments /></Page>} />
                <Route path="/suppliers" element={<Page area="suppliers"><Suppliers /></Page>} />
                <Route path="/supplier-payments" element={<Page area="supplierPayments"><SupplierPayments /></Page>} />
                <Route path="/purchases" element={<Page area="purchases"><Purchases /></Page>} />
                <Route path="/products" element={<Page area="products"><Products /></Page>} />
                <Route path="/inventory" element={<Page area="inventory"><Inventory /></Page>} />
                <Route path="/stock-movements" element={<Page area="movements"><StockMovements /></Page>} />
                <Route path="/wastage" element={<Page area="wastage"><Wastage /></Page>} />
                <Route path="/expenses" element={<Page area="expenses"><Expenses /></Page>} />
                <Route path="/accounting" element={<Page area="accounting"><Accounting /></Page>} />
                <Route path="/reports" element={<Page area="reports"><Reports /></Page>} />
                <Route path="/staff" element={<Page area="staff"><StaffUsers /></Page>} />
                <Route path="/settings" element={<Page area="settings"><Settings /></Page>} />
                <Route path="/backup" element={<Page area="backup"><Backup /></Page>} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </SyncProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
