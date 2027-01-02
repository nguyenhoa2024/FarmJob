import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import type { Server, NvcProfile, FetchJobsResult, Device } from '../types/api.ts';
import { Dialog } from '../components/Dialog.tsx';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  SELECT_CLS,
  TableSkeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

export function ServersScreen() {
  const { t, tError, pushToast } = useApp();

  const [servers, setServers] = useState<Server[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addKey, setAddKey] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  // Fetch dialog
  const [fetchOpen, setFetchOpen] = useState(false);
  const [fetchServerId, setFetchServerId] = useState('');
  const [fetchUid, setFetchUid] = useState('');
  const [fetchDeviceId, setFetchDeviceId] = useState('');
  const [fetchCategory, setFetchCategory] = useState('');
  const [fetchLimit, setFetchLimit] = useState(10);
  const [fetchBusy, setFetchBusy] = useState(false);
  const [fetchResult, setFetchResult] = useState<FetchJobsResult | null>(null);

  // Profile
  const [profileOpen, setProfileOpen] = useState(false);
  const [profile, setProfile] = useState<NvcProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  // Devices for device picker
  const [devices, setDevices] = useState<Device[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getServers();
      setServers(res.items);
    } catch (err) {
      setError(tError(err));
    } finally {
      setLoading(false);
    }
  }, [tError]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    apiClient.request<{ items: Device[] }>('GET', '/devices?page_size=200').then(r => setDevices(r.items)).catch(() => {});
  }, []);

  const handleAdd = async () => {
    setAddBusy(true);
    try {
      await apiClient.createServer({ name: addName, api_key: addKey || undefined });
      pushToast({ kind: 'success', message: 'Server đã thêm' });
      setAddOpen(false);
      setAddName('');
      setAddKey('');
      void load();
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    } finally {
      setAddBusy(false);
    }
  };

  const handleToggle = async (srv: Server) => {
    try {
      await apiClient.patchServer(srv.id, { enabled: !srv.enabled });
      void load();
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    }
  };

  const handleDelete = async (srv: Server) => {
    if (!confirm(`Xóa server "${srv.name}"?`)) return;
    try {
      await apiClient.deleteServer(srv.id);
      pushToast({ kind: 'success', message: 'Đã xóa' });
      void load();
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    }
  };

  const handleFetch = async () => {
    setFetchBusy(true);
    setFetchResult(null);
    try {
      const result = await apiClient.fetchServerJobs(fetchServerId, {
        uid: fetchUid,
        device_id: fetchDeviceId,
        category: fetchCategory || undefined,
        limit: fetchLimit,
      });
      setFetchResult(result);
      pushToast({ kind: 'success', message: `Đã lấy ${result.created} job mới` });
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
    } finally {
      setFetchBusy(false);
    }
  };

  const handleProfile = async (serverId: string) => {
    setProfileLoading(true);
    setProfile(null);
    setProfileOpen(true);
    try {
      const p = await apiClient.getServerProfile(serverId);
      setProfile(p);
    } catch (err) {
      pushToast({ kind: 'error', message: tError(err), requestId: err instanceof ApiError ? err.requestId : null });
      setProfileOpen(false);
    } finally {
      setProfileLoading(false);
    }
  };

  const openFetch = (serverId: string) => {
    setFetchServerId(serverId);
    setFetchUid('');
    setFetchDeviceId('');
    setFetchCategory('');
    setFetchLimit(10);
    setFetchResult(null);
    setFetchOpen(true);
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto gap-4 p-4 mx-auto max-w-4xl w-full">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">Servers</h1>
        <div className="flex gap-2">
          <Button onClick={() => void load()}>
            <IconRefresh width={14} height={14} />
          </Button>
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            + Thêm Server
          </Button>
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={3} cols={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : servers.length === 0 ? (
        <EmptyState title="Chưa có server" description="Thêm server nhiemvucheo.com để bắt đầu lấy job." />
      ) : (
        <div className={PANEL_CLS + ' overflow-x-auto'}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-xs text-[var(--fg-secondary)]">
                <th className="pb-2 font-medium">Tên</th>
                <th className="pb-2 font-medium">Loại</th>
                <th className="pb-2 font-medium">URL</th>
                <th className="pb-2 font-medium">API Key</th>
                <th className="pb-2 font-medium">Trạng thái</th>
                <th className="pb-2 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {servers.map((srv) => (
                <tr key={srv.id} className="border-b border-[var(--border)]">
                  <td className="py-3 pr-2 font-medium">{srv.name}</td>
                  <td className="py-3 pr-2 text-xs">{srv.type}</td>
                  <td className="py-3 pr-2 font-mono text-xs">{srv.base_url}</td>
                  <td className="py-3 pr-2">
                    <Badge tone={srv.has_api_key ? 'positive' : 'caution'}>
                      {srv.has_api_key ? 'Đã cấu hình' : 'Chưa có'}
                    </Badge>
                  </td>
                  <td className="py-3 pr-2">
                    <Badge tone={srv.enabled ? 'positive' : 'neutral'}>
                      {srv.enabled ? 'Bật' : 'Tắt'}
                    </Badge>
                  </td>
                  <td className="py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <Button compact onClick={() => handleToggle(srv)}>
                        {srv.enabled ? 'Tắt' : 'Bật'}
                      </Button>
                      <Button compact variant="primary" disabled={!srv.has_api_key || !srv.enabled} onClick={() => openFetch(srv.id)}>
                        Lấy Job
                      </Button>
                      <Button compact disabled={!srv.has_api_key} onClick={() => void handleProfile(srv.id)}>
                        Số dư
                      </Button>
                      <Button compact variant="danger" onClick={() => void handleDelete(srv)}>
                        Xóa
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Server Dialog */}
      <Dialog
        open={addOpen}
        title="Thêm Server"
        closeLabel="Đóng"
        busy={addBusy}
        onClose={() => setAddOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-sm font-medium">Tên</label>
            <input
              className={INPUT_CLS}
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="NhiemVuCheo"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">API Key (nvc_sk_...)</label>
            <input
              className={INPUT_CLS}
              type="password"
              value={addKey}
              onChange={(e) => setAddKey(e.target.value)}
              placeholder="nvc_sk_..."
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => setAddOpen(false)}>Hủy</Button>
            <Button variant="primary" disabled={!addName.trim() || addBusy} onClick={() => void handleAdd()}>
              Thêm
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Fetch Jobs Dialog */}
      <Dialog
        open={fetchOpen}
        title="Lấy Job từ NhiemVuCheo"
        closeLabel="Đóng"
        busy={fetchBusy}
        onClose={() => setFetchOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-sm font-medium">UID tài khoản</label>
            <input
              className={INPUT_CLS}
              value={fetchUid}
              onChange={(e) => setFetchUid(e.target.value)}
              placeholder="61590999582595"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Thiết bị nhận job</label>
            <select
              className={SELECT_CLS}
              value={fetchDeviceId}
              onChange={(e) => setFetchDeviceId(e.target.value)}
            >
              <option value="">-- Chọn thiết bị --</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} {d.ip ? `(${d.ip})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Loại job</label>
            <select
              className={SELECT_CLS}
              value={fetchCategory}
              onChange={(e) => setFetchCategory(e.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="reaction">Reaction</option>
              <option value="comment">Comment</option>
              <option value="follow">Follow</option>
              <option value="share">Share</option>
              <option value="review">Review</option>
              <option value="join">Join Group</option>
              <option value="tiktok_like">TikTok Like</option>
              <option value="tiktok_comment">TikTok Comment</option>
              <option value="tiktok_follow">TikTok Follow</option>
              <option value="instagram_like">Instagram Like</option>
              <option value="instagram_comment">Instagram Comment</option>
              <option value="instagram_follow">Instagram Follow</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Số lượng</label>
            <input
              className={INPUT_CLS}
              type="number"
              min={1}
              max={50}
              value={fetchLimit}
              onChange={(e) => setFetchLimit(Number(e.target.value) || 10)}
            />
          </div>

          {fetchResult && (
            <div className="rounded border border-[var(--border)] bg-[var(--bg-secondary)] p-3 text-sm">
              <p>Đã lấy: <strong>{fetchResult.fetched}</strong> job</p>
              <p>Tạo mới: <strong>{fetchResult.created}</strong> job</p>
              {fetchResult.stopReason && (
                <p className="text-[var(--fg-secondary)]">Lý do dừng: {fetchResult.stopReason}</p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => setFetchOpen(false)}>Đóng</Button>
            <Button
              variant="primary"
              disabled={!fetchUid.trim() || !fetchDeviceId || fetchBusy}
              onClick={() => void handleFetch()}
            >
              {fetchBusy ? 'Đang lấy...' : 'Lấy Job'}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Profile Dialog */}
      <Dialog
        open={profileOpen}
        title="Tài khoản NhiemVuCheo"
        closeLabel="Đóng"
        busy={profileLoading}
        onClose={() => setProfileOpen(false)}
        maxWidthClass="max-w-sm"
      >
        {profileLoading ? (
          <div className="flex items-center justify-center py-6">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-[var(--border)] border-t-[var(--accent)]" />
          </div>
        ) : profile ? (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[var(--fg-secondary)]">Tên</span>
              <span className="font-medium">{profile.displayName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--fg-secondary)]">Username</span>
              <span className="font-mono">{profile.username}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--fg-secondary)]">Số dư</span>
              <span className="font-semibold text-green-600">{profile.walletXu.toLocaleString()} xu</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--fg-secondary)]">Đang chờ</span>
              <span>{profile.lockedXu.toLocaleString()} xu</span>
            </div>
            {profile.debtXu > 0 && (
              <div className="flex justify-between">
                <span className="text-[var(--fg-secondary)]">Nợ</span>
                <span className="text-red-500">{profile.debtXu.toLocaleString()} xu</span>
              </div>
            )}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
