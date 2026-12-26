import { Link, Navigate, Route, Routes } from 'react-router-dom';

import { Machine } from '../figures/Machine';
import { hasReal } from '../lib/config';
import { AllowancePage, SpendPage } from './pages/Allowance';
import { KeysPage } from './pages/Keys';
import { PaymentsPage, ReceiptPage } from './pages/Payments';
import { PayPage } from './pages/Pay';
import { ProofPage } from './pages/Proof';
import { ProviderPage } from './pages/Provider';
import { RealPage } from './pages/Real';
import { ReceivePage } from './pages/Receive';
import { ShopPage } from './pages/Shop';
import { TabPage } from './pages/Tab';
import { Shell } from './Shell';
import { WalletProvider } from './wallet';

export default function AppRoutes() {
  return (
    <WalletProvider>
      <Routes>
        <Route path="/app" element={<Shell />}>
          <Route index element={<PayPage />} />
          <Route path="tab" element={<TabPage />} />
          <Route path="receive" element={<ReceivePage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="payments/:hash" element={<ReceiptPage />} />
          <Route path="shop" element={<ShopPage />} />
          <Route path="provider" element={<ProviderPage />} />
          <Route path="proof" element={<ProofPage />} />
          <Route path="keys" element={<KeysPage />} />
          <Route path="allowance" element={<AllowancePage />} />
          <Route path="spend" element={<SpendPage />} />
          <Route path="real" element={hasReal ? <RealPage /> : <Navigate to="/app" replace />} />
          <Route path="*" element={<Lost />} />
        </Route>
        <Route path="/proof" element={<Navigate to="/app/proof" replace />} />
        <Route path="/shop" element={<Navigate to="/app/shop" replace />} />
        <Route path="*" element={<Shell />}>
          <Route path="*" element={<Lost />} />
        </Route>
      </Routes>
    </WalletProvider>
  );
}

function Lost() {
  return (
    <div className="card empty lost">
      <div>
        <h1>Nothing in this jar</h1>
        <p>There is no page at this address. It may have a typing mistake.</p>
        <Link className="btn" to="/app">
          Pay a code
        </Link>
      </div>
      <Machine moment="rest" label="An empty jar" />
    </div>
  );
}
