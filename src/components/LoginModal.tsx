import React, { useState } from 'react';
import { X, LogIn, LogOut } from 'lucide-react';
import { PLATFORM_LIST } from '@shared/platforms';
import type { PlatformAccountState, PlatformId } from '@shared/types';

interface LoginModalProps {
  accounts: Record<PlatformId, PlatformAccountState>;
  onClose: () => void;
  onAccountsChanged: (next: Record<PlatformId, PlatformAccountState>) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  accounts,
  onClose,
  onAccountsChanged,
}) => {
  const [busyPlatform, setBusyPlatform] = useState<PlatformId | null>(null);

  const handleLogin = async (platform: PlatformId) => {
    setBusyPlatform(platform);
    try {
      const updated = await window.syncview.openPlatformLogin(platform);
      onAccountsChanged({ ...accounts, [platform]: updated });
    } finally {
      setBusyPlatform(null);
    }
  };

  const handleLogout = async (platform: PlatformId) => {
    setBusyPlatform(platform);
    try {
      const updated = await window.syncview.logoutPlatform(platform);
      onAccountsChanged({ ...accounts, [platform]: updated });
    } finally {
      setBusyPlatform(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>多平台账号登录管理</h3>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: '0 0 12px', color: 'var(--muted)', fontSize: 12, lineHeight: 1.5 }}>
          点击登录会弹出该平台官方登录窗口，Cookie 仅使用系统加密保存在本机，不会上传到任何第三方服务器。
          登录后可解锁原画画质、同步平台关注列表，并在观看时自动上报进房记录（也可切换为内嵌网页模式直接互动）。
        </p>

        <div className="account-list">
          {PLATFORM_LIST.map((plat) => {
            const acc = accounts[plat.id];
            const isBusy = busyPlatform === plat.id;
            return (
              <div className="account-item" key={plat.id}>
                <div className="account-info">
                  <span className="plat-badge" style={{ backgroundColor: plat.color }}>
                    {plat.name}
                  </span>
                  <div>
                    <div style={{ fontWeight: 600 }}>{plat.name}直播</div>
                    <div className={`account-status ${acc?.loggedIn ? 'on' : ''}`}>
                      {acc?.loggedIn ? `已登录：${acc.nickname}` : '未登录'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {acc?.loggedIn ? (
                    <>
                      <button
                        className="btn sm"
                        disabled={isBusy}
                        onClick={() => void handleLogin(plat.id)}
                      >
                        重登
                      </button>
                      <button
                        className="btn sm danger"
                        disabled={isBusy}
                        onClick={() => void handleLogout(plat.id)}
                      >
                        <LogOut size={13} />
                        退出
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn sm primary"
                      disabled={isBusy}
                      onClick={() => void handleLogin(plat.id)}
                    >
                      <LogIn size={13} />
                      {isBusy ? '等待登录…' : '打开登录'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
