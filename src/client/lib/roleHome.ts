import type { Role } from '../../shared/types';

const HOME_BY_ROLE: Record<Role, string> = {
  OWNER: '/admin/inventory',
  CASHIER: '/pos',
  BARISTA: '/kds',
  KITCHEN: '/kds',
};

// Which roles may open each staff area. Matches the AdminGuard, PosGuard and KdsGuard checks.
const AREAS: ReadonlyArray<{ base: string; roles: ReadonlyArray<Role> }> = [
  { base: '/admin', roles: ['OWNER'] },
  { base: '/pos', roles: ['OWNER', 'CASHIER'] },
  { base: '/kds', roles: ['OWNER', 'CASHIER', 'BARISTA', 'KITCHEN'] },
];

/** The screen a signed-in person starts on. */
export function roleHomePath(role: Role): string {
  return HOME_BY_ROLE[role];
}

/** True when `path` is inside a staff area the role may open. Whole path segments only. */
export function canOpenPath(role: Role, path: string): boolean {
  return AREAS.some(
    (area) =>
      area.roles.includes(role) && (path === area.base || path.startsWith(`${area.base}/`)),
  );
}

/**
 * Where to go after signing in. The page the person came from wins when their role may
 * open it. Anything else, including an external or protocol-relative address, falls back
 * to the role's own screen.
 */
export function landingPathAfterLogin(role: Role, from: unknown): string {
  if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')) {
    if (canOpenPath(role, from)) {
      return from;
    }
  }
  return roleHomePath(role);
}
