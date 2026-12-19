/**
 * Creator-only MTProto 2.0 Protocol Inspector drawer & unlock modal.
 *
 * Strictly imported inside `if (__RB_CREATOR_ENABLED__)` so default public builds
 * (without `RIBBON_CREATOR_KEY_HASH`) completely dead-code-eliminate this module
 * via esbuild (0 bytes shipped to regular users).
 */
import {
  constantTimeEqualHex,
  hashCreatorPassphrase,
} from '../store/auth';
import type { AppState, Store } from '../store/fsm';
import type { WireEvent, WorkerIn } from '../worker/protocol';
import { clear, el, icon, ICONS } from './dom';
import { invokeTauri, isTauri, runtimeLabel } from './tma';

export interface InspectorHost {
  store: Store;
  sendWorker: (msg: WorkerIn) => void;
  toast: (text: string) => void;
  onLock: () => void;
}

function statTile(label: string, value: string): HTMLElement {
  return el(
    'div',
    { style: { background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '10px', padding: '8px 10px' } },
    el('div', { style: { fontSize: '10.5px', color: 'var(--text-3)' } }, label),
    el('div', { style: { fontWeight: '700', marginTop: '2px', fontSize: '12.5px' } }, value)
  );
}

export class CreatorInspector {
  readonly root: HTMLElement;
  private host: InspectorHost;
  private stats: HTMLElement;
  private fsm: HTMLElement;
  private btnLoopback: HTMLButtonElement;
  private btnWs: HTMLButtonElement;
  private wireList: HTMLElement;
  private lastWireHead: WireEvent | null = null;

  constructor(host: InspectorHost) {
    this.host = host;
    this.stats = el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' } });
    this.fsm = el('div', {
      style: {
        fontFamily: 'var(--mono)',
        fontSize: '11px',
        color: 'var(--text-2)',
        background: 'var(--surface-2)',
        padding: '8px 10px',
        borderRadius: '10px',
        userSelect: 'text',
        lineHeight: '1.55',
      },
    });

    this.btnLoopback = el(
      'button',
      {
        className: 'rb-chip press',
        onClick: () => {
          if (this.host.store.get().transport !== 'loopback') {
            this.host.sendWorker({ type: 'switch_transport', mode: 'loopback' });
          } else {
            this.host.toast('当前已处于本地 Wasm 环回模式');
          }
        },
      },
      '本地 Wasm 环回'
    );

    this.btnWs = el(
      'button',
      {
        className: 'rb-chip press',
        onClick: () => {
          const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
          this.host.sendWorker({
            type: 'switch_transport',
            mode: 'websocket',
            wsUrl: `${proto}//${location.host}/mtproto`,
          });
        },
      },
      'Live WebSocket'
    );

    const btnPing = el(
      'button',
      {
        className: 'rb-chip press',
        onClick: () => this.host.sendWorker({ type: 'ping', pingId: Date.now() & 0x7fff_ffff }),
      },
      '发送 Ping'
    );

    const btnLock = el(
      'button',
      {
        className: 'rb-chip press',
        style: { color: 'var(--danger)', background: 'rgba(220,38,38,0.12)' },
        onClick: () => this.host.onLock(),
      },
      '锁定并隐藏'
    );

    const benchOut = el('div', { style: { fontFamily: 'var(--mono)', fontSize: '10.5px', color: 'var(--text-2)' } });
    const tauriRow = isTauri()
      ? el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          el(
            'button',
            {
              className: 'rb-chip press',
              onClick: async () => {
                const res = await invokeTauri<string>('native_tl_benchmark', { iterations: 20000 });
                benchOut.textContent = res ?? 'unavailable';
              },
            },
            '原生 Rust TL 基准 (20k)'
          ),
          benchOut
        )
      : null;

    const meta = el(
      'div',
      { style: { padding: '12px 14px', borderBottom: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: '10px' } },
      this.stats,
      this.fsm,
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, this.btnLoopback, this.btnWs, btnPing, btnLock),
      tauriRow
    );

    this.wireList = el('div', { className: 'rb-wire-list' });
    const drawer = el(
      'aside',
      { className: 'rb-drawer', 'aria-label': 'MTProto 2.0 协议监视器', style: { zIndex: '2' } },
      el(
        'div',
        { className: 'rb-topbar', style: { justifyContent: 'space-between' } },
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          el('strong', { style: { fontSize: '15px' } }, 'MTProto 2.0 协议监视器'),
          el('span', { className: 'rb-chip', style: { height: '20px', fontSize: '10px', padding: '0 7px', color: 'var(--accent)', background: 'var(--accent-soft)' } }, '制作者')
        ),
        el(
          'button',
          {
            className: 'rb-icon-btn press',
            'aria-label': '关闭监视器',
            onClick: () => this.host.store.patch({ inspectorOpen: false }),
          },
          icon(ICONS.close, 19)
        )
      ),
      meta,
      this.wireList
    );

    this.root = el(
      'div',
      { className: 'rb-drawer-wrap', 'data-open': '0' },
      el('div', {
        className: 'rb-drawer-scrim',
        onClick: () => this.host.store.patch({ inspectorOpen: false }),
      }),
      drawer
    );
  }

  setOpen(open: boolean): void {
    this.root.dataset.open = open ? '1' : '0';
  }

  resetWire(): void {
    this.lastWireHead = null;
    clear(this.wireList);
  }

  render(st: AppState, syncWire: boolean): void {
    const m = st.metrics;
    const isWs = st.transport === 'websocket';

    clear(this.stats);
    this.stats.append(
      statTile('physics.wasm', `${m.physicsWasmMs}ms`),
      statTile('mtproto.wasm', m.mtprotoWasmMs ? `${m.mtprotoWasmMs}ms` : '…'),
      statTile('DH 握手', `${m.handshakeMs}ms`),
      statTile('Ping RTT', m.rttMs >= 0 ? `${m.rttMs}ms` : '—'),
      statTile('IDB / FCP', `${m.idbMs} / ${st.consent.localPerf && m.fcpMs ? m.fcpMs : '—'}ms`),
      statTile('INP / 绘制', st.consent.localPerf ? `${m.inpMs >= 0 ? m.inpMs : '—'} / ${m.paintMs > 0 ? m.paintMs : '—'}ms` : '未开启')
    );

    clear(this.fsm);
    this.fsm.append(
      `ENV: ${runtimeLabel()}`,
      el('br'),
      `FSM: ${st.conn.toUpperCase()}  |  MODE: ${st.transport.toUpperCase()}`,
      el('br'),
      `auth_key_id: ${st.authKeyId || 'pending…'}`,
      el('br'),
      `cipher: AES-256-IGE + SHA-256 KDF v2 (MODP-2048)`
    );

    this.btnLoopback.dataset.active = !isWs ? '1' : '0';
    this.btnWs.dataset.active = isWs ? '1' : '0';

    if (!syncWire) return;
    const head = st.wire[0] ?? null;
    if (head && head === this.lastWireHead) return;
    const idx = this.lastWireHead ? st.wire.indexOf(this.lastWireHead) : -1;
    if (idx > 0 && idx < st.wire.length && this.wireList.childElementCount > 0) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < idx; i++) frag.appendChild(this.makeWireRow(st.wire[i]));
      this.wireList.prepend(frag);
      while (this.wireList.childElementCount > 60) this.wireList.lastElementChild?.remove();
    } else {
      clear(this.wireList);
      const frag = document.createDocumentFragment();
      for (const w of st.wire) frag.appendChild(this.makeWireRow(w));
      this.wireList.appendChild(frag);
    }
    this.lastWireHead = head;
  }

  private makeWireRow(w: WireEvent): HTMLElement {
    const layerBg =
      w.layer === 'E2EE'
        ? 'var(--e2ee-soft)'
        : w.layer === 'CLOUD'
        ? 'var(--accent-soft)'
        : 'var(--surface-3)';
    const layerFg =
      w.layer === 'E2EE'
        ? 'var(--e2ee)'
        : w.layer === 'CLOUD'
        ? 'var(--accent)'
        : 'var(--text-2)';
    return el(
      'div',
      { className: 'rb-wire-row' },
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' } },
        el(
          'span',
          null,
          el('span', { className: 'rb-tag-pill', style: { background: layerBg, color: layerFg } }, `${w.dir} ${w.layer}`),
          el('strong', null, w.name)
        ),
        el('span', { style: { color: 'var(--text-3)' } }, `${w.bytes}B · seq ${w.seq_no}`)
      ),
      el('div', { style: { color: 'var(--text-3)', wordBreak: 'break-all' } }, `${w.constructor} · ${w.hex_preview}`)
    );
  }
}

async function verifyPassphrase(passphrase: string, expectedHash: string): Promise<boolean> {
  if (!passphrase) return false;
  const hash = await hashCreatorPassphrase(passphrase);
  if (location.protocol.startsWith('http') && !location.hostname.endsWith('.github.io')) {
    try {
      const resp = await fetch('/api/creator/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash }),
      });
      if (resp.ok) {
        const data = (await resp.json().catch(() => null)) as { ok?: boolean } | null;
        if (data?.ok) return true;
      } else if (resp.status === 403) {
        const data = (await resp.json().catch(() => null)) as { configured?: boolean } | null;
        if (data?.configured === true) return false;
      }
    } catch {
      // Fall back to build-time SHA-256 hash on static hosts (e.g. GitHub Pages)
    }
  }
  if (!/^[0-9a-f]{64}$/.test(expectedHash)) return false;
  return constantTimeEqualHex(hash, expectedHash.toLowerCase());
}

export function openCreatorUnlockModal(opts: {
  expectedHash: string;
  showModal: (nodes: Node[]) => void;
  closeModal: () => void;
  onUnlocked: () => void;
}): void {
  const input = el('input', {
    className: 'rb-input',
    type: 'password',
    placeholder: '输入制作者口令…',
    autocomplete: 'off',
  });
  const errEl = el('div', { style: { fontSize: '12px', color: 'var(--danger)', minHeight: '18px' } });
  const submitBtn = el('button', { className: 'rb-btn-primary press', type: 'submit' }, '验证并解锁');

  const form = el(
    'form',
    {
      style: { display: 'flex', flexDirection: 'column', gap: '10px' },
      onSubmit: async (e: Event) => {
        e.preventDefault();
        errEl.textContent = '';
        submitBtn.disabled = true;
        const ok = await verifyPassphrase(input.value, opts.expectedHash);
        submitBtn.disabled = false;
        if (!ok) {
          errEl.textContent = '口令校验未通过';
          input.select();
          return;
        }
        input.value = '';
        opts.closeModal();
        opts.onUnlocked();
      },
    },
    el('p', { style: { margin: '0', fontSize: '13px', color: 'var(--text-2)', lineHeight: '1.55' } }, 'MTProto 2.0 协议监视器仅对制作者开放。解锁状态仅存于当前页面内存，刷新或点击「锁定并隐藏」即自动关闭。'),
    el('div', { className: 'rb-field', style: { marginBottom: '0' } }, el('label', null, '制作者口令'), input),
    errEl,
    el(
      'div',
      { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
      el('button', { className: 'rb-btn-soft press', type: 'button', onClick: () => opts.closeModal() }, '取消'),
      submitBtn
    )
  );

  opts.showModal([
    el(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
      el('strong', { style: { fontSize: '16px', display: 'inline-flex', alignItems: 'center', gap: '8px' } }, icon(ICONS.key, 18), '制作者身份验证'),
      el('button', { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => opts.closeModal() }, icon(ICONS.close, 19))
    ),
    form,
  ]);
  requestAnimationFrame(() => input.focus());
}
