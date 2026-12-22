import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { StateView } from './components/ui/StateView';

function RoutePlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-8">
      <header className="mb-6 border-b border-[var(--color-border-divider)] pb-4">
        <h1 className="text-[1.375rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
          {title}
        </h1>
        <p className="mt-1 text-[0.875rem] text-[var(--color-text-secondary)]">
          Sistem kasir kedai kopi POS01
        </p>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1">
        <StateView status="empty" title={title} description={description} />
      </main>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/pos" replace />} />
        <Route
          path="/pos"
          element={
            <RoutePlaceholder
              title="Layar Kasir"
              description="Modul kasir belum dimuat pada tahap fondasi ini."
            />
          }
        />
        <Route
          path="/m/:tableCode"
          element={
            <RoutePlaceholder
              title="Menu Meja"
              description="Modul pemesanan QR meja belum dimuat pada tahap fondasi ini."
            />
          }
        />
        <Route
          path="/kds"
          element={
            <RoutePlaceholder
              title="Layar Dapur dan Bar"
              description="Modul antrean stasiun KDS belum dimuat pada tahap fondasi ini."
            />
          }
        />
        <Route
          path="/admin"
          element={
            <RoutePlaceholder
              title="Admin Back-Office"
              description="Modul pengaturan dan inventory belum dimuat pada tahap fondasi ini."
            />
          }
        />
        <Route
          path="*"
          element={
            <RoutePlaceholder
              title="Halaman tidak ditemukan"
              description="Periksa kembali alamat rute yang dibuka."
            />
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
