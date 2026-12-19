/**
 * Lazy-loaded strictly anonymous Registration & Login view.
 * Zero real-name, phone, email, or password recovery fields.
 * Identity is purely a local 152-bit Crockford Base32 recovery key with SHA-256 checksum.
 */
import {
  deriveIdentity,
  downloadRecoveryKeyFile,
  generateRecoveryKey,
  normalizeAndValidateKey,
  randomAnonNickname,
  type AnonAccount,
} from '../store/auth';
import { localDb } from '../store/idb';
import { AVATAR_GRADIENTS, cropAvatarToDataUrl } from './avatar';
import { clear, el, icon, ICONS } from './dom';

export interface AuthHost {
  invitedBy: string | null;
  toast: (text: string) => void;
  openPrivacy: () => void;
  onAuthenticated: (account: AnonAccount, sessionOnly: boolean) => void;
}

type AuthMode = 'register' | 'login';

export function renderAuthView(container: HTMLElement, host: AuthHost): void {
  let mode: AuthMode = 'register';
  let regStep: 'profile' | 'backup' = 'profile';
  let nickname = randomAnonNickname();
  let avatarColor = AVATAR_GRADIENTS[0];
  let avatarDataUrl: string | undefined;
  let sessionOnly = false;

  let pendingAccount: AnonAccount | null = null;
  let keySavedAck = false;
  let loginKeyDraft = '';
  let loginError = '';

  const redraw = () => {
    clear(container);

    const card = el('div', { className: 'rb-auth-card', role: 'region', 'aria-label': '匿名登录与注册' });

    // Editorial masthead header
    const brandRow = el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '8px', marginBottom: '20px' } },
      el('div', { className: 'rb-brand', style: { width: '50px', height: '50px', borderRadius: '14px', marginBottom: '2px' } }, icon(ICONS.bow, 26, 1.7)),
      el('h1', { style: { margin: '0', fontFamily: 'var(--font-serif)', fontStyle: 'italic', fontSize: '28px', fontWeight: '600', letterSpacing: '0.01em', lineHeight: '1.15' } }, 'Ribbon'),
      el('div', { style: { fontSize: '11px', letterSpacing: '0.2em', color: 'var(--text-3)' } }, '丝带画报 · ATELIER'),
      el('p', { style: { margin: '2px 0 0', fontSize: '12.5px', color: 'var(--text-2)' } }, '完全匿名 · 无需手机、邮箱或实名'),
      host.invitedBy
        ? el(
            'span',
            { className: 'rb-chip', style: { background: 'var(--accent-soft)', color: 'var(--accent)', cursor: 'default' } },
            `受邀加入 · 邀请码 ${host.invitedBy}`
          )
        : null
    );
    card.appendChild(brandRow);

    // Mode switch tabs (hidden on backup confirmation step)
    if (regStep === 'profile') {
      const seg = el(
        'div',
        { className: 'rb-seg', style: { marginBottom: '16px' } },
        el(
          'button',
          {
            className: 'rb-seg-btn press',
            type: 'button',
            'data-active': mode === 'register' ? '1' : '0',
            onClick: () => {
              mode = 'register';
              loginError = '';
              redraw();
            },
          },
          '匿名注册'
        ),
        el(
          'button',
          {
            className: 'rb-seg-btn press',
            type: 'button',
            'data-active': mode === 'login' ? '1' : '0',
            onClick: () => {
              mode = 'login';
              redraw();
            },
          },
          '密钥登录'
        )
      );
      card.appendChild(seg);
    }

    if (mode === 'register' && regStep === 'profile') {
      const preview = el('div', {
        className: 'rb-avatar',
        style: { width: '72px', height: '72px', flex: '0 0 72px', background: avatarColor, fontSize: '26px', overflow: 'hidden' },
      });
      const refreshPreview = () => {
        clear(preview);
        preview.style.background = avatarColor;
        if (avatarDataUrl) {
          preview.appendChild(el('img', { className: 'rb-avatar-img', src: avatarDataUrl, alt: '头像预览' }));
        } else {
          preview.textContent = (nickname.trim() || 'R').slice(0, 1);
        }
      };
      refreshPreview();

      const fileIn = el('input', {
        type: 'file',
        accept: 'image/*',
        hidden: true,
        onChange: async () => {
          const f = fileIn.files?.[0];
          fileIn.value = '';
          if (!f) return;
          try {
            avatarDataUrl = await cropAvatarToDataUrl(f);
            redraw();
            host.toast('头像已裁剪并自动剥离 EXIF/GPS');
          } catch (err) {
            host.toast(err instanceof Error ? err.message : '头像处理失败');
          }
        },
      });

      const swatches = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '7px', marginTop: '6px' } });
      AVATAR_GRADIENTS.forEach((grad) => {
        const b = el('button', {
          type: 'button',
          className: 'rb-swatch press',
          'aria-label': '选择头像底色',
          'data-active': !avatarDataUrl && avatarColor === grad ? '1' : '0',
          style: { background: grad },
          onClick: () => {
            avatarColor = grad;
            avatarDataUrl = undefined;
            refreshPreview();
            Array.from(swatches.children).forEach((c) => {
              (c as HTMLElement).dataset.active = c === b ? '1' : '0';
            });
          },
        });
        swatches.appendChild(b);
      });

      const nickIn = el('input', {
        className: 'rb-input',
        value: nickname,
        maxLength: 24,
        placeholder: '输入任意匿名昵称…',
        onInput: () => {
          nickname = nickIn.value;
          if (!avatarDataUrl) refreshPreview();
        },
      });

      const sessionCb = el('input', {
        type: 'checkbox',
        checked: sessionOnly,
        onChange: () => {
          sessionOnly = sessionCb.checked;
        },
      });

      const createBtn = el(
        'button',
        {
          className: 'rb-btn-primary press',
          type: 'button',
          style: { width: '100%', height: '42px', fontSize: '14px', marginTop: '6px' },
          onClick: async () => {
            createBtn.disabled = true;
            try {
              const recoveryKey = await generateRecoveryKey();
              const parsed = await normalizeAndValidateKey(recoveryKey);
              if (!parsed) throw new Error('密钥生成失败');
              const id = await deriveIdentity(parsed.seed);
              const finalName = nickname.trim() || randomAnonNickname();
              pendingAccount = {
                accountId: id.accountId,
                recoveryKey: parsed.formatted,
                createdDate: new Date().toISOString().slice(0, 10),
                displayName: finalName,
                handle: id.defaultHandle,
                bio: '欢迎交流穿搭、妆教与日常灵感 🎀',
                avatarColor,
                avatarDataUrl,
                inviteCode: id.defaultInviteCode,
              };
              keySavedAck = false;
              regStep = 'backup';
              redraw();
            } catch (err) {
              host.toast(err instanceof Error ? err.message : '创建失败');
              createBtn.disabled = false;
            }
          },
        },
        icon(ICONS.key, 17),
        '创建匿名身份'
      );

      card.append(
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '14px' } },
          preview,
          el(
            'div',
            { style: { flex: '1', minWidth: '0' } },
            el(
              'div',
              { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
              el('button', { type: 'button', className: 'rb-btn-soft press', style: { height: '30px', fontSize: '12px' }, onClick: () => fileIn.click() }, icon(ICONS.camera, 14), '上传头像'),
              avatarDataUrl
                ? el('button', {
                    type: 'button',
                    className: 'rb-chip press',
                    onClick: () => {
                      avatarDataUrl = undefined;
                      redraw();
                    },
                  }, '恢复纯色')
                : null
            ),
            swatches,
            fileIn
          )
        ),
        el(
          'div',
          { className: 'rb-field' },
          el('label', null, '匿名昵称（无需真实姓名）'),
          el(
            'div',
            { style: { display: 'flex', gap: '8px' } },
            nickIn,
            el(
              'button',
              {
                type: 'button',
                className: 'rb-btn-soft press',
                style: { flex: '0 0 auto' },
                title: '随机生成昵称',
                onClick: () => {
                  nickname = randomAnonNickname();
                  nickIn.value = nickname;
                  if (!avatarDataUrl) refreshPreview();
                },
              },
              icon(ICONS.shuffle, 15),
              '随机'
            )
          )
        ),
        el(
          'label',
          { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-2)', margin: '6px 0 12px', cursor: 'pointer' } },
          sessionCb,
          '仅本次会话（关闭浏览器后自动退出）'
        ),
        createBtn
      );
    } else if (mode === 'register' && regStep === 'backup' && pendingAccount) {
      const acc = pendingAccount;
      const enterBtn = el(
        'button',
        {
          className: 'rb-btn-primary press',
          type: 'button',
          disabled: !keySavedAck,
          style: { flex: '1', height: '42px', opacity: keySavedAck ? '1' : '0.48' },
          onClick: () => {
            if (!keySavedAck) return;
            host.onAuthenticated(acc, sessionOnly);
          },
        },
        '进入 Ribbon'
      );

      const ackCb = el('input', {
        type: 'checkbox',
        checked: keySavedAck,
        onChange: () => {
          keySavedAck = ackCb.checked;
          enterBtn.disabled = !keySavedAck;
          enterBtn.style.opacity = keySavedAck ? '1' : '0.48';
        },
      });

      card.append(
        el(
          'div',
          { style: { fontSize: '13px', fontWeight: '700', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--e2ee)' } },
          icon(ICONS.shield, 16, 2.2),
          '请保存你的唯一匿名恢复密钥'
        ),
        el(
          'div',
          { style: { fontSize: '12px', color: 'var(--text-2)', marginBottom: '10px' } },
          `昵称：${acc.displayName} · 匿名 ID：`,
          el('code', { style: { fontFamily: 'var(--mono)' } }, acc.accountId)
        ),
        el('div', { className: 'rb-key-box', 'data-testid': 'recovery-key' }, acc.recoveryKey),
        el(
          'div',
          { style: { display: 'flex', gap: '8px', margin: '10px 0 12px' } },
          el(
            'button',
            {
              type: 'button',
              className: 'rb-btn-soft press',
              style: { flex: '1' },
              onClick: async () => {
                await navigator.clipboard?.writeText(acc.recoveryKey).catch(() => {});
                host.toast('已复制匿名恢复密钥');
              },
            },
            icon(ICONS.copy, 15),
            '复制密钥'
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'rb-btn-soft press',
              style: { flex: '1' },
              onClick: () => {
                downloadRecoveryKeyFile(acc.recoveryKey, acc.accountId);
                host.toast('已下载 .txt 密钥备份');
              },
            },
            icon(ICONS.download, 15),
            '下载 .txt 备份'
          )
        ),
        el(
          'div',
          { style: { fontSize: '12px', lineHeight: '1.55', color: 'var(--danger)', background: 'rgba(220,38,38,0.08)', borderRadius: '12px', padding: '10px 12px', marginBottom: '12px' } },
          '系统不收集手机号、邮箱或任何实名信息。该密钥仅在你的设备本地生成且永不上传服务器，一旦丢失将无法找回账号。'
        ),
        el(
          'label',
          { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: '600', marginBottom: '14px', cursor: 'pointer' } },
          ackCb,
          '我已妥善保存我的匿名恢复密钥'
        ),
        el(
          'div',
          { style: { display: 'flex', gap: '8px' } },
          el(
            'button',
            {
              type: 'button',
              className: 'rb-btn-soft press',
              onClick: () => {
                regStep = 'profile';
                redraw();
              },
            },
            '返回'
          ),
          enterBtn
        )
      );
    } else {
      const keyIn = el('textarea', {
        className: 'rb-input',
        rows: 3,
        value: loginKeyDraft,
        placeholder: 'RB-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX',
        style: { fontFamily: 'var(--mono)', fontSize: '12.5px', letterSpacing: '0.04em', resize: 'none' },
        onInput: () => {
          loginKeyDraft = keyIn.value;
          if (loginError) {
            loginError = '';
            errEl.textContent = '';
          }
        },
      });
      const errEl = el('div', { style: { fontSize: '12px', color: 'var(--danger)', minHeight: '18px', marginTop: '4px' } }, loginError);

      const sessionCb = el('input', {
        type: 'checkbox',
        checked: sessionOnly,
        onChange: () => {
          sessionOnly = sessionCb.checked;
        },
      });

      const loginBtn = el(
        'button',
        {
          className: 'rb-btn-primary press',
          type: 'button',
          style: { width: '100%', height: '42px', fontSize: '14px', marginTop: '4px' },
          onClick: async () => {
            loginBtn.disabled = true;
            try {
              const parsed = await normalizeAndValidateKey(keyIn.value);
              if (!parsed) {
                loginError = '恢复密钥格式或校验位有误，请检查是否漏字或输入错误（支持忽略大小写与连字符）。';
                errEl.textContent = loginError;
                loginBtn.disabled = false;
                return;
              }
              const id = await deriveIdentity(parsed.seed);
              const existing = await localDb.getAccount(id.accountId);
              const account: AnonAccount = existing
                ? { ...existing, recoveryKey: parsed.formatted }
                : {
                    accountId: id.accountId,
                    recoveryKey: parsed.formatted,
                    createdDate: new Date().toISOString().slice(0, 10),
                    displayName: randomAnonNickname(),
                    handle: id.defaultHandle,
                    bio: '欢迎交流穿搭、妆教与日常灵感 🎀',
                    avatarColor: AVATAR_GRADIENTS[0],
                    inviteCode: id.defaultInviteCode,
                  };
              host.onAuthenticated(account, sessionOnly);
            } catch (err) {
              loginError = err instanceof Error ? err.message : '登录失败';
              errEl.textContent = loginError;
              loginBtn.disabled = false;
            }
          },
        },
        icon(ICONS.key, 17),
        '匿名登录'
      );

      card.append(
        el(
          'div',
          { className: 'rb-field', style: { marginBottom: '4px' } },
          el('label', null, '输入你的匿名恢复密钥'),
          keyIn,
          errEl
        ),
        el(
          'label',
          { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-2)', margin: '6px 0 12px', cursor: 'pointer' } },
          sessionCb,
          '一次性会话（关闭浏览器即退出，不留持久化会话标识）'
        ),
        loginBtn
      );
    }

    // Footer privacy link (accessible before login)
    card.append(
      el(
        'div',
        { style: { marginTop: '16px', paddingTop: '12px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: 'var(--text-3)' } },
        el('span', null, '0 追踪 Cookie · 严格 SFW 社区'),
        el(
          'button',
          {
            type: 'button',
            style: { color: 'var(--accent)', fontWeight: '600' },
            onClick: () => host.openPrivacy(),
          },
          '隐私政策与 Cookie 告知'
        )
      )
    );

    container.appendChild(card);
  };

  redraw();
}
