import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SignIn, Storefront, WarningCircle } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { ApiError, authApi, type LoginBrandingDto, type PublicUserDto } from '../../lib/api';
import { useLoginBranding } from './loginBranding';

export interface LoginPageProps {
  onLoginSuccess: (user: PublicUserDto) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function OutletMark({ branding }: { branding: LoginBrandingDto | null }) {
  const [logoFailed, setLogoFailed] = useState(false);
  const logoUrl = branding?.logoUrl ?? null;

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  if (logoUrl && !logoFailed) {
    return (
      <img
        src={logoUrl}
        alt={`${branding?.name ?? 'Outlet'} logo`}
        width={56}
        height={56}
        onError={() => setLogoFailed(true)}
        className="h-14 w-14 shrink-0 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] object-contain p-1"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]"
    >
      <Storefront size={28} weight="regular" />
    </span>
  );
}

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const branding = useLoginBranding();

  useEffect(() => {
    document.title = 'Sign in | POS01';
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError('');

    const trimmedEmail = email.trim();
    let nextEmailError = '';
    let nextPasswordError = '';

    if (!trimmedEmail) {
      nextEmailError = 'Enter your email.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      nextEmailError = "That email address isn't valid.";
    }

    if (!password) {
      nextPasswordError = 'Enter your password.';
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
        setServerError("Couldn't sign in. Check your connection and try again.");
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
        <div className="mb-6 border-b border-[var(--color-border-divider)] pb-5">
          <div className="flex items-center gap-3">
            <OutletMark branding={branding} />
            <div className="min-w-0">
              <p className="truncate text-[1.0625rem] font-bold leading-snug text-[var(--color-text-primary)]">
                {branding?.name ?? 'POS01'}
              </p>
              <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                {branding ? 'POS01 point of sale' : 'Point of sale'}
              </p>
            </div>
          </div>
          <h1 className="mt-5 text-[1.375rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Sign in to your account
          </h1>
          <p className="mt-1 text-[0.875rem] leading-relaxed text-[var(--color-text-secondary)]">
            Use your account email and password. Owners go to the admin panel, staff go straight to the cashier screen.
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
            placeholder="name@outlet.id"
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
            label="Password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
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
              <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
