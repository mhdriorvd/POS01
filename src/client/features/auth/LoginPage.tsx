import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SignIn, WarningCircle } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { ApiError, authApi, type PublicUserDto } from '../../lib/api';

export interface LoginPageProps {
  onLoginSuccess: (user: PublicUserDto) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Masuk | POS01';
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError('');

    const trimmedEmail = email.trim();
    let nextEmailError = '';
    let nextPasswordError = '';

    if (!trimmedEmail) {
      nextEmailError = 'Email wajib diisi.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      nextEmailError = 'Format email tidak valid.';
    }

    if (!password) {
      nextPasswordError = 'Kata sandi wajib diisi.';
    }

    setEmailError(nextEmailError);
    setPasswordError(nextPasswordError);

    if (nextEmailError || nextPasswordError) {
      return;
    }

    setSubmitting(true);
    try {
      const result = await authApi.login(trimmedEmail, password);
      onLoginSuccess(result.user);

      const stateFrom = (location.state as { from?: string } | null)?.from;
      if (result.user.role === 'OWNER') {
        const target =
          typeof stateFrom === 'string' &&
          (stateFrom === '/admin' || stateFrom.startsWith('/admin/'))
            ? stateFrom
            : '/admin/inventory';
        navigate(target, { replace: true });
      } else {
        navigate('/pos', { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
      } else {
        setServerError('Gagal masuk ke sistem. Periksa koneksi lalu coba lagi.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--color-canvas)] px-4 py-8">
      <main
        id="main-content"
        tabIndex={-1}
        className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6 md:p-8"
      >
        <div className="mb-6 space-y-1 border-b border-[var(--color-border-divider)] pb-5">
          <p className="text-[0.8125rem] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
            [LOGO KAFE]
          </p>
          <h1 className="text-[1.375rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Masuk ke POS01
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Gunakan email dan kata sandi akun pemilik untuk mengelola menu, stok, dan pengaturan outlet.
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {serverError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{serverError}</span>
            </div>
          ) : null}

          <LabeledInput
            id="login-email"
            label="Email"
            type="email"
            autoComplete="email"
            placeholder="nama@outlet.id"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (emailError) setEmailError('');
            }}
            error={emailError}
            disabled={submitting}
          />

          <LabeledInput
            id="login-password"
            label="Kata sandi"
            type="password"
            autoComplete="current-password"
            placeholder="Masukkan kata sandi"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (passwordError) setPasswordError('');
            }}
            error={passwordError}
            disabled={submitting}
          />

          <div className="pt-2">
            <Button
              type="submit"
              variant="primary"
              size="lg"
              fullWidth
              disabled={submitting}
            >
              <SignIn size={20} weight="regular" aria-hidden="true" />
              <span>{submitting ? 'Memproses masuk...' : 'Masuk ke sistem'}</span>
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
