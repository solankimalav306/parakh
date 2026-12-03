import { Component, computed, input } from '@angular/core';
import { STATUS, karat } from './core';

/* ───────────────────────── icons ───────────────────────── */
const ICONS: Record<string, string> = {
  inbox: 'M3 13l2.5-7.5A2 2 0 0 1 7.4 4h9.2a2 2 0 0 1 1.9 1.5L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5zM3 13h5l1.5 2.5h5L16 13h5',
  vendors: 'M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M2 21h20M8 8h2M8 12h2M8 16h2M17 13h1M17 17h1',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  agents: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  plug: 'M9 2v5M15 2v5M6 7h12v3a6 6 0 0 1-12 0V7zM12 16v6',
  team: 'M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1.5a4 4 0 0 0-3-3.9M16 4.2a3.5 3.5 0 0 1 0 6.6',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6',
  flask: 'M9 3h6M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10.3 20a2 2 0 0 0 3.4 0',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 9l5-5 5 5M5 20h14',
  lock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V8a4 4 0 0 1 8 0v3',
  send: 'M21 3L10 14M21 3l-7 18-4-8-8-4 19-6z',
  chevron: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  mail: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 7l9 6 9-6',
  alert: 'M12 4l9.5 16.5h-19zM12 10v4M12 17.5v.5',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2.2 2.2L15.5 10',
  logout: 'M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 13a8 8 0 1 1-10-10 6.5 6.5 0 0 0 10 10z',
  file: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8zM14 3v5h5',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  terminal: 'M4 17l6-5-6-5M12 19h8',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  scale: 'M12 3v18M5 7h14M5 7l-3 7a3.5 3.5 0 0 0 6 0zM19 7l-3 7a3.5 3.5 0 0 0 6 0zM8 21h8',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  key: 'M14 10a5 5 0 1 0-4 4.9L10 17h2v2h2v2h3v-3l-3.1-3.1A5 5 0 0 0 14 10z',
};

@Component({
  selector: 'p-icon',
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" stroke="currentColor" [attr.stroke-width]="stroke()" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="d()"/></svg>`,
  styles: [`:host { display: inline-flex; flex: none; } svg { display: block; }`],
})
export class Icon {
  name = input.required<string>();
  size = input(18);
  stroke = input(1.7);
  d = computed(() => ICONS[this.name()] ?? '');
}

/* ───────────────────────── brand ───────────────────────── */
/** A brilliant-cut gem seen from above: the Parakh mark. */
@Component({
  selector: 'p-gem',
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient [attr.id]="id + 'a'" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff2c4"/><stop offset=".5" stop-color="#e2bf66"/><stop offset="1" stop-color="#9a7428"/></linearGradient>
        <linearGradient [attr.id]="id + 'b'" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9eef3" stop-opacity=".9"/><stop offset="1" stop-color="#d4af5a" stop-opacity=".5"/></linearGradient>
      </defs>
      <path d="M32 6 L54 24 L32 58 L10 24 Z" [attr.fill]="'url(#' + id + 'a)'" opacity=".95"/>
      <path d="M10 24 H54 L32 6 Z" [attr.fill]="'url(#' + id + 'b)'" opacity=".7"/>
      <path d="M10 24 L22 24 L32 58 Z" fill="#7a5a1c" opacity=".35"/>
      <path d="M54 24 L42 24 L32 58 Z" fill="#fff0bd" opacity=".25"/>
      <path d="M22 24 L32 6 L42 24 L32 58 Z" fill="none" stroke="#fff6d8" stroke-width="1.1" opacity=".6" stroke-linejoin="round"/>
      <path d="M32 6 L54 24 L32 58 L10 24 Z M10 24 H54" fill="none" stroke="#fff2c4" stroke-width="1.4" stroke-linejoin="round" opacity=".85"/>
    </svg>`,
  styles: [`:host { display: inline-flex; flex: none; filter: drop-shadow(0 4px 14px rgba(214,176,96,.35)); }`],
})
export class Gem { size = input(30); id = 'g' + Math.random().toString(36).slice(2, 7); }

@Component({
  selector: 'p-logo',
  imports: [Gem],
  template: `<span class="logo"><p-gem [size]="size()"/><span class="w serif">Parakh</span>@if (deva()) { <span class="d deva" aria-hidden="true">परख</span> }</span>`,
  styles: [`.logo { display: inline-flex; align-items: center; gap: 10px; } .w { font-size: 26px; font-weight: 700; letter-spacing: .005em; line-height: 1; } .d { font-size: 13px; color: var(--gold); padding-top: 5px; }`],
})
export class Logo { size = input(30); deva = input(true); }

/** Large decorative crystal with sparkles, for hero panels and empty states. */
@Component({
  selector: 'p-crystal',
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <linearGradient id="c1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6d6"/><stop offset=".5" stop-color="#e2bf66"/><stop offset="1" stop-color="#7a5a1c"/></linearGradient>
        <linearGradient id="c2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".95"/><stop offset="1" stop-color="#d4af5a" stop-opacity=".25"/></linearGradient>
        <linearGradient id="c3" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#7a5a1c" stop-opacity=".7"/><stop offset="1" stop-color="#f2d995" stop-opacity=".2"/></linearGradient>
        <radialGradient id="c4" cx=".5" cy=".4" r=".6"><stop offset="0" stop-color="#ff9a3c" stop-opacity=".35"/><stop offset="1" stop-color="#ff9a3c" stop-opacity="0"/></radialGradient>
      </defs>
      <circle cx="100" cy="100" r="96" fill="url(#c4)"/>
      <path d="M100 20 L168 76 L100 184 L32 76 Z" fill="url(#c1)" opacity=".92"/>
      <path d="M32 76 H168 L100 20 Z" fill="url(#c2)" opacity=".8"/>
      <path d="M32 76 L68 76 L100 184 Z" fill="url(#c3)"/>
      <path d="M168 76 L132 76 L100 184 Z" fill="#fff0bd" opacity=".22"/>
      <path d="M68 76 L100 20 L132 76 L100 184 Z" fill="none" stroke="#fff8e0" stroke-width="1.4" opacity=".55" stroke-linejoin="round"/>
      <path d="M100 20 L168 76 L100 184 L32 76 Z M32 76 H168" fill="none" stroke="#fff6d8" stroke-width="1.8" opacity=".85" stroke-linejoin="round"/>
      <g fill="#fff8e0"><path d="M158 30 l3 9 9 3 -9 3 -3 9 -3 -9 -9 -3 9 -3z" opacity=".9"/><path d="M34 40 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2z" opacity=".7"/><path d="M172 150 l1.6 4.4 4.4 1.6 -4.4 1.6 -1.6 4.4 -1.6 -4.4 -4.4 -1.6 4.4 -1.6z" opacity=".6"/></g>
    </svg>`,
  styles: [`:host { display: inline-flex; filter: drop-shadow(0 20px 50px rgba(214,176,96,.28)); }`],
})
export class Crystal { size = input(180); }

/**
 * Hallmark stamp. The number is the assay purity (0-999, like a fineness mark), the tone is the verdict.
 */
@Component({
  selector: 'p-hallmark',
  template: `
    <span class="hm" [class]="'hm ' + tone() + ' ' + size()" [attr.aria-label]="label() + (purity() != null ? ', purity ' + purity() : '')" [title]="word()">
      <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><path d="M9 1.5H91L98.5 9V51L91 58.5H9L1.5 51V9Z" fill="var(--bgc)" stroke="var(--c)" stroke-width="1.6" vector-effect="non-scaling-stroke"/><path d="M12 6H88L94 12V48L88 54H12L6 48V12Z" fill="none" stroke="var(--c)" stroke-width=".8" opacity=".55" vector-effect="non-scaling-stroke"/></svg>
      <span class="in">
        @if (status() === 'running') { <span class="ring"></span> }
        @else { <span class="n serif">{{ purity() ?? '···' }}</span> }
        @if (size() === 'lg') { <span class="t">{{ label() }}</span> }
      </span>
    </span>`,
  styles: [`
    .hm { --c: var(--gold); --bgc: rgba(212,175,90,.1); position: relative; display: inline-grid; place-items: center; color: var(--c); flex: none; }
    .hm.amber { --c: var(--amber); --bgc: var(--amber-soft); } .hm.ruby { --c: var(--ruby-2); --bgc: var(--ruby-soft); } .hm.saffron { --c: var(--saffron); --bgc: var(--saffron-soft); }
    svg { position: absolute; inset: 0; width: 100%; height: 100%; } .in { position: relative; display: grid; place-items: center; text-align: center; line-height: 1; gap: 5px; }
    .n { font-weight: 700; letter-spacing: .02em; } .t { font: 650 9.5px var(--sans); letter-spacing: .2em; text-transform: uppercase; }
    .hm.sm { width: 54px; height: 32px; } .hm.sm .n { font-size: 17px; }
    .hm.md { width: 76px; height: 46px; } .hm.md .n { font-size: 25px; }
    .hm.lg { width: 142px; height: 92px; } .hm.lg .n { font-size: 40px; }
    .ring { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--c); border-top-color: transparent; animation: spin .9s linear infinite; }
    .hm.lg .ring { width: 26px; height: 26px; }
  `],
})
export class Hallmark {
  status = input.required<string>();
  purity = input<number | null | undefined>(null);
  size = input<'sm' | 'md' | 'lg'>('md');
  tone = computed(() => STATUS[this.status()]?.tone ?? 'amber');
  label = computed(() => STATUS[this.status()]?.label ?? this.status());
  word = computed(() => STATUS[this.status()]?.word ?? '');
}

/** Karat bar: where this vendor sits between 0 and 24K. */
@Component({
  selector: 'p-purity',
  template: `
    <div class="pm"><div class="bar"><i [style.width.%]="(value() / 999) * 100"></i></div>@if (!compact()) { <span class="k num">{{ k() }}K</span> }</div>`,
  styles: [`
    .pm { display: flex; align-items: center; gap: 8px; min-width: 90px; } .bar { flex: 1; height: 5px; border-radius: 4px; background: var(--line-2); overflow: hidden; }
    i { display: block; height: 100%; border-radius: 4px; background: var(--gold-grad); } .k { font-size: 11px; color: var(--gold-2); font-weight: 600; width: 34px; text-align: right; }
  `],
})
export class Purity { value = input(999); compact = input(false); k = computed(() => karat(this.value())); }

/* ───────────────────────── charts ───────────────────────── */
@Component({
  selector: 'p-spark',
  template: `<svg [attr.width]="w()" [attr.height]="h()" [attr.viewBox]="'0 0 ' + w() + ' ' + h()" aria-hidden="true"><defs><linearGradient id="sp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d4af5a" stop-opacity=".35"/><stop offset="1" stop-color="#d4af5a" stop-opacity="0"/></linearGradient></defs>
    @if (pts().length > 1) { <path [attr.d]="area()" fill="url(#sp)"/><path [attr.d]="line()" fill="none" stroke="var(--gold)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/> }</svg>`,
  styles: [`:host { display: inline-flex; }`],
})
export class Spark {
  data = input<number[]>([]); w = input(110); h = input(34);
  pts = computed(() => { const d = this.data(); if (d.length < 2) return []; const mx = Math.max(...d, 1), mn = Math.min(...d, 0); const sx = this.w() / (d.length - 1); return d.map((v, i) => [i * sx, this.h() - 3 - ((v - mn) / (mx - mn || 1)) * (this.h() - 8)]); });
  line = computed(() => 'M' + this.pts().map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' L'));
  area = computed(() => this.line() + ` L${this.w()},${this.h()} L0,${this.h()} Z`);
}

@Component({
  selector: 'p-donut',
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 42 42" role="img" aria-label="Verdict mix">
    <circle cx="21" cy="21" r="15.9" fill="none" stroke="var(--line-2)" stroke-width="4"/>
    @for (s of segs(); track s.label) { <circle cx="21" cy="21" r="15.9" fill="none" [attr.stroke]="s.color" stroke-width="4" [attr.stroke-dasharray]="s.dash" [attr.stroke-dashoffset]="s.off" transform="rotate(-90 21 21)" stroke-linecap="butt"/> }
    <text x="21" y="22.5" text-anchor="middle" font-size="7.5" font-family="Cormorant Garamond, serif" font-weight="700" fill="var(--ink)">{{ total() }}</text></svg>`,
})
export class Donut {
  items = input<{ label: string; value: number; color: string }[]>([]); size = input(120);
  total = computed(() => this.items().reduce((a, b) => a + b.value, 0));
  segs = computed(() => { let acc = 0; const t = this.total() || 1; return this.items().filter((i) => i.value > 0).map((i) => { const pct = (i.value / t) * 100; const seg = { label: i.label, color: i.color, dash: `${Math.max(pct - 0.6, 0.1)} ${100 - Math.max(pct - 0.6, 0.1)}`, off: -acc }; acc += pct; return seg; }); });
}

@Component({
  selector: 'p-bars',
  template: `
    <div class="bw"><div class="plot">
      @for (d of data(); track d.day) {
        <div class="col" [title]="d.day + ': ' + d.n + ' cases'"><div class="stack" [style.height.%]="(d.n / max()) * 100">
          <i class="r" [style.flex]="d.rejected"></i><i class="p" [style.flex]="d.pending"></i><i class="a" [style.flex]="d.approved"></i></div></div> }
      @if (!data().length) { <p class="muted e">No cases in this period yet.</p> }
    </div>
    <div class="ax"><span>{{ first() }}</span><span>{{ last() }}</span></div></div>`,
  styles: [`
    .plot { display: flex; align-items: flex-end; gap: 4px; height: 150px; border-bottom: 1px solid var(--line); padding-top: 6px; } .col { flex: 1; max-width: 44px; height: 100%; display: flex; align-items: flex-end; min-width: 3px; }
    .stack { width: 100%; display: flex; flex-direction: column; border-radius: 4px 4px 0 0; overflow: hidden; min-height: 3px; } i { display: block; } .a { background: var(--gold-grad); } .p { background: var(--amber); opacity: .75; } .r { background: var(--ruby-2); }
    .ax { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); padding-top: 6px; } .e { margin: auto; }
  `],
})
export class Bars {
  data = input<{ day: string; n: number; approved: number; pending: number; rejected: number }[]>([]);
  max = computed(() => Math.max(1, ...this.data().map((d) => d.n)));
  first = computed(() => this.data()[0]?.day ?? ''); last = computed(() => this.data().at(-1)?.day ?? '');
}

/* ───────────────────────── small pieces ───────────────────────── */
@Component({
  selector: 'p-empty',
  imports: [Crystal],
  template: `<div class="em"><p-crystal [size]="110"/><h3 class="serif">{{ title() }}</h3><p class="muted"><ng-content/></p></div>`,
  styles: [`.em { display: grid; justify-items: center; gap: 10px; padding: 46px 20px; text-align: center; } h3 { font-size: 26px; } p { margin: 0; max-width: 440px; }`],
})
export class Empty { title = input('Nothing here yet'); }
