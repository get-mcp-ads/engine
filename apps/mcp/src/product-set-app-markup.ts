export const PRODUCT_SET_APP_HTML = String.raw`<!doctype html>
<html lang="en" data-theme="light" data-display="inline">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Product set</title>
<style>
:root{color-scheme:light;
--fb-bg:#fff;--fb-fg:#141413;--fb-line:#e7e6e1;--fb-danger:#b42318;--fb-warning:#9a5800;--fb-good:#067647;--fb-ring:#3a5bff;
--bg:var(--color-background-primary,var(--fb-bg));
--fg:var(--color-text-primary,var(--fb-fg));
--fg-2:color-mix(in srgb,var(--fg) 78%,var(--bg));
--muted:color-mix(in srgb,var(--fg) 62%,var(--bg));
--line:var(--color-border-tertiary,var(--fb-line));
--line-strong:color-mix(in srgb,var(--fg) 50%,var(--bg));
--danger:var(--color-text-danger,var(--fb-danger));
--warning:var(--color-text-warning,var(--fb-warning));
--good:var(--color-text-success,var(--fb-good));--bad:var(--danger);
--sans:var(--font-sans,-apple-system),BlinkMacSystemFont,system-ui,"Segoe UI",sans-serif;
--mono:var(--sans);
--w-regular:var(--font-weight-normal,400);--w-medium:var(--font-weight-medium,500);--w-semibold:var(--font-weight-semibold,600);
--w-med:var(--w-medium);--w-semi:var(--w-semibold);
--accent:#3a5bff;--on-accent:#fff;--accent-ink:#2f4fe6;
--accent-wash:color-mix(in srgb,var(--accent) 10%,transparent);
--accent-ring:color-mix(in srgb,var(--accent) 28%,transparent);
--accent-tint:color-mix(in srgb,var(--accent) 10%,var(--bg));
--focus:var(--accent);
--ok-wash:color-mix(in srgb,var(--good) 12%,transparent);--bad-wash:color-mix(in srgb,var(--bad) 11%,transparent);
--prev:color-mix(in srgb,var(--fg) 52%,var(--bg));
--t-label:11px;--t-xs:12px;--t-sm:13px;--t-md:14px;--t-lg:16px;--t-xl:24px;--t-title:16px;--t-fig:28px;--t-fig-sm:20px;
--r-card:12px;--r-ctl:8px;--r-sm:6px;--r-xs:4px;--r-pill:999px;--r-media:8px;--r-row:8px;--r-md:8px;--r-lg:12px;
--ctl:32px;--hit:32px;--day:36px;
--safe-top:0px;--safe-right:0px;--safe-bottom:0px;--safe-left:0px;--host-max:none;
--hw:1px;--hc:color-mix(in srgb,var(--fg) 10%,transparent);--div:color-mix(in srgb,var(--fg) 7%,transparent);
--edge:var(--shadow-hairline,0 0 0 var(--hw) var(--hc));
--lift:0 1px 2px rgb(20 20 19 / .05);
--float:0 16px 40px -12px rgb(20 20 19 / .22),0 2px 6px rgb(20 20 19 / .06);
--raised:var(--bg);--thumb:var(--bg);--pop:var(--bg);
--soft:color-mix(in srgb,var(--fg) 5%,transparent);--soft-2:color-mix(in srgb,var(--fg) 9%,transparent);
--selected:color-mix(in srgb,var(--accent) 7%,transparent);
--skel:color-mix(in srgb,var(--fg) 7%,var(--bg));
--e-out:cubic-bezier(.19,1,.22,1);--e-std:cubic-bezier(.2,.8,.2,1);--d-1:150ms;--d-2:240ms;--press:.97}
:root[data-theme="dark"]{color-scheme:dark;--fb-bg:#1a1a19;--fb-fg:#f0efec;--fb-line:#2e2e2c;--fb-danger:#ff8a7a;--fb-warning:#e9b150;--fb-good:#47cd89;
--accent:#7b8fff;--on-accent:#0a0f33;--accent-ink:#a9b6ff;
--accent-wash:color-mix(in srgb,var(--accent) 16%,transparent);
--accent-tint:color-mix(in srgb,var(--accent) 16%,var(--bg));
--hc:color-mix(in srgb,var(--fg) 12%,transparent);
--lift:0 1px 2px rgb(0 0 0 / .28),inset 0 1px 0 rgb(255 255 255 / .04);
--float:0 16px 40px -12px rgb(0 0 0 / .7),0 2px 6px rgb(0 0 0 / .35),0 0 0 var(--hw) var(--hc);
--raised:color-mix(in srgb,var(--fg) 3.5%,var(--bg));--thumb:color-mix(in srgb,var(--fg) 12%,var(--bg));--pop:color-mix(in srgb,var(--fg) 6%,var(--bg));
--selected:color-mix(in srgb,var(--accent) 12%,transparent);
--skel:color-mix(in srgb,var(--fg) 8%,var(--bg))}
@media (min-resolution:2dppx){:root{--hw:.5px;--hc:color-mix(in srgb,var(--fg) 16%,transparent);--div:color-mix(in srgb,var(--fg) 11%,transparent)}:root[data-theme="dark"]{--hc:color-mix(in srgb,var(--fg) 18%,transparent);--div:color-mix(in srgb,var(--fg) 12%,transparent)}}
@media (min-width:1000px){:root{--t-title:20px}}
:root[data-display="fullscreen"]{--t-title:var(--t-xl)}
:root[data-touch="true"]{--ctl:40px;--hit:44px;--day:40px}
@media (pointer:coarse){:root{--ctl:40px;--hit:44px}}

*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;min-width:0}
html{font-synthesis-weight:none;text-size-adjust:100%;-webkit-text-size-adjust:100%}
body{background:var(--bg);color:var(--fg);font:var(--w-regular) var(--t-md)/1.5 var(--sans);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
h1,h2,h3,p,ul,ol,figure{margin:0}
h1,h2,h3{text-wrap:balance}
p{text-wrap:pretty}
ul,ol{padding:0;list-style:none}
button,input,select,textarea{font:inherit;color:inherit;letter-spacing:inherit}
button,a,input,label,select,textarea,summary{touch-action:manipulation;-webkit-tap-highlight-color:transparent}
button{cursor:var(--cursor-interaction,pointer)}
button:disabled{cursor:default;opacity:.45}
:where(button,a,input,select,textarea,summary,[tabindex]):focus-visible{outline:2px solid var(--focus);outline-offset:2px}
::selection{background:color-mix(in srgb,var(--accent) 22%,transparent)}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.num{font-variant-numeric:tabular-nums}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
.ico{width:16px;height:16px;flex:none;display:block;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.ico.solid{fill:currentColor;stroke:none}

.k-eyebrow{display:flex;align-items:center;flex-wrap:wrap;gap:2px 8px;min-width:0;margin:0;color:var(--muted);font-size:var(--t-xs);line-height:18px;letter-spacing:0}
.k-eyebrow__sep{opacity:.45}
.k-eyebrow__app{white-space:nowrap}
.k-eyebrow__scope{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fg-2)}
.k-brand{display:inline-flex;align-items:center;gap:6px;color:var(--fg);font-weight:var(--w-semibold);letter-spacing:-.01em;white-space:nowrap}
.k-logo{flex:none;display:block;width:13px;height:13px}

.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:var(--ctl);padding:0 12px;border:0;border-radius:var(--r-ctl);background:var(--raised);box-shadow:var(--edge),var(--lift);color:var(--fg);font-size:var(--t-sm);font-weight:var(--w-medium);line-height:1.2;white-space:nowrap;text-decoration:none;transition:background-color var(--d-1) var(--e-out),color var(--d-1) var(--e-out),box-shadow var(--d-1) var(--e-out),transform var(--d-1) var(--e-out),opacity var(--d-1) var(--e-out)}
.btn:hover:not(:disabled){background:color-mix(in srgb,var(--fg) 4%,var(--raised))}
.btn:active:not(:disabled){transform:scale(var(--press))}
.btn.primary{background:var(--accent);color:var(--on-accent);box-shadow:0 1px 2px color-mix(in srgb,var(--accent) 30%,transparent),inset 0 1px 0 rgb(255 255 255 / .12)}
.btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 88%,var(--fg))}
.btn.ghost{background:transparent;box-shadow:none;color:var(--fg-2)}
.btn.ghost:hover:not(:disabled){color:var(--fg);background:var(--soft)}
.btn.icon{width:var(--ctl);padding:0}
.btn.sm{min-height:28px;padding:0 10px;font-size:var(--t-xs)}
.btn.icon.sm{width:28px;padding:0}
:root[data-touch="true"] .btn.sm{min-height:36px}
.btn .ico{width:15px;height:15px}
.btn.spin .ico{animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}

.mbtn{position:relative;display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:100%;min-height:var(--ctl);padding:0 10px 0 12px;border:0;border-radius:var(--r-ctl);background:var(--raised);box-shadow:var(--edge),var(--lift);color:var(--fg);font-size:var(--t-sm);font-weight:var(--w-medium);line-height:1.2;white-space:nowrap;text-align:left;transition:background-color var(--d-1) var(--e-out),box-shadow var(--d-1) var(--e-out),transform var(--d-1) var(--e-out)}
.mbtn:hover:not(:disabled){box-shadow:0 0 0 var(--hw) color-mix(in srgb,var(--fg) 24%,transparent),var(--lift)}
.mbtn[aria-expanded="true"]{box-shadow:0 0 0 1px var(--accent),0 0 0 4px var(--accent-ring)}
.mbtn:active:not(:disabled){transform:scale(var(--press))}
.mbtn .lbl{min-width:0;overflow:hidden;text-overflow:ellipsis}
.mbtn .lbl .sub{margin-left:6px;color:var(--muted);font-weight:var(--w-regular);font-variant-numeric:tabular-nums}
.mbtn>.ico{flex:none;width:12px;height:12px;color:var(--muted);transition:transform var(--d-2) var(--e-out)}
.mbtn>.ico.lead{width:16px;height:16px;margin-left:-1px;color:var(--muted)}
.mbtn[aria-expanded="true"]>.ico:last-child{transform:rotate(180deg)}
.mbtn.sm{min-height:28px;padding:0 8px 0 10px;font-size:var(--t-xs)}
.mbtn.sm>.ico.lead{width:14px;height:14px}
.mbtn.ghost{background:transparent;box-shadow:none}
.mbtn.ghost:hover:not(:disabled){background:var(--soft);box-shadow:none}
.mbtn.ghost[aria-expanded="true"]{background:var(--soft);box-shadow:0 0 0 1px var(--accent),0 0 0 4px var(--accent-ring)}
:root[data-touch="true"] .mbtn.sm{min-height:36px}
.mbtn.period{min-height:max(var(--ctl),34px);gap:9px;padding:0 10px 0 11px}
.mbtn.period .lbl{font-weight:var(--w-semibold);font-variant-numeric:tabular-nums}
.mbtn.period.sm{min-height:max(var(--ctl),30px)}

input.check{appearance:none;-webkit-appearance:none;flex:none;display:inline-grid;place-content:center;width:18px;height:18px;margin:0;border:1.5px solid var(--line-strong);border-radius:5px;background:var(--bg);cursor:var(--cursor-interaction,pointer);transition:background-color var(--d-1) var(--e-out),border-color var(--d-1) var(--e-out),transform var(--d-1) var(--e-out)}
input.check:hover{border-color:var(--fg)}
input.check:active{transform:scale(.9)}
input.check::after{content:"";width:9px;height:5px;border-left:2px solid var(--on-accent);border-bottom:2px solid var(--on-accent);transform:translateY(-1px) rotate(-45deg) scale(.3);opacity:0;transition:opacity var(--d-1) var(--e-out),transform var(--d-2) var(--e-out)}
input.check:checked,input.check:indeterminate{background:var(--accent);border-color:var(--accent)}
input.check:checked::after{opacity:1;transform:translateY(-1px) rotate(-45deg) scale(1)}
input.check:indeterminate::after{height:0;border-left:0;transform:none;opacity:1}
input.check:disabled{opacity:.4;cursor:default}
input.check:disabled:hover{border-color:var(--line-strong)}

input.radio{appearance:none;-webkit-appearance:none;flex:none;display:inline-grid;place-content:center;width:18px;height:18px;margin:0;border:1.5px solid var(--line-strong);border-radius:50%;background:var(--bg);cursor:var(--cursor-interaction,pointer);transition:border-color var(--d-1) var(--e-out),transform var(--d-1) var(--e-out)}
input.radio:hover{border-color:var(--fg)}
input.radio:active{transform:scale(.9)}
input.radio::after{content:"";width:8px;height:8px;border-radius:50%;background:var(--on-accent);transform:scale(.3);opacity:0;transition:opacity var(--d-1) var(--e-out),transform var(--d-2) var(--e-out)}
input.radio:checked{background:var(--accent);border-color:var(--accent)}
input.radio:checked::after{opacity:1;transform:scale(1)}
input.radio:disabled{opacity:.4;cursor:default}

.badge{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 7px;border-radius:var(--r-sm);background:var(--soft-2);font-size:var(--t-label);font-weight:var(--w-semibold);color:var(--fg-2);white-space:nowrap;vertical-align:middle;font-variant-numeric:tabular-nums}
.badge[data-level="danger"]{color:color-mix(in srgb,var(--danger) 82%,var(--fg));background:color-mix(in srgb,var(--danger) 12%,transparent)}
.badge[data-level="warning"]{color:color-mix(in srgb,var(--warning) 82%,var(--fg));background:color-mix(in srgb,var(--warning) 12%,transparent)}

.dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none;box-shadow:inset 0 0 0 1.5px var(--line-strong)}
.dot[data-level="live"]{box-shadow:0 0 0 3px var(--soft-2);background:var(--fg)}
.dot[data-level="warning"]{box-shadow:0 0 0 3px color-mix(in srgb,var(--warning) 20%,transparent);background:var(--warning)}
.dot[data-level="danger"]{box-shadow:0 0 0 3px color-mix(in srgb,var(--danger) 18%,transparent);background:var(--danger)}
.dot[data-level="off"]{box-shadow:inset 0 0 0 1.5px var(--hc)}

.seg{display:inline-flex;align-items:center;gap:2px;max-width:100%;padding:2px;border-radius:var(--r-ctl);background:var(--soft);box-shadow:inset 0 0 0 var(--hw) var(--div);overflow-x:auto;scrollbar-width:none}
.seg::-webkit-scrollbar{display:none}
.seg button{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:26px;padding:0 10px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--fg-2);font-size:var(--t-xs);font-weight:var(--w-medium);white-space:nowrap;transition:color var(--d-1) var(--e-out),background-color var(--d-2) var(--e-out),box-shadow var(--d-2) var(--e-out)}
.seg button .ico{width:13px;height:13px}
.seg button:hover{color:var(--fg)}
.seg button[aria-pressed="true"],.seg button[aria-checked="true"],.seg button[aria-selected="true"],.seg button[aria-current="page"]{color:var(--fg);background:var(--thumb);box-shadow:var(--edge),0 1px 2px rgb(20 20 19 / .08)}
.seg button:focus-visible{outline-offset:-1px}
:root[data-touch="true"] .seg button{height:36px}

.d{display:inline-flex;align-items:center;gap:3px;color:var(--muted);font-weight:var(--w-semibold);font-variant-numeric:tabular-nums;white-space:nowrap}
.d[data-tone="good"]{color:color-mix(in srgb,var(--good) 88%,var(--fg))}
.d[data-tone="bad"]{color:color-mix(in srgb,var(--bad) 88%,var(--fg))}
.d.wait{width:28px;height:8px;border-radius:4px;background:var(--skel)}
.d .arrow{display:inline-block;flex:none;width:0;height:0;margin-right:1px;border-left:3.5px solid transparent;border-right:3.5px solid transparent;border-bottom:4.5px solid currentColor;font-size:0}
.d .arrow.down{border-bottom:0;border-top:4.5px solid currentColor}
.d.pill{height:18px;padding:0 6px 0 5px;border-radius:5px;background:var(--soft);font-size:var(--t-label)}
.d.pill[data-tone="good"]{background:var(--ok-wash)}
.d.pill[data-tone="bad"]{background:var(--bad-wash)}
.d.pill.wait{padding:0;width:44px}

.pop-layer{position:fixed;inset:0;z-index:50;pointer-events:none}
.pop-layer:empty{display:none}
.pop{position:fixed;top:0;left:0;display:flex;flex-direction:column;min-width:200px;max-width:calc(100vw - 16px);border-radius:var(--r-card);background:var(--pop);color:var(--fg);box-shadow:var(--float),0 0 0 var(--hw) var(--hc);overflow:hidden;pointer-events:auto;animation:popin var(--d-1) var(--e-out)}
@keyframes popin{from{opacity:0;transform:translateY(var(--pop-dy,-4px)) scale(.985)}}
.mlist{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:6px;scrollbar-width:thin}
.mlist:focus{outline:none}
.mopt{display:flex;align-items:center;gap:10px;min-height:32px;padding:6px 8px 6px 10px;border-radius:var(--r-sm);font-size:var(--t-sm);line-height:1.3;cursor:var(--cursor-interaction,pointer);-webkit-user-select:none;user-select:none}
:root[data-touch="true"] .mopt{min-height:42px}
.mopt[data-active="true"]{background:var(--soft)}
.mlist:focus-visible .mopt[data-active="true"]{box-shadow:inset 0 0 0 2px var(--focus)}
.mopt .ml{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mopt .mh{flex:none;color:var(--muted);font-size:var(--t-xs);font-variant-numeric:tabular-nums;white-space:nowrap}
.mopt>.ico{flex:none;width:15px;height:15px}
.mopt .ck{color:var(--accent);visibility:hidden}
.mopt[aria-selected="true"],.mopt[aria-checked="true"]{font-weight:var(--w-medium)}
.mopt[aria-selected="true"] .ck,.mopt[aria-checked="true"] .ck{visibility:visible}
.mopt[aria-disabled="true"]{color:var(--muted);cursor:default}
.mopt[aria-disabled="true"][data-active="true"]{background:var(--soft)}
.mopt .logo.sm{box-shadow:var(--edge)}
.mopt.danger{color:color-mix(in srgb,var(--danger) 85%,var(--fg))}
.mgrp{padding:9px 10px 3px;color:var(--muted);font-size:var(--t-label);font-weight:var(--w-semibold);letter-spacing:.01em}
.mgrp:first-child{padding-top:4px}
.mnote{padding:10px 12px;color:var(--muted);font-size:var(--t-sm)}

.cal{min-width:0}
.cal-head{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:8px;padding:14px 16px 4px}
.cal-end{display:grid;grid-template-columns:8px minmax(0,1fr);column-gap:10px;align-items:center;min-width:0;padding:7px 12px 8px;border:0;border-radius:var(--r-ctl);background:var(--pop);box-shadow:inset 0 0 0 var(--hw) var(--hc);color:var(--fg);text-align:left;transition:box-shadow var(--d-1) var(--e-out)}
.cal-end::before{content:"";grid-row:1 / span 2;width:8px;height:8px;border-radius:2px;background:var(--accent);opacity:.35;transition:opacity var(--d-1) var(--e-out)}
.cal-end:hover{box-shadow:inset 0 0 0 var(--hw) color-mix(in srgb,var(--fg) 30%,transparent)}
.cal-end :is(.k,.ek){grid-column:2;color:var(--muted);font-size:var(--t-label);font-weight:var(--w-regular);line-height:1.35}
.cal-end :is(.v,.ev){grid-column:2;font-size:var(--t-sm);font-weight:var(--w-semibold);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cal-end :is(.v,.ev).none{color:var(--muted);font-weight:var(--w-regular)}
.cal-end[aria-pressed="true"]{box-shadow:inset 0 0 0 1px var(--accent),0 0 0 3px var(--accent-ring)}
.cal-end[aria-pressed="true"]::before{opacity:1}
.cal-to{flex:none;width:14px;height:14px;color:var(--muted)}
.cal-body{display:flex;min-height:0;overflow:auto}
.cal-presets{flex:none;display:flex;flex-direction:column;gap:1px;width:176px;padding:12px 10px;background:color-mix(in srgb,var(--fg) 3%,transparent);box-shadow:inset calc(var(--hw) * -1) 0 0 var(--div)}
.cal-label{margin:2px 10px 6px;color:var(--muted);font-size:var(--t-label);font-weight:var(--w-semibold);letter-spacing:.01em}
.cal-pre{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0 10px;border:0;border-radius:var(--r-sm);background:none;color:var(--fg-2);font-size:var(--t-sm);text-align:left;white-space:nowrap;transition:background-color var(--d-1) var(--e-out),color var(--d-1) var(--e-out)}
.cal-pre:hover:not(:disabled){background:var(--soft);color:var(--fg)}
.cal-pre[aria-pressed="true"]{background:var(--pop);color:var(--fg);font-weight:var(--w-semibold);box-shadow:var(--edge),0 1px 2px rgb(20 20 19 / .06)}
.cal-pre .ml{flex:1}
.cal-pre .ico{display:none}
.cal-pre::after{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--accent);opacity:0}
.cal-pre[aria-pressed="true"]::after{opacity:1}
.cal-main{display:flex;flex-direction:column;min-width:0}
.cal-months{position:relative;display:flex;gap:28px;padding:12px 16px 8px}
.cal-month{width:calc(7 * var(--day))}
.cal-mhead{display:flex;align-items:center;justify-content:center;height:28px;margin-bottom:4px;font-size:var(--t-sm);font-weight:var(--w-semibold)}
.cal-months .cal-nav{position:absolute;top:12px;width:28px;height:28px;min-height:28px;color:var(--fg-2)}
.cal-months .cal-nav.prev{left:14px}
.cal-months .cal-nav.next{right:14px}
.cal-grid{border-collapse:collapse;border-spacing:0;table-layout:fixed;font:inherit}
.cal .cal-grid :is(th,td){box-shadow:none;white-space:normal}
.cal .cal-grid th{position:static;width:var(--day);height:26px;padding:0;background:none;color:var(--muted);font-size:var(--t-label);font-weight:var(--w-regular);text-align:center}
.cal-grid td{position:relative;width:var(--day);height:var(--day);padding:0;text-align:center}
.cal-grid td.r-in::before,.cal-grid td.r-start::before,.cal-grid td.r-end::before{content:"";position:absolute;inset:2px 0;background:var(--accent-wash)}
.cal-grid td.r-start::before{left:50%}
.cal-grid td.r-end::before{right:50%}
.cal-grid td.r-start.r-end::before{display:none}
.cal-grid td.r-in.wk0::before,.cal-grid td.r-in.m1::before,.cal-grid td.r-end.wk0::before{left:2px;border-radius:8px 0 0 8px}
.cal-grid td.r-in.wk6::before,.cal-grid td.r-in.mz::before,.cal-grid td.r-start.wk6::before{right:2px;border-radius:0 8px 8px 0}
.cal-grid td.r-end.wk0::before,.cal-grid td.r-start.wk6::before{display:none}
.cal-day{position:relative;z-index:1;display:grid;place-items:center;width:calc(var(--day) - 4px);height:calc(var(--day) - 4px);margin:0 auto;padding:0;border:0;border-radius:8px;background:none;color:var(--fg);font-size:var(--t-sm);font-variant-numeric:tabular-nums;transition:background-color var(--d-1) var(--e-out)}
.cal-day:hover:not(:disabled){background:var(--soft-2)}
.cal-day:disabled{color:var(--muted);opacity:.45;cursor:default}
.cal-day.today::after{content:"";position:absolute;bottom:4px;left:50%;width:3px;height:3px;margin-left:-1.5px;border-radius:50%;background:currentColor;opacity:.55}
.cal-grid td.r-start .cal-day,.cal-grid td.r-end .cal-day,.cal-grid td.r-solo .cal-day,.cal-grid td.r-start .cal-day:hover,.cal-grid td.r-end .cal-day:hover,.cal-grid td.r-solo .cal-day:hover{background:var(--accent);color:var(--on-accent);font-weight:var(--w-semibold)}
.cal-day:focus-visible{outline:none;box-shadow:0 0 0 2px var(--pop),0 0 0 4px var(--accent);z-index:2}
.cal-foot{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px 16px;box-shadow:inset 0 var(--hw) 0 var(--div)}
.cal-sum{flex:1 1 160px;min-width:0;margin:0;color:var(--muted);font-size:var(--t-xs);font-variant-numeric:tabular-nums}
.cal-sum strong{color:var(--fg);font-weight:var(--w-semibold)}
.cal-foot .btn.primary{padding:0 14px}
@media (max-width:620px){.cal-body{flex-direction:column}.cal-presets{flex-direction:row;flex-wrap:wrap;width:auto;gap:6px;padding:12px 14px;box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--div)}.cal-label{flex-basis:100%;margin:0 2px 2px}.cal-pre{flex:none;width:auto;min-height:30px;padding:0 12px;border-radius:var(--r-pill);background:var(--pop);box-shadow:inset 0 0 0 var(--hw) var(--hc);font-size:var(--t-xs)}.cal-pre[aria-pressed="true"]{box-shadow:inset 0 0 0 1.5px var(--fg)}.cal-pre::after{display:none}.cal-head{padding:12px 14px 0}.cal-months{justify-content:center;padding:12px 14px 6px}.cal-foot{padding:12px 14px}}
@media (max-width:380px){.cal-head{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.cal-head>.cal-to{display:none}}

.k-followed{padding:0!important;height:auto!important;min-height:0!important;max-height:none!important;overflow:hidden!important}
.k-followed>:not(.k-follow){display:none!important}
.k-unfollowed:focus{outline:none}
.k-follow{display:flex;align-items:center;gap:10px;min-height:44px;padding:calc(8px + var(--safe-top)) calc(8px + var(--safe-right)) calc(8px + var(--safe-bottom)) calc(16px + var(--safe-left))}
.k-follow>.k-logo{color:var(--muted)}
.k-follow__words{flex:1 1 auto;display:flex;flex-wrap:wrap;align-items:baseline;column-gap:8px;min-width:0;margin:0;font-size:var(--t-sm);line-height:20px}
.k-follow__name{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fg);font-weight:var(--w-medium)}
.k-follow__note{color:var(--muted);white-space:nowrap}
.k-follow__show{flex:none}

.sk{display:block;height:12px;border-radius:var(--r-sm);background:var(--skel)}
@media (prefers-reduced-motion:no-preference){.sk{background:linear-gradient(90deg,var(--skel) 30%,color-mix(in srgb,var(--skel) 45%,var(--bg)) 50%,var(--skel) 70%) 0 0/300% 100%;animation:shimmer 1.6s linear infinite}}
@keyframes shimmer{from{background-position:100% 0}to{background-position:0 0}}
@keyframes pulse{50%{opacity:.5}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}
@media (forced-colors:active){.cal-grid td.r-start .cal-day,.cal-grid td.r-end .cal-day,.cal-grid td.r-solo .cal-day{forced-color-adjust:none;background:Highlight;color:HighlightText}input.check:checked{forced-color-adjust:none;background:Highlight;border-color:Highlight}input.radio:checked{forced-color-adjust:none;background:Highlight;border-color:Highlight}}
:root{--pad:20px}
@media (max-width:560px){:root{--pad:16px}}
body{font-variant-numeric:tabular-nums}
.app{position:relative;min-height:100%;scrollbar-width:thin;scrollbar-color:var(--soft-2) transparent}
:root[data-display="inline"] .app{max-height:var(--host-max);overflow-y:auto;overscroll-behavior:contain}
.wrap{max-width:1120px;margin:0 auto;padding:calc(var(--pad) - 4px + var(--safe-top)) calc(var(--pad) + var(--safe-right)) calc(var(--pad) + var(--safe-bottom)) calc(var(--pad) + var(--safe-left))}
.busy{position:sticky;top:0;z-index:5;height:2px;margin-bottom:-2px;overflow:hidden;opacity:0;transition:opacity var(--d-2) var(--e-std)}
.busy::after{content:"";position:absolute;inset:0 auto 0 0;width:34%;border-radius:2px;background:var(--accent);animation:thread 1.1s var(--e-std) infinite}
.app[data-busy="true"] .busy{opacity:1}
@keyframes thread{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}
.app[data-busy="true"] .table-wrap{opacity:.55;transition:opacity var(--d-2) var(--e-std)}
#head>.k-eyebrow{margin-bottom:12px}
.head{display:flex;align-items:flex-start;gap:12px 14px;flex-wrap:wrap}
.ident{display:flex;align-items:flex-start;gap:14px;flex:1 1 320px;min-width:0}
.mosaic{flex:none;display:flex;flex-wrap:wrap;gap:1px;width:44px;height:44px;border-radius:var(--r-ctl);overflow:hidden;background:var(--hc);box-shadow:var(--edge),var(--lift)}
.mosaic>*{display:block;width:21.5px;height:21.5px;object-fit:cover;background:var(--thumb)}
.mosaic.solo{display:grid;place-items:center;background:var(--thumb);color:var(--muted)}
.mosaic.solo .ico{width:20px;height:20px;opacity:.7}
.id-text{flex:1;min-width:0;padding-top:1px}
h1{font-size:var(--t-title);line-height:1.25;font-weight:var(--w-semibold);letter-spacing:-.018em;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.crumb{display:flex;flex-wrap:wrap;align-items:center;margin-top:4px;color:var(--muted);font:var(--t-sm)/1.5 var(--sans)}
.crumb>span{overflow-wrap:anywhere}
.crumb>span:not(:last-child)::after{content:"\00b7";margin:0 .45em}
.head .acts{flex:none;margin-left:auto}
.btn .ico.ext{width:14px;height:14px;color:var(--muted)}
.rule{margin-top:16px;border-radius:var(--r-ctl);background:var(--soft);box-shadow:inset 0 0 0 var(--hw) var(--div)}
.rule-bar{display:flex;align-items:center;gap:12px;min-height:44px;padding:6px 6px 6px 12px}
.rule-k{flex:none;width:40px;color:var(--muted);font-size:var(--t-xs);font-weight:var(--w-medium)}
.rule-sum{flex:1;min-width:0;color:var(--fg-2);font-size:var(--t-sm);line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rule-bar .btn{gap:4px;padding:0 8px 0 10px;color:var(--fg-2)}
.rule-bar .btn .ico{width:12px;height:12px;color:var(--muted);transition:transform var(--d-2) var(--e-out)}
.rule-bar .btn[aria-expanded="true"]{color:var(--fg);background:var(--soft-2)}
.rule-bar .btn[aria-expanded="true"] .ico{transform:rotate(180deg)}
.rule-list{margin:0;padding:2px 12px 10px 64px}
.rule-row{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;padding:7px 0;box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--div)}
.rule-row:last-child{box-shadow:none;padding-bottom:2px}
.rule-row dt{color:var(--muted);font-size:var(--t-xs);line-height:18px;overflow-wrap:anywhere}
.rule-row dd{margin:0;color:var(--fg);font-size:var(--t-sm);line-height:18px;overflow-wrap:anywhere}
.rule-row .vals{display:block;margin-top:2px;color:var(--fg-2)}
.rule-row .sub-cond{display:block}
.rule-row .sub-cond+.sub-cond{margin-top:2px}
.summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin-top:14px;color:var(--muted);font-size:var(--t-xs)}
.table-wrap{margin-top:14px;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift);overflow:hidden}
table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;font:var(--t-sm)/18px var(--sans);font-variant-numeric:tabular-nums}
th,td{padding:8px 12px;text-align:left;vertical-align:middle;box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--div)}
thead th{color:var(--muted);font-size:var(--t-xs);line-height:16px;font-weight:var(--w-medium);box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--hc)}
tbody tr:last-child>*{box-shadow:none}
th:first-child,td:first-child{padding-left:16px}
th:last-child,td:last-child{padding-right:16px}
.c-price{width:112px;text-align:right}
.c-av{width:124px;padding-left:28px}
.c-st{width:112px}
.p{display:flex;align-items:center;gap:12px;min-width:0}
.thumb{flex:none;display:grid;place-items:center;width:40px;height:48px;border-radius:var(--r-ctl);overflow:hidden;background:var(--thumb);box-shadow:var(--edge);color:var(--muted)}
.thumb img{display:block;width:100%;height:100%;object-fit:cover}
.thumb .ico{width:18px;height:18px}
.pt{flex:1;min-width:0}
.nm{display:block;color:var(--fg);font-weight:var(--w-medium);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{display:block;margin-top:2px;color:var(--muted);font-size:var(--t-xs);line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub .av-in{display:none}
.st-in{display:none;margin-top:4px}
.why{display:block;margin-top:2px;color:color-mix(in srgb,var(--warning) 82%,var(--fg));font-size:var(--t-xs);line-height:16px;overflow-wrap:anywhere}
.why.err{color:color-mix(in srgb,var(--danger) 82%,var(--fg))}
.now{display:block;color:var(--fg)}
.was{display:block;margin-top:2px;color:var(--muted);font-size:var(--t-xs);line-height:16px;white-space:nowrap}
.was s{text-decoration-thickness:1px}
.av,.st{color:var(--muted)}
.av.out{color:var(--fg);font-weight:var(--w-medium)}
.pager{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px;color:var(--muted);font-size:var(--t-xs);line-height:16px}
.pager .count{flex:1 1 200px;min-width:0}
.pager .count b{color:var(--fg);font-weight:var(--w-medium)}
.pager .err{flex:1 1 200px;min-width:0;color:var(--danger)}
.pager .btn{gap:4px}
.pager .btn .ico{width:14px;height:14px}
.pager .prev{padding:0 10px 0 6px}
.pager .next{padding:0 6px 0 10px}
.pager .btn:disabled{background:transparent;box-shadow:none}
.calm{margin-top:14px;padding:28px 24px;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift)}
.calm h2{font-size:var(--t-md);line-height:20px;font-weight:var(--w-semibold)}
.calm p{margin-top:4px;color:var(--muted);font-size:var(--t-sm);line-height:20px;max-width:62ch}
.notes{margin-top:12px;color:var(--muted);font-size:var(--t-xs)}
.notes li{margin-top:2px}
.skel{display:flex;flex-direction:column;gap:12px;margin-top:16px}
.skel .sk.t{width:55%;height:16px}
.skel .sk.r{height:48px;border-radius:var(--r-ctl)}
@media (max-width:560px){
  .c-av{display:none}
  .c-st{width:104px}
  .c-price{width:96px}
  .sub .av-in{display:inline}
  .head .acts{margin-left:58px}
  .rule-list{padding-left:12px}
  .rule-row{grid-template-columns:minmax(0,1fr);gap:2px}
}
@media (max-width:480px){
  .c-st{display:none}
  .st-in{display:block}
  .was,.sub{white-space:normal}
  .pager .count,.pager .err{flex-basis:100%}
  .pager .prev{margin-left:auto}
}
</style>
</head>
<body>
<svg class="sprite" aria-hidden="true" focusable="false">
<symbol id="i-ext" viewBox="0 0 16 16"><path d="M6.5 3.5h-3v9h9v-3M9.5 2.5h4v4M13.5 2.5 7.5 8.5"/></symbol>
<symbol id="i-down" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></symbol>
<symbol id="i-back" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></symbol>
<symbol id="i-chevron" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5L6 12.5"/></symbol>
<symbol id="i-image" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><circle cx="6" cy="6" r="1.25"/><path d="M2.5 11l3-3 3 3 2-2 3 3"/></symbol>
</svg>
<div class="app" id="app" data-busy="false">
<div class="busy" aria-hidden="true"></div>
<div class="wrap" id="wrap"></div>
</div>
<script>
var KIT = (function () {
  var SVG = "http://www.w3.org/2000/svg";
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function svg(tag, attrs) { var n = document.createElementNS(SVG, tag); Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); }); return n; }
  function logo(size) {
    var s = svg("svg", { "class": "k-logo", width: size || 13, height: size || 13, viewBox: "4 4 24 24", fill: "none", "aria-hidden": "true", focusable: "false" });
    s.appendChild(svg("path", { d: "M8.5 5.5v21M23.5 5.5v21", stroke: "currentColor", "stroke-width": "2.6", "stroke-linecap": "square" }));
    s.appendChild(svg("circle", { cx: "16", cy: "16", r: "4.2", fill: "currentColor" }));
    return s;
  }
  function lockup() { var n = el("span", "k-brand"); n.appendChild(logo()); n.appendChild(el("span", "k-brand__name", "Get MCP Ads")); return n; }
  function eyebrow(app, scope, node) {
    var n = node || el("p", "k-eyebrow");
    n.classList.add("k-eyebrow"); n.textContent = "";
    n.appendChild(lockup());
    var parts = [app, scope].filter(function (x) { return typeof x === "string" && x; });
    parts.forEach(function (x, i) {
      var sep = el("span", "k-eyebrow__sep", "/"); sep.setAttribute("aria-hidden", "true");
      n.appendChild(sep);
      n.appendChild(el("span", i === 0 ? "k-eyebrow__app" : "k-eyebrow__scope", x));
    });
    return n;
  }
  function followed(box, name, onShow) {
    var line = box.firstElementChild && box.firstElementChild.classList.contains("k-follow") ? box.firstElementChild : null;
    function release() {
      if (!line.parentNode) return;
      var had = line.contains(document.activeElement);
      line.remove(); box.classList.remove("k-followed");
      if (had) { if (!box.hasAttribute("tabindex")) { box.setAttribute("tabindex", "-1"); box.classList.add("k-unfollowed"); } box.focus({ preventScroll: true }); }
    }
    if (!line) {
      line = el("div", "k-follow");
      var words = el("p", "k-follow__words"), show = el("button", "btn ghost sm k-follow__show", "Show here");
      words.appendChild(el("span", "k-follow__name"));
      words.appendChild(el("span", "k-follow__note", "Shown in the card above"));
      show.type = "button";
      show.onclick = function () { var next = line.kitShow; release(); if (next) next(); };
      line.appendChild(logo()); line.appendChild(words); line.appendChild(show);
      box.insertBefore(line, box.firstChild);
      box.classList.add("k-followed");
    }
    line.kitShow = onShow;
    var n = line.querySelector(".k-follow__name");
    n.textContent = name || ""; n.hidden = !name; n.title = name || "";
    return { release: release };
  }
  return { SVG_NS: SVG, logo: logo, lockup: lockup, eyebrow: eyebrow, followed: followed };
})();
(function () {
"use strict";

var OPEN_TOOL = "open_product_set";
var EN_DASH = String.fromCharCode(8211), MINUS = String.fromCharCode(8722);
var STALE_TOOL = /trusted tool scope|unknown tool|tool not found|no such tool|not a known tool/i;

var S = {
  host: { ready: false, failed: false, tools: false, links: false, context: null, maxHeight: 0, display: "inline" },
  locale: "en-US",
  data: null, workspace: null,
  offset: 0, lengths: [], cursors: [],
  phase: "waiting", phaseText: "",
  busy: false, error: "", retry: null, epoch: 0,
  ruleOpen: false, closed: false, routed: false
};
var pending = new Map(), nextId = 1;

function $(id) { return document.getElementById(id); }
function str(v, max) { var s = typeof v === "string" ? v : typeof v === "number" && isFinite(v) ? String(v) : ""; return max && s.length > max ? s.slice(0, max) : s; }
function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
function obj(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : null; }
function arr(v) { return Array.isArray(v) ? v : []; }
function parseJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function append(el, kids) {
  if (kids === null || kids === undefined || kids === false) return;
  if (Array.isArray(kids)) { kids.forEach(function (k) { append(el, k); }); return; }
  el.appendChild(typeof kids === "object" ? kids : document.createTextNode(String(kids)));
}
function h(tag, attrs, kids) {
  var el = document.createElement(tag);
  if (attrs) Object.keys(attrs).forEach(function (k) {
    var v = attrs[k]; if (v === null || v === undefined || v === false) return;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.indexOf("on") === 0 && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  });
  append(el, kids);
  return el;
}
function icon(id, cls) {
  var s = document.createElementNS(KIT.SVG_NS, "svg"); s.setAttribute("class", "ico" + (cls ? " " + cls : "")); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
  var u = document.createElementNS(KIT.SVG_NS, "use"); u.setAttribute("href", "#" + id); s.appendChild(u); return s;
}
function safeUrl(u) { u = str(u, 4000); if (!u) return ""; try { var p = new URL(u); return p.protocol === "https:" && !p.username && !p.password ? p.href : ""; } catch (e) { return ""; } }
function fmtCount(n) { try { return new Intl.NumberFormat(S.locale).format(n); } catch (e) { return String(n); } }
function readAt(iso) {
  var d = new Date(str(iso)); if (isNaN(d.getTime())) return "";
  var today = new Date().toDateString() === d.toDateString();
  try { return new Intl.DateTimeFormat(S.locale, today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d); } catch (e) { return ""; }
}
function amount(s) {
  var t = str(s).replace(/[^\d.,]/g, ""); if (!/\d/.test(t)) return null;
  var i = Math.max(t.lastIndexOf("."), t.lastIndexOf(",")), tail = i >= 0 ? t.length - i - 1 : 0;
  var dec = i >= 0 && tail > 0 && tail <= 2;
  var whole = (dec ? t.slice(0, i) : t).replace(/[.,]/g, ""), frac = dec ? t.slice(i + 1) : "";
  var n = parseFloat(whole + (frac ? "." + frac : ""));
  return isFinite(n) ? n : null;
}
function cap(s) { s = str(s); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

function payloadOf(sc) {
  sc = obj(sc); if (!sc) return null;
  var ws = obj(sc.workspace); if (ws && str(ws.id)) S.workspace = { id: str(ws.id, 120), name: str(ws.name, 120) };
  var r = obj(sc.result) || sc;
  return Array.isArray(r.products) && (obj(r.catalog) || obj(r.product_set)) ? r : null;
}
function total(d) {
  var t = num(d.total); if (t !== null) return t;
  var ps = obj(d.product_set), c = obj(d.catalog);
  return num(ps && ps.product_count) !== null ? ps.product_count : num(c && c.product_count);
}
function isSet(d) { return !!obj(d.product_set); }
function full(d) { return d.fields !== "minimal"; }

function eyebrow(d) {
  var acc = obj(d.account) || {};
  return KIT.eyebrow(isSet(d) ? "Product set" : "Catalog", str(acc.name, 120) || str(acc.id, 120));
}
function mosaic(d) {
  var urls = arr(d.products).map(function (p) { p = obj(p) || {}; return safeUrl(p.thumbnail) || safeUrl(p.image_url); }).filter(Boolean).slice(0, 4);
  if (!urls.length) return h("div", { class: "mosaic solo", "aria-hidden": "true" }, icon("i-image"));
  var box = h("div", { class: "mosaic", "aria-hidden": "true" });
  for (var i = 0; i < 4; i++) {
    if (urls[i]) { var img = h("img", { src: urls[i], alt: "", loading: "lazy", referrerpolicy: "no-referrer" }); img.addEventListener("error", function () { if (this.parentNode) this.parentNode.replaceChild(h("span"), this); }); box.appendChild(img); }
    else box.appendChild(h("span"));
  }
  return box;
}
function openLink(url) {
  url = safeUrl(url); if (!url) return;
  var fallback = function () { try { window.open(url, "_blank", "noopener"); } catch (e) { } };
  if (!S.host.links) { fallback(); return; }
  request("ui/open-link", { url: url }, 10000).then(function (r) { if (r && r.isError) fallback(); }).catch(fallback);
}
function header(d) {
  var c = obj(d.catalog) || {}, ps = obj(d.product_set);
  var title = ps ? str(ps.name, 300) || "Product set " + str(ps.id) : str(c.name, 300) || "Catalog " + str(c.id);
  var crumbs = [h("span", { text: "Meta" })];
  if (ps) { if (str(c.name)) crumbs.push(h("span", { text: str(c.name, 200) })); crumbs.push(h("span", { text: "Set " + str(ps.id, 60) })); }
  else { if (str(c.business)) crumbs.push(h("span", { text: str(c.business, 200) })); crumbs.push(h("span", { text: "Catalog " + str(c.id, 60) })); }
  var url = safeUrl(d.commerce_manager_url);
  var acts = url ? h("div", { class: "acts" }, h("a", { class: "btn", id: "cm", href: url, target: "_blank", rel: "noopener noreferrer", onclick: function (e) { e.preventDefault(); openLink(url); } }, ["Commerce Manager", icon("i-ext", "ext"), h("span", { class: "sr", text: " (opens in a new tab)" })])) : null;
  return h("header", { id: "head" }, [eyebrow(d), h("div", { class: "head" }, [h("div", { class: "ident" }, [mosaic(d), h("div", { class: "id-text" }, [h("h1", { text: title, title: title }), h("p", { class: "crumb" }, crumbs)])]), acts])]);
}
function rule(d) {
  var ps = obj(d.product_set), fr = ps && obj(ps.filter_rule); if (!fr) return null;
  var conds = arr(fr.conditions).map(obj).filter(Boolean);
  var summary = str(fr.summary, 2000);
  if (!summary && !conds.length) return null;
  var open = S.ruleOpen && conds.length > 0;
  var any = fr.match === "any";
  var lead = open ? (conds.length === 1 ? "1 condition" : conds.length + (any ? " conditions, any can match" : fr.match === "all" ? " conditions, all must match" : " conditions")) : summary;
  var toggle = conds.length ? h("button", { type: "button", class: "btn sm ghost", id: "rule-toggle", "aria-expanded": String(open), "aria-controls": "rule-list", onclick: function () { S.ruleOpen = !S.ruleOpen; render(); var t = $("rule-toggle"); if (t) t.focus(); } }, ["Full rule", icon("i-down")]) : null;
  var bar = h("div", { class: "rule-bar" }, [h("span", { class: "rule-k", text: "Filter" }), h("span", { class: "rule-sum", text: lead, title: summary }), toggle]);
  var list = open ? h("dl", { class: "rule-list", id: "rule-list" }, conds.map(function (c) {
    var vals = arr(c.values).map(function (v) { return str(v, 200); }).filter(Boolean);
    var group = c.field === "group";
    return h("div", { class: "rule-row" + (group ? " group" : "") }, [h("dt", { text: str(c.label, 120) || str(c.field, 120) }), h("dd", null, group && vals.length ? vals.map(function (v) { return h("span", { class: "sub-cond", text: v }); }) : [str(c.text, 400), vals.length ? h("span", { class: "vals", text: vals.join(", ") }) : null])]);
  })) : null;
  return h("section", { class: "rule", "aria-label": "Set filter" }, [bar, list]);
}
function badge(level, text) { return h("span", { class: "badge", "data-level": level || null, text: text }); }
function outOfStock(p) { var a = str(p.availability).toLowerCase(); return a === "out of stock" || a === "discontinued"; }
function summary(d) {
  if (!full(d)) return null;
  var e = obj(d.eligibility) || {}, products = arr(d.products).map(obj).filter(Boolean);
  var na = num(e.not_approved) || 0, is = num(e.issues) || 0, pe = num(e.pending) || 0;
  var out = products.filter(outOfStock).length;
  if (!na && !is && !pe && !out) return null;
  var parts = [];
  if (na) parts.push(badge("danger", na + " not approved"));
  if (is) parts.push(badge("warning", is + " with issues"));
  if (pe) parts.push(badge("", pe + " in review"));
  if (out) parts.push(badge("", out + " out of stock"));
  parts.push(h("span", { text: "on this page" }));
  return h("div", { class: "summary", id: "summary" }, parts);
}
function thumb(p) {
  var box = h("div", { class: "thumb" });
  var urls = [safeUrl(p.thumbnail), safeUrl(p.image_url)].filter(Boolean);
  var miss = function () { box.textContent = ""; box.appendChild(icon("i-image")); box.setAttribute("data-missing", "true"); };
  if (!urls.length) { miss(); return box; }
  var img = h("img", { src: urls[0], alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
  var i = 0;
  img.addEventListener("error", function () { i++; if (urls[i] && urls[i] !== urls[i - 1]) img.src = urls[i]; else miss(); });
  box.appendChild(img);
  return box;
}
function priceCell(p) {
  var price = str(p.price, 40), sale = str(p.sale_price, 40);
  var a = amount(price), b = amount(sale);
  if (sale && price && sale !== price && a !== null && b !== null && b < a) {
    var off = Math.round((1 - b / a) * 100);
    return h("td", { class: "c-price" }, [h("span", { class: "now", text: sale }), h("span", { class: "was" }, [h("s", { text: price }), h("span", { class: "sr", text: " before" }), off > 0 ? "  " + MINUS + off + "%" : null])]);
  }
  return h("td", { class: "c-price" }, h("span", { class: "now", text: price || sale }));
}
function statusCell(p) {
  var e = str(p.eligibility), n = arr(p.issues).length;
  if (e === "not_approved") return h("td", { class: "c-st" }, badge("danger", "Not approved"));
  if (e === "issues") return h("td", { class: "c-st" }, badge("warning", n === 1 ? "1 issue" : n > 1 ? n + " issues" : "Has issues"));
  if (e === "pending") return h("td", { class: "c-st" }, badge("", "In review"));
  if (e === "eligible") return h("td", { class: "c-st st", text: "Eligible" });
  return h("td", { class: "c-st st" });
}
function row(p) {
  var e = str(p.eligibility), issues = arr(p.issues).map(obj).filter(Boolean);
  var why = issues.map(function (i) { return str(i.title, 200); }).filter(Boolean).join(" · ");
  var errLevel = e === "not_approved" || issues.some(function (i) { return i.severity === "error"; });
  var name = str(p.name, 400) || str(p.retailer_id, 120) || str(p.id, 60);
  var subParts = [str(p.brand, 120), str(p.retailer_id, 120)].filter(Boolean).join(" · ");
  var av = str(p.availability, 60);
  return h("tr", { "data-id": str(p.id, 60), "data-eligibility": e || null }, [
    h("td", { class: "c-p" }, h("div", { class: "p" }, [thumb(p), h("div", { class: "pt" }, [
      h("span", { class: "nm", text: name, title: name }),
      h("span", { class: "sub" }, [subParts, av ? h("span", { class: "av-in", text: (subParts ? " · " : "") + cap(av) }) : null]),
      why ? h("span", { class: "why" + (errLevel ? " err" : ""), text: why }) : null,
      full(d0()) && e && e !== "eligible" ? h("span", { class: "st-in" }, statusCell(p).firstChild) : null
    ])])),
    priceCell(p),
    h("td", { class: "c-av av" + (outOfStock(p) ? " out" : ""), text: cap(av) }),
    full(d0()) ? statusCell(p) : h("td", { class: "c-st st" })
  ]);
}
function d0() { return S.data || {}; }
function table(d) {
  var products = arr(d.products).map(obj).filter(Boolean);
  var head = h("thead", null, h("tr", null, [h("th", { scope: "col", class: "c-p", text: "Product" }), h("th", { scope: "col", class: "c-price", text: "Price" }), h("th", { scope: "col", class: "c-av", text: "Availability" }), h("th", { scope: "col", class: "c-st", text: full(d) ? "Status" : "" })]));
  return h("div", { class: "table-wrap", id: "table" }, h("table", null, [h("caption", { class: "sr", text: "Products" }), head, h("tbody", null, products.map(row))]));
}
function pager(d) {
  var paging = obj(d.paging) || {}, n = arr(d.products).length, t = total(d);
  var left;
  if (S.error) left = h("p", { class: "err", role: "alert", text: S.error });
  else {
    var from = S.offset + 1, to = S.offset + n;
    left = h("p", { class: "count", id: "count" }, [h("b", { text: n ? fmtCount(from) + EN_DASH + fmtCount(to) : "0" }), t !== null ? " of " + fmtCount(t) + (t === 1 ? " product" : " products") : "", readAt(d.read_at) ? " · Read at " + readAt(d.read_at) : ""]);
  }
  var kids = [left];
  if (S.error && S.retry) kids.push(h("button", { type: "button", class: "btn sm", id: "retry", disabled: S.busy || null, onclick: function () { var r = S.retry; if (r) go(r.dir); } }, "Try again"));
  else {
    var canPrev = S.cursors.length > 0, canNext = !!(paging.has_next && str(paging.after));
    if (canPrev || canNext) {
      kids.push(h("button", { type: "button", class: "btn sm prev", id: "prev", disabled: !canPrev || S.busy || null, onclick: function () { go("prev"); } }, [icon("i-back"), "Previous"]));
      kids.push(h("button", { type: "button", class: "btn sm next", id: "next", disabled: !canNext || S.busy || null, onclick: function () { go("next"); } }, ["Next", icon("i-chevron")]));
    }
  }
  return h("nav", { class: "pager", "aria-label": "Pages" }, kids);
}
function empty(d) {
  var c = obj(d.catalog) || {};
  var where = str(c.name, 200) ? "No product in " + str(c.name, 200) + " matches the filter." : "No product in the catalog matches the filter.";
  return isSet(d)
    ? h("section", { class: "calm", id: "empty" }, [h("h2", { text: "No products in this set" }), h("p", { text: where + " Ads using this set have nothing to show." })])
    : h("section", { class: "calm", id: "empty" }, [h("h2", { text: "No products in this catalog" }), h("p", { text: "The catalog is empty. Products appear here once its feed or app adds them." })]);
}
function notes(d) {
  var w = arr(d.warnings).map(function (x) { return str(x, 300); }).filter(Boolean).slice(0, 3);
  return w.length ? h("ul", { class: "notes" }, w.map(function (x) { return h("li", { text: x }); })) : null;
}
function waiting() {
  return h("div", { class: "skel", "aria-busy": "true" }, [KIT.eyebrow("Product set"), h("span", { class: "sk t" }), h("span", { class: "sk r" }), h("span", { class: "sk r" }), h("span", { class: "sk r" })]);
}
function render() {
  var wrap = $("wrap"); if (!wrap) return;
  wrap.textContent = "";
  $("app").setAttribute("data-busy", String(S.busy));
  var d = S.data;
  if (!d) {
    if (S.phase === "waiting") wrap.appendChild(waiting());
    else wrap.appendChild(h("div", null, [KIT.eyebrow("Product set"), h("section", { class: "calm" }, [h("h2", { text: S.phase === "offline" ? "Open this card from a conversation" : "The products could not be read" }), h("p", { text: S.phaseText })])]));
    reportSize(); return;
  }
  var products = arr(d.products);
  append(wrap, [header(d), rule(d)]);
  if (!products.length && S.offset === 0 && !S.error) append(wrap, empty(d));
  else append(wrap, [summary(d), table(d), pager(d)]);
  append(wrap, notes(d));
  reportSize();
}

function argsFor(dir) {
  var d = S.data, req = obj(d.request) || {}, paging = obj(d.paging) || {}, acc = obj(d.account) || {};
  var a = { accountId: str(acc.id, 128) };
  if (str(req.productSetId)) a.productSetId = str(req.productSetId, 64);
  else if (str(req.catalogId)) a.catalogId = str(req.catalogId, 64);
  else if (obj(d.product_set)) a.productSetId = str(d.product_set.id, 64);
  else a.catalogId = str(obj(d.catalog) && d.catalog.id, 64);
  if (num(req.limit)) a.limit = req.limit;
  if (dir === "next") a.after = str(paging.after, 2000);
  else if (S.cursors.length > 1) a.after = S.cursors[S.cursors.length - 2];
  if (S.workspace && S.workspace.id) a.workspace_id = S.workspace.id;
  return a;
}
function errorOf(r) { var res = obj(r); return res && res.isError ? resultText(res) || "error" : ""; }
function resultText(r) { return arr(r && r.content).map(obj).filter(function (b) { return b && b.type === "text"; }).map(function (b) { return str(b.text, 600); }).join(" ").trim(); }
function toolsCall(name, args) {
  var routed = function () { return request("tools/call", { name: "run_tool", arguments: { name: name, arguments: args } }, 30000).then(function (r) { S.routed = true; return r; }); };
  if (S.routed) return routed();
  return request("tools/call", { name: name, arguments: args }, 30000).then(function (r) { return STALE_TOOL.test(errorOf(r)) ? routed() : r; }, function (e) { if (STALE_TOOL.test(str(e && e.message))) return routed(); throw e; });
}
function reason(text) {
  var s = str(text).toLowerCase();
  if (/in time|timeout|timed out/.test(s)) return " Meta didn’t answer in time.";
  if (/rate.?limit|too many|throttl|\b429\b|\(#17\)|80004/.test(s)) return " Meta is limiting requests right now.";
  if (/reconnect|expired|revoked|unauthori[sz]ed|\b401\b|oauth/.test(s)) return " The Meta connection needs attention.";
  if (/plan|allowance/.test(s)) return " Your plan does not allow more calls right now.";
  return "";
}
function go(dir) {
  if (!S.data || S.busy || !S.host.tools) return;
  var args = argsFor(dir);
  if (dir === "next" && !args.after) return;
  if (dir === "prev" && !S.cursors.length) return;
  var epoch = ++S.epoch, n = arr(S.data.products).length;
  S.busy = true; S.error = ""; S.retry = null; render();
  toolsCall(OPEN_TOOL, args).then(function (r) {
    if (epoch !== S.epoch || S.closed) return;
    var res = obj(r); if (!res) throw new Error("");
    if (res.isError) throw new Error(resultText(res));
    var next = payloadOf(res.structuredContent) || payloadOf(parseJson(resultText(res)));
    if (!next) throw new Error("");
    if (dir === "next") { S.lengths.push(n); S.offset += n; S.cursors.push(args.after); }
    else { S.cursors.pop(); var back = S.lengths.pop(); S.offset = Math.max(0, S.offset - (back !== undefined ? back : arr(next.products).length)); }
    S.data = next; S.busy = false; render(); updateContext();
    var focus = $(dir === "next" ? "next" : "prev"); if (focus && !focus.disabled) focus.focus(); else { var c = $("count"); if (c) { c.setAttribute("tabindex", "-1"); c.focus(); } }
  }).catch(function (e) {
    if (epoch !== S.epoch || S.closed) return;
    S.busy = false;
    S.error = (dir === "next" ? "Couldn’t load the next page." : "Couldn’t load the previous page.") + reason(e && e.message);
    S.retry = { dir: dir };
    render();
    var t = $("retry"); if (t) t.focus();
  });
}
function updateContext() {
  if (!S.host.context || !S.host.context.text || !S.data) return;
  var d = S.data, n = arr(d.products).length, t = total(d), ps = obj(d.product_set), c = obj(d.catalog) || {};
  var what = ps ? "product set \"" + str(ps.name, 200) + "\" (" + str(ps.id, 60) + ")" : "catalog \"" + str(c.name, 200) + "\" (" + str(c.id, 60) + ")";
  var text = "The person is viewing products " + (S.offset + 1) + " to " + (S.offset + n) + (t !== null ? " of " + t : "") + " of the " + what + " in the card.";
  request("ui/update-model-context", { content: [{ type: "text", text: text }] }, 5000).catch(function () { S.host.context = null; });
}

function send(message) { parent.postMessage(Object.assign({ jsonrpc: "2.0" }, message), "*"); }
function request(method, params, timeout) {
  var id = nextId++;
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { pending.delete(id); reject(new Error("No answer came back in time.")); }, timeout || 15000);
    pending.set(id, { resolve: resolve, reject: reject, timer: timer });
    send({ id: id, method: method, params: params || {} });
  });
}
function applyHost(ctx, initial) {
  var root = document.documentElement;
  if (ctx.theme === "light" || ctx.theme === "dark") { root.setAttribute("data-theme", ctx.theme); root.style.colorScheme = ctx.theme; }
  var styles = obj(ctx.styles), vars = styles && obj(styles.variables), css = styles && obj(styles.css);
  if (vars) Object.keys(vars).forEach(function (k) { if (k.indexOf("--") === 0 && typeof vars[k] === "string") root.style.setProperty(k, vars[k]); });
  if (css && typeof css.fonts === "string") { var el = $("host-fonts"); if (!el) { el = h("style", { id: "host-fonts" }); document.head.appendChild(el); } el.textContent = css.fonts; }
  var ins = obj(ctx.safeAreaInsets);
  if (ins) ["top", "right", "bottom", "left"].forEach(function (side) { var v = num(ins[side]); if (v !== null && v >= 0) root.style.setProperty("--safe-" + side, v + "px"); });
  if (typeof ctx.displayMode === "string") { S.host.display = ctx.displayMode === "fullscreen" ? "fullscreen" : "inline"; root.setAttribute("data-display", S.host.display); }
  var dims = obj(ctx.containerDimensions);
  if (dims) { var mh = num(dims.maxHeight); S.host.maxHeight = mh && mh > 0 ? mh : 0; root.style.setProperty("--host-max", S.host.maxHeight ? S.host.maxHeight + "px" : "none"); }
  if (typeof ctx.locale === "string") { try { new Intl.NumberFormat(ctx.locale); S.locale = ctx.locale; } catch (e) { } }
  var dev = obj(ctx.deviceCapabilities); if (dev && typeof dev.touch === "boolean") root.setAttribute("data-touch", String(dev.touch));
  if (!initial) render();
}
var sizeTimer = 0, lastHeight = 0;
function reportSize() {
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(function () {
    if (S.closed || S.host.display === "fullscreen") return;
    var app = $("app"), height = Math.ceil(Math.max(app.getBoundingClientRect().height, app.scrollHeight));
    if (S.host.maxHeight) height = Math.min(height, S.host.maxHeight);
    if (height > 0 && Math.abs(height - lastHeight) > 1) { lastHeight = height; send({ method: "ui/notifications/size-changed", params: { height: height } }); }
  }, 60);
}
function onToolResult(params) {
  if (params.isError) {
    if (!S.data) { S.phase = "error"; S.phaseText = "Meta did not return this product set." + reason(resultText(params)); render(); }
    return;
  }
  var d = payloadOf(params.structuredContent) || payloadOf(parseJson(resultText(params)));
  if (!d) { if (!S.data) { S.phase = "error"; S.phaseText = "The result did not contain any products."; render(); } return; }
  S.epoch++; S.busy = false; S.error = ""; S.retry = null; S.offset = 0; S.lengths = []; S.cursors = [];
  S.data = d; render();
}
window.addEventListener("message", function (event) {
  if (event.source !== parent) return;
  var m = obj(event.data); if (!m || m.jsonrpc !== "2.0") return;
  if (m.id !== undefined && m.method === undefined) {
    var p = pending.get(m.id);
    if (p) { pending.delete(m.id); clearTimeout(p.timer); if (m.error) p.reject(new Error(str(obj(m.error) && m.error.message, 400))); else p.resolve(m.result); }
    return;
  }
  var params = obj(m.params) || {};
  if (m.method === "ui/notifications/tool-result") { onToolResult(params); return; }
  if (m.method === "ui/notifications/tool-input") return;
  if (m.method === "ui/notifications/tool-cancelled") { if (!S.data) { S.phase = "error"; S.phaseText = "The request was cancelled before the products were read."; render(); } return; }
  if (m.method === "ui/notifications/host-context-changed") { applyHost(params, false); return; }
  if (m.method === "ping" && m.id !== undefined) { send({ id: m.id, result: {} }); return; }
  if (m.method === "ui/resource-teardown" && m.id !== undefined) { S.closed = true; pending.forEach(function (q) { clearTimeout(q.timer); q.reject(new Error("closed")); }); pending.clear(); send({ id: m.id, result: {} }); return; }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
});
if (typeof ResizeObserver !== "undefined") new ResizeObserver(reportSize).observe($("app"));

try { new Intl.NumberFormat(navigator.language); S.locale = navigator.language || "en-US"; } catch (e) { }
render();
request("ui/initialize", {
  protocolVersion: "2026-01-26",
  appInfo: { name: "getmcpads-product-set", version: "1.0.0" },
  appCapabilities: { availableDisplayModes: ["inline"] }
}, 20000).then(function (result) {
  var r = obj(result); if (!r || !r.protocolVersion) throw new Error("No initialization");
  var caps = obj(r.hostCapabilities) || {}, umc = obj(caps.updateModelContext);
  S.host.ready = true;
  S.host.tools = !!caps.serverTools;
  S.host.links = !!caps.openLinks;
  S.host.context = umc && umc.text ? umc : null;
  applyHost(obj(r.hostContext) || {}, true);
  send({ method: "ui/notifications/initialized", params: {} });
  render();
}).catch(function () {
  S.host.failed = true;
  if (!S.data) { S.phase = "offline"; S.phaseText = "Open this product set from Claude, ChatGPT or another MCP Apps host."; }
  render();
});
})();
</${"script"}>
</body>
</html>`;
