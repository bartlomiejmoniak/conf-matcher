import type { AccountState } from '../useAccount';
import type { SyncStatus } from '../lib/sync';
import { ICON, RefreshCw } from './Icons';

const SAYS: Record<SyncStatus, string> = {
  synced: 'Synced',
  waiting: 'Not synced yet',
  syncing: 'Syncing',
  offline: 'Offline, changes saved on this device',
  failed: 'Sync failed',
};

/** The header's account corner: who is signed in, whether their work is safe, and a way to make sure. */
export function AccountBar({ account, active, open }: { account: AccountState; active: boolean; open: () => void }) {
  const { presence, user, status } = account;
  if (presence === 'loading') return null;

  return (
    <>
      {(user || presence === 'away') && (
        <span role="status" className="cg-muted" style={{ fontSize: 11, marginLeft: 8, color: status === 'failed' ? 'var(--color-accent-700)' : undefined }}>
          {user ? SAYS[status] : SAYS.offline}
        </span>
      )}
      {user && (
        <button type="button" className="btn btn-secondary" onClick={() => void account.syncNow()} disabled={status === 'syncing'} style={{ fontSize: 12, padding: '6px 10px' }}>
          <RefreshCw size={ICON} />
          Sync now
        </button>
      )}
      <button
        type="button"
        className={user ? 'btn btn-ghost' : 'btn btn-secondary'}
        onClick={open}
        aria-current={active ? 'page' : undefined}
        style={{ fontSize: user ? 13 : 12, padding: user ? undefined : '6px 10px', maxWidth: 180, textDecoration: active && user ? 'underline' : undefined, textUnderlineOffset: 4 }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {user ? user.name : presence === 'away' ? 'Account' : 'Sign in'}
        </span>
      </button>
    </>
  );
}
