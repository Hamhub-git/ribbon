/** Zero-copy TypeScript wrapper around the Rust `layout-physics` Wasm exports. */

export interface PhysicsExports {
  memory: WebAssembly.Memory;
  phys_step(dt: number, reducedMotion: number): number;
  spring_config(slot: number, initial: number, preset: number): void;
  spring_set(slot: number, target: number): void;
  spring_snap(slot: number, value: number): void;
  spring_get(slot: number): number;

  masonry_clear(): void;
  masonry_push(aspect: number, metaH: number, animate: number): void;
  masonry_layout(vw: number, vh: number, topPad: number): void;
  masonry_wheel(dy: number): void;
  masonry_drag(phase: number, dy: number, dt: number): void;
  masonry_scroll_to(y: number, immediate: number): void;
  masonry_scroll_y(): number;
  masonry_content_h(): number;
  masonry_pointer(hovered: number, pressed: number): void;
  masonry_hit(px: number, py: number): number;
  masonry_rects_ptr(): number;
  masonry_rects_len(): number;
  masonry_vis_ptr(): number;
  masonry_vis_len(): number;

  chat_clear(): void;
  chat_push(isOut: number, isSystem: number, grouped: number, hasDate: number, bw: number, bh: number, animate: number): void;
  chat_layout(vw: number, vh: number, stickBottom: number, immediate: number): void;
  chat_wheel(dy: number): void;
  chat_drag(phase: number, dy: number, dt: number): void;
  chat_scroll_y(): number;
  chat_max_scroll(): number;
  chat_scroll_to(y: number, immediate: number): void;
  chat_hit(px: number, py: number): number;
  chat_rects_ptr(): number;
  chat_rects_len(): number;
  chat_vis_ptr(): number;
  chat_vis_len(): number;

  particles_burst(x: number, y: number, count: number, kind: number): void;
  particles_ptr(): number;
  particles_len(): number;

  wallpaper_palette(
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number,
    r2: number, g2: number, b2: number,
    r3: number, g3: number, b3: number
  ): void;
  wallpaper_advance(): void;
  wallpaper_ptr(): number;
  wallpaper_size(): number;
}

export class PhysicsBridge {
  readonly e: PhysicsExports;

  constructor(exports: PhysicsExports) {
    this.e = exports;
  }

  static async load(wasmUrl: string): Promise<{ bridge: PhysicsBridge; ms: number }> {
    const t0 = performance.now();
    let mem: WebAssembly.Memory | null = null;
    const imports = {
      env: {
        js_get_random(ptr: number, len: number) {
          if (!mem) return;
          crypto.getRandomValues(new Uint8Array(mem.buffer, ptr, len));
        },
      },
    };
    const resp = await fetch(wasmUrl);
    let inst: WebAssembly.WebAssemblyInstantiatedSource;
    if ('instantiateStreaming' in WebAssembly && resp.headers.get('content-type')?.includes('wasm')) {
      inst = await WebAssembly.instantiateStreaming(resp, imports);
    } else {
      inst = await WebAssembly.instantiate(await resp.arrayBuffer(), imports);
    }
    const exports = inst.instance.exports as unknown as PhysicsExports;
    mem = exports.memory;
    return { bridge: new PhysicsBridge(exports), ms: +(performance.now() - t0).toFixed(1) };
  }

  /** Views are recreated cheaply on read in case Wasm linear memory grew. */
  masonryRects(): Float32Array {
    return new Float32Array(this.e.memory.buffer, this.e.masonry_rects_ptr(), this.e.masonry_rects_len());
  }

  masonryVisible(): Uint32Array {
    return new Uint32Array(this.e.memory.buffer, this.e.masonry_vis_ptr(), this.e.masonry_vis_len());
  }

  chatRects(): Float32Array {
    return new Float32Array(this.e.memory.buffer, this.e.chat_rects_ptr(), this.e.chat_rects_len());
  }

  chatVisible(): Uint32Array {
    return new Uint32Array(this.e.memory.buffer, this.e.chat_vis_ptr(), this.e.chat_vis_len());
  }

  particles(): Float32Array {
    return new Float32Array(this.e.memory.buffer, this.e.particles_ptr(), this.e.particles_len());
  }

  wallpaperRgba(): Uint8ClampedArray<ArrayBuffer> {
    const sz = this.e.wallpaper_size();
    return new Uint8ClampedArray(this.e.memory.buffer as ArrayBuffer, this.e.wallpaper_ptr(), sz * sz * 4);
  }
}
