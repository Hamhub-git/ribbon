/**
 * Lazy-loaded Telegram-grade Privacy Policy, Cookie/Telemetry Audit, and Data Minimization modal.
 * Loaded strictly on demand via dynamic `import('./privacy')` so it adds 0 bytes to first paint.
 */
import type { Store } from '../store/fsm';
import { localDb, type StorageAudit } from '../store/idb';
import {
  coarseToday,
  POLICY_DATE,
  POLICY_VERSION,
  saveConsent,
  savePrivacySettings,
  type PrivacySettings,
  type RetentionDays,
  type SecretTtlOption,
} from '../store/privacy';
import { clear, el, icon, ICONS } from './dom';

export type PrivacyTab = 'policy' | 'cookies' | 'data';

export interface PrivacyHost {
  showModal(nodes: Node[]): void;
  closeModal(): void;
  toast(text: string): void;
  onClearedSecrets(): void;
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function openPrivacyModal(
  host: PrivacyHost,
  store: Store,
  initialTab: PrivacyTab = 'policy'
): void {
  let activeTab: PrivacyTab = initialTab;
  const content = el('div', { style: { marginTop: '14px' } });

  const header = el(
    'div',
    { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
    el(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700', fontSize: '16px' } },
      el('span', { style: { color: 'var(--e2ee)', display: 'inline-flex' } }, icon(ICONS.shield, 19, 2.1)),
      '隐私与数据安全'
    ),
    el(
      'button',
      { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => host.closeModal() },
      icon(ICONS.close, 19)
    )
  );

  const tabs: Array<{ id: PrivacyTab; label: string }> = [
    { id: 'policy', label: '隐私政策' },
    { id: 'cookies', label: 'Cookie 与埋点' },
    { id: 'data', label: '数据最小化与导出' },
  ];
  const tabBtns = new Map<PrivacyTab, HTMLButtonElement>();
  const tabBar = el('div', { className: 'rb-chips' });
  for (const t of tabs) {
    const b = el(
      'button',
      {
        className: 'rb-chip press',
        'data-active': t.id === activeTab ? '1' : '0',
        onClick: () => {
          activeTab = t.id;
          for (const [k, btn] of tabBtns) btn.dataset.active = k === activeTab ? '1' : '0';
          renderTab();
        },
      },
      t.label
    );
    tabBtns.set(t.id, b);
    tabBar.appendChild(b);
  }

  const updatePrivacy = (patch: Partial<PrivacySettings>, msg: string) => {
    const next = { ...store.get().privacy, ...patch, stripImageExif: true as const };
    savePrivacySettings(next);
    store.patch({ privacy: next });
    host.toast(msg);
  };

  const renderPolicy = () => {
    const box = el('div', { className: 'rb-policy' });
    box.append(
      el(
        'div',
        { className: 'rb-card', style: { background: 'var(--e2ee-soft)', borderColor: 'transparent', padding: '12px 14px', marginBottom: '12px' } },
        el('strong', { style: { color: 'var(--e2ee)', fontSize: '13px' } }, '核心原则（Telegram 级最小化）'),
        el('p', { style: { margin: '4px 0 0', fontSize: '12.5px' } }, `版本 v${POLICY_VERSION} · 更新日期 ${POLICY_DATE}。Ribbon 不出售用户数据、不投放行为广告、不接入任何第三方分析/埋点 SDK，document.cookie 默认为空（0 个追踪 Cookie）。`)
      ),
      el('h4', null, '1. 我们收集与绝不收集的数据'),
      el(
        'table',
        { className: 'rb-table' },
        el('thead', null, el('tr', null, el('th', null, '类别'), el('th', null, '范围与处理方式'))),
        el(
          'tbody',
          null,
          el('tr', null, el('td', null, el('strong', { style: { color: 'var(--e2ee)' } }, '零收集项')), el('td', null, '手机号、实名证件、通讯录、精准 GPS、IMEI/IDFA、广告 ID、第三方 Cookie、跨站行为画像、1v1 私密聊天明文。')),
          el('tr', null, el('td', null, el('strong', null, '仅存本机')), el('td', null, '主题偏好、隐私同意记录（仅存 YYYY-MM-DD 日期）、数据最小化开关、1v1 E2EE 聊天记录与内存 DH 密钥、你上传并已自动剥离 EXIF/GPS 的图片（开启无痕模式后均不落盘）。')),
          el('tr', null, el('td', null, el('strong', null, '云端中继（可选）')), el('td', null, '仅当你主动连接自建 ribbon-server 时，公开频道/群组消息与帖子文本经 MTProto 2.0 传输加密后以 AES-256-IGE + HMAC-SHA256 静态加密存入服务端 WAL；服务端不记录客户端 IP 或 User-Agent 访问日志。'))
        )
      ),
      el('h4', null, '2. 云端加密 vs. 1v1 默认端到端加密（E2EE）'),
      el('ul', null,
        el('li', null, el('strong', null, '1v1 私密聊天（默认 E2EE）'), '：采用独立 MODP-2048 DH 密钥交换 + 双层 AES-256-IGE 加密，支持 12×12 (288-bit) 视觉指纹核对、PFS 每 100 条自动/手动密钥轮换与阅后即焚（TTL）。中继服务端严格盲中继密文，明文永不落云端。'),
        el('li', null, el('strong', null, '公开频道与群组（云端加密）'), '：与 Telegram 一致，采用传输层 MTProto 2.0 + 服务端静态加密，以支持多端即时同步。'),
        el('li', null, el('strong', null, '安全边界说明'), '：mtproto-core 为依据 MTProto 2.0 公开规范编写的洁净室自研 Rust 实现，连接自有服务端（非 Telegram 官方生产服务器），尚未经过第三方独立密码学审计；用于真实生产敏感通信前应配合 WSS/TLS 与独立审计。')
      ),
      el('h4', null, '3. Cookie、本地存储与埋点'),
      el('p', null, '本站不写入任何广告或跨站追踪 Cookie。仅使用严格必要的本地存储（localStorage 与 IndexedDB）以实现 Telegram 式毫秒冷启动与离线队列。可选「本地性能统计」（INP、FPS、绘制耗时）默认关闭，且即便开启也仅留存在浏览器内存中，绝不向任何服务器发送。可在「Cookie 与埋点」标签页实时审计每一项键名。'),
      el('h4', null, '4. 外部平台分享（X / Telegram）'),
      el('p', null, '页面不嵌入任何 X 或 Telegram 第三方追踪脚本、像素或 iframe，且全站启用 Referrer-Policy: no-referrer。仅当你主动点击「发到 X / Telegram」时，才通过新标签页（noopener, noreferrer）打开官方分享链接；若在 Telegram Mini App 中打开，仅读取基础显示名、用户名与主题色，不读取 ID 或头像链接。'),
      el('h4', null, '5. 数据保留、导出与彻底删除'),
      el('p', null, '默认自动清理超过 30 天的本机历史消息（可在「数据最小化与导出」调整为 7/30/90 天或不自动清理）。你可随时一键导出全部本机个人数据 JSON（不含任何密码学私钥），或彻底抹除 IndexedDB、localStorage、CacheStorage 与 Service Worker。'),
      el('h4', null, '6. 社区合规与联系'),
      el('p', null, 'Ribbon 定位为严格 SFW 的穿搭、妆教、Cosplay 与日常友好交流社区，禁止违法违规内容及未授权曝光他人隐私。如需反馈隐私或安全问题，请访问 ',
        el('a', { href: 'https://github.com/Hamhub-git/ribbon/security', target: '_blank', rel: 'noopener noreferrer', style: { color: 'var(--accent)' } }, 'GitHub Security'),
        '。本政策外链地址：',
        el('code', null, `${location.origin}${location.pathname}?page=privacy`),
        '。'
      )
    );
    content.appendChild(box);
  };

  const renderCookies = () => {
    const st = store.get();
    const auditWrap = el('div', { style: { fontSize: '12.5px', color: 'var(--text-2)' } }, '正在读取本机实时存储审计…');

    const perfSwitch = makeSwitch(st.consent.localPerf, '开启本地性能统计（仅内存，不上传）', (checked) => {
      const next = { v: 1 as const, necessary: true as const, localPerf: checked, updatedAt: coarseToday() };
      saveConsent(next);
      store.patch({ consent: next });
      host.toast(checked ? '已开启本地内存性能统计（零上报）' : '已关闭本地性能统计');
    });

    content.append(
      el(
        'div',
        { className: 'rb-card', style: { padding: '14px', background: 'var(--surface-2)', marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' } },
          el('div', null,
            el('strong', null, '严格必要的本地存储'),
            el('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, '保存主题、隐私偏好、离线消息缓存与乐观发送队列；不含广告或跨站追踪 Cookie。')
          ),
          el('span', { className: 'rb-chip', 'data-active': '1', style: { cursor: 'default' } }, '始终开启')
        ),
        el('div', { style: { height: '1px', background: 'var(--line)' } }),
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' } },
          el('div', null,
            el('strong', null, '可选 · 本地性能诊断（默认关闭）'),
            el('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, '注册浏览器 PerformanceObserver 记录 INP 交互延迟与 Canvas 绘制耗时，仅存内存供「协议监视器」查看，绝不上传。')
          ),
          perfSwitch
        ),
        el('div', { style: { height: '1px', background: 'var(--line)' } }),
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' } },
          el('div', null,
            el('strong', null, '第三方分析与广告埋点'),
            el('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, '本站代码库零第三方埋点 SDK、零外部字体/CDN 请求。')
          ),
          el('span', { className: 'rb-chip', style: { cursor: 'default', color: 'var(--e2ee)', background: 'var(--e2ee-soft)' } }, '永久禁用')
        )
      ),
      el('div', { style: { fontSize: '12px', color: 'var(--text-3)', marginBottom: '10px' } },
        st.consent.updatedAt ? `上次确认日期：${st.consent.updatedAt}（仅记录日期，不存精确时间戳指纹）` : '尚未保存告知确认（当前默认仅启用严格必要项）。'
      ),
      el('h4', { style: { margin: '0 0 8px', fontSize: '13.5px' } }, '本机实时存储审计'),
      auditWrap,
      el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '14px', justifyContent: 'flex-end' } },
        el('button', {
          className: 'rb-btn-soft press',
          onClick: () => {
            const next = { v: 1 as const, necessary: true as const, localPerf: false, updatedAt: coarseToday() };
            saveConsent(next);
            store.patch({ consent: next });
            host.closeModal();
            host.toast('已保存：仅保留严格必要存储');
          },
        }, '仅保留必要'),
        el('button', {
          className: 'rb-btn-primary press',
          onClick: () => {
            const cur = store.get().consent;
            const next = { ...cur, updatedAt: coarseToday() };
            saveConsent(next);
            store.patch({ consent: next });
            host.closeModal();
            host.toast('已保存偏好设置');
          },
        }, '保存并关闭')
      )
    );

    void localDb.audit().then((a: StorageAudit) => {
      if (activeTab !== 'cookies') return;
      clear(auditWrap);
      auditWrap.append(
        el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px', marginBottom: '10px' } },
          miniStat('document.cookie', `${a.cookieCount} 个`),
          miniStat('localStorage', `${a.localStorageKeys.length} 项`),
          miniStat('1v1 E2EE 记录', `${a.secretMsgCount} 条`),
          miniStat('云端/帖子缓存', `${a.cloudMsgCount} / ${a.postsCount}`),
          miniStat('总估算占用', fmtBytes(a.estimatedBytes))
        ),
        a.localStorageKeys.length > 0
          ? el('table', { className: 'rb-table' },
              el('thead', null, el('tr', null, el('th', null, '键名'), el('th', null, '大小'), el('th', null, '用途'))),
              el('tbody', null, ...a.localStorageKeys.map((k) =>
                el('tr', null, el('td', null, el('code', null, k.key)), el('td', null, fmtBytes(k.bytes)), el('td', null, k.purpose))
              ))
            )
          : el('div', { style: { fontSize: '12px', color: 'var(--text-3)' } }, '当前 localStorage 无 Ribbon 键值。')
      );
    });
  };

  const renderData = () => {
    const p = store.get().privacy;
    let includeSecret = false;
    let wipeArmed = false;

    const ttlSel = el(
      'select',
      {
        className: 'rb-input',
        style: { width: 'auto', minWidth: '120px' },
        onChange: () => updatePrivacy({ defaultSecretTtl: Number(ttlSel.value) as SecretTtlOption }, '已更新默认 1v1 阅后即焚'),
      },
      ...([
        [0, '关闭'],
        [10, '10 秒'],
        [30, '30 秒'],
        [300, '5 分钟'],
        [3600, '1 小时'],
      ] as const).map(([v, l]) => el('option', { value: String(v), selected: p.defaultSecretTtl === v }, l))
    );

    const retSel = el(
      'select',
      {
        className: 'rb-input',
        style: { width: 'auto', minWidth: '120px' },
        onChange: async () => {
          const days = Number(retSel.value) as RetentionDays;
          updatePrivacy({ retentionDays: days }, days === 0 ? '已关闭自动清理' : `本地消息保留期：${days} 天`);
          if (days > 0) {
            const removed = await localDb.purgeOlderThan(days);
            if (removed > 0) host.toast(`已按保留期自动清理 ${removed} 条历史消息`);
          }
        },
      },
      ...([
        [7, '7 天'],
        [30, '30 天（默认）'],
        [90, '90 天'],
        [0, '手动清理'],
      ] as const).map(([v, l]) => el('option', { value: String(v), selected: p.retentionDays === v }, l))
    );

    const wipeBtn = el('button', {
      className: 'rb-btn-danger press',
      onClick: async () => {
        if (!wipeArmed) {
          wipeArmed = true;
          wipeBtn.textContent = '再次点击确认：彻底抹除全部本地数据';
          window.setTimeout(() => {
            if (wipeArmed) {
              wipeArmed = false;
              wipeBtn.textContent = '彻底抹除全部本地数据并重置';
            }
          }, 5000);
          return;
        }
        await localDb.wipeAll();
        host.toast('已彻底清除全部本地数据，正在重置…');
        window.setTimeout(() => location.replace(location.pathname), 350);
      },
    }, '彻底抹除全部本地数据并重置');

    const includeSecretCb = el('input', {
      type: 'checkbox',
      onChange: () => { includeSecret = includeSecretCb.checked; },
    });

    content.append(
      el('div', { className: 'rb-card', style: { padding: '14px', background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '14px' } },
        settingRow('无痕隐私模式（RAM-Only）', '开启后新发送的消息与帖子仅保存在内存中，绝不写入 IndexedDB；刷新页面即消失。',
          makeSwitch(p.ephemeralMode, '无痕隐私模式', (v) => updatePrivacy({ ephemeralMode: v }, v ? '已开启无痕模式：新消息不落盘' : '已关闭无痕模式'))),
        settingRow('隐藏 1v1 私密聊天列表预览', '在侧边栏会话列表中将 1v1 E2EE 聊天摘要遮罩为「🔒 端到端加密消息」，防旁人窥屏。',
          makeSwitch(p.hidePreviewInList, '隐藏列表预览', (v) => updatePrivacy({ hidePreviewInList: v }, v ? '已隐藏 1v1 预览' : '已恢复 1v1 预览'))),
        settingRow('关闭页面时自动清空 1v1 本地缓存', '在离开或关闭标签页时清除本机 IndexedDB 中的 1v1 私密记录（不影响云端频道）。',
          makeSwitch(p.autoPurgeOnClose, '关闭时清空 1v1', (v) => updatePrivacy({ autoPurgeOnClose: v }, v ? '已开启离开清空 1v1 缓存' : '已关闭离开清空'))),
        settingRow('上传图片自动剥离 EXIF / GPS', '通过离屏 Canvas 重编码压缩图片，强制清除拍摄设备、时间与地理位置元数据。',
          el('span', { className: 'rb-chip', style: { color: 'var(--e2ee)', background: 'var(--e2ee-soft)', cursor: 'default' } }, '强制开启')),
        settingRow('新 1v1 私密聊天默认阅后即焚', '每次建立新的 1v1 E2EE 会话时自动下发该 TTL 定时。', ttlSel),
        settingRow('本机历史消息保留期限', '启动时自动清理超过该天数的本地持久化消息（默认 30 天）。', retSel)
      ),
      el('div', { className: 'rb-card', style: { padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        el('strong', { style: { fontSize: '14px' } }, '数据可携带与删除权'),
        el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-2)', cursor: 'pointer' } },
          includeSecretCb, '导出 JSON 时包含本机 1v1 E2EE 聊天明文（默认不包含；任何情况均不导出私钥）'
        ),
        el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
          el('button', {
            className: 'rb-btn-soft press',
            onClick: async () => {
              const json = await localDb.exportUserData(store.get().profile, includeSecret);
              const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `ribbon-data-${coarseToday()}.json`;
              a.click();
              URL.revokeObjectURL(url);
              host.toast('已导出个人数据 JSON（不含密钥）');
            },
          }, icon(ICONS.download, 15), '导出我的数据 (JSON)'),
          el('button', {
            className: 'rb-btn-soft press',
            onClick: async () => {
              const n = await localDb.clearSecretMessages();
              host.onClearedSecrets();
              host.toast(`已清空本机 ${n} 条 1v1 E2EE 私密记录`);
            },
          }, icon(ICONS.lock, 15), '清空 1v1 本地私密记录'),
          wipeBtn
        )
      )
    );
  };

  const renderTab = () => {
    clear(content);
    if (activeTab === 'policy') renderPolicy();
    else if (activeTab === 'cookies') renderCookies();
    else renderData();
  };

  renderTab();
  host.showModal([header, tabBar, content]);
}

function settingRow(title: string, desc: string, control: Node): HTMLElement {
  return el(
    'div',
    { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px' } },
    el('div', { style: { minWidth: '0' } },
      el('div', { style: { fontWeight: '600', fontSize: '13.5px' } }, title),
      el('div', { style: { fontSize: '12px', color: 'var(--text-2)', marginTop: '2px' } }, desc)
    ),
    control
  );
}

function makeSwitch(initial: boolean, label: string, onChange: (val: boolean) => void): HTMLButtonElement {
  let checked = initial;
  const btn = el(
    'button',
    {
      className: 'rb-switch',
      role: 'switch',
      'aria-checked': checked ? 'true' : 'false',
      'aria-label': label,
      'data-on': checked ? '1' : '0',
      onClick: () => {
        checked = !checked;
        btn.setAttribute('aria-checked', checked ? 'true' : 'false');
        btn.dataset.on = checked ? '1' : '0';
        onChange(checked);
      },
    },
    el('span', { className: 'rb-switch-thumb' })
  );
  return btn;
}

function miniStat(label: string, value: string): HTMLElement {
  return el(
    'div',
    { style: { background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '10px', padding: '8px 10px' } },
    el('div', { style: { fontSize: '10.5px', color: 'var(--text-3)' } }, label),
    el('div', { style: { fontWeight: '700', fontSize: '13px', color: 'var(--text)', marginTop: '2px' } }, value)
  );
}
