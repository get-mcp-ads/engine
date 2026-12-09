export const DAILY_TRENDS_APP_HTML = String.raw`<!doctype html>
<html lang="en" data-theme="light" data-display="inline">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Daily trends</title>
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
:root{--pad:20px;--chart-h:232px;--t-read:20px;--hatch:color-mix(in srgb,var(--fg) 7%,transparent)}
:root[data-theme="dark"]{--hatch:color-mix(in srgb,var(--fg) 8%,transparent)}
@media (min-width:1000px){:root{--chart-h:280px}}
@media (max-width:560px){:root{--pad:16px;--t-fig:22px;--t-read:18px;--chart-h:196px}}
@media (max-width:360px){:root{--t-fig:20px;--t-read:17px}}
:root[data-display="fullscreen"]{--pad:28px;--chart-h:340px}
@media (max-width:560px){:root[data-display="fullscreen"]{--pad:16px;--chart-h:260px}}
body{font-variant-numeric:tabular-nums}
.mono,.dt{font-variant-numeric:tabular-nums}
.lbl{font:var(--w-medium) var(--t-xs)/1.4 var(--sans);letter-spacing:0;color:var(--muted)}

.app{position:relative;min-height:100%;scrollbar-width:thin;scrollbar-color:var(--soft-2) transparent}
:root[data-display="inline"] .app{max-height:var(--host-max);overflow-y:auto;overscroll-behavior:contain}
:root[data-display="fullscreen"],:root[data-display="fullscreen"] body{height:100%;overflow:hidden}
:root[data-display="fullscreen"] .app{height:100dvh;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
.wrap{max-width:1120px;margin:0 auto;padding:calc(var(--pad) - 4px + var(--safe-top)) calc(var(--pad) + var(--safe-right)) calc(var(--pad) + var(--safe-bottom)) calc(var(--pad) + var(--safe-left))}
.busy{position:sticky;top:0;z-index:5;height:2px;margin-bottom:-2px;overflow:hidden;opacity:0;transition:opacity var(--d-2) var(--e-std)}
.busy::after{content:"";position:absolute;inset:0 auto 0 0;width:34%;border-radius:2px;background:var(--accent);animation:thread 1.1s var(--e-std) infinite}
.app[data-busy="true"] .busy{opacity:1}
@keyframes thread{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}
.app[data-busy="true"] :is(.kpis,.panel){opacity:.55;transition:opacity var(--d-2) var(--e-std)}

.btn.bare{background:transparent;box-shadow:none;color:var(--fg-2)}
.btn.bare:hover:not(:disabled){background:var(--soft);color:var(--fg)}
.btn.icon{background:transparent;box-shadow:none;color:var(--muted)}
.btn.icon:hover:not(:disabled){background:var(--soft);color:var(--fg)}
.num{font-variant-numeric:tabular-nums}
.seg button:hover:not(:disabled){color:var(--fg)}
.mbtn .lbl{font:inherit;letter-spacing:0;text-transform:none;color:inherit}
.seg .ico{width:13px;height:13px}

#head>.k-eyebrow{margin-bottom:12px}
.page-head{display:flex;align-items:center;gap:12px 14px;flex-wrap:wrap}
.page-head .acts{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}
.ident{display:flex;align-items:center;gap:14px;flex:1 1 320px;min-width:0}
.thumb{position:relative;flex:none;width:44px;height:55px;border-radius:var(--r-row);overflow:hidden;background:var(--thumb);box-shadow:var(--edge),var(--lift)}
.thumb img{display:block;width:100%;height:100%;object-fit:cover}
.thumb .ph{display:grid;place-items:center;width:100%;height:100%;color:var(--muted)}
.thumb .ph .ico{width:20px;height:20px;opacity:.7}
.thumb .play{position:absolute;right:5px;bottom:5px;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:rgb(0 0 0 / .55);color:#fff;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.thumb .play .ico{width:9px;height:9px;margin-left:1px}
.id-text{flex:1;min-width:0;padding-top:1px}
h1{font-size:var(--t-title);line-height:1.2;font-weight:var(--w-semibold);letter-spacing:-.018em;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.crumb{display:flex;flex-wrap:wrap;align-items:center;gap:0;margin-top:4px;color:var(--muted);font:var(--t-sm)/1.5 var(--sans)}
.crumb>span{overflow-wrap:anywhere}
.crumb>span:not(:last-child)::after{content:"\00b7";margin:0 .45em}
.crumb .link{padding:0 6px;margin:-2px -6px;border:0;border-radius:6px;background:transparent;color:var(--fg);font:inherit;text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--fg) 30%,transparent);text-underline-offset:3px}
.crumb .link:hover{background:var(--soft)}
.ads{margin:12px 0 0 58px;padding:4px 14px;border-radius:var(--r-ctl);background:var(--soft);animation:settle var(--d-2) var(--e-out)}
.ads li{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:7px 0;font-size:var(--t-sm);box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--div)}
.ads li:last-child{box-shadow:none}
.ads .nm{min-width:0;overflow-wrap:anywhere}
.ads .nm.none{color:var(--muted)}
.ads .id{flex:none;color:var(--muted);font:var(--t-xs)/1.4 var(--sans);user-select:all}

.tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin:22px 0 0}
.range{color:var(--muted);font:var(--t-xs)/1.4 var(--sans);white-space:nowrap}
.cal-sum.over,.cal-sum.over strong{color:var(--danger)}
.tools-end{display:flex;align-items:center;gap:8px;margin-left:auto}
.switch{display:inline-flex;align-items:center;gap:8px;min-height:var(--ctl);padding:0 4px;font-size:var(--t-sm);color:var(--fg);cursor:var(--cursor-interaction,pointer);user-select:none;white-space:nowrap}
.switch input{position:absolute;opacity:0;width:1px;height:1px;margin:0}
.switch .track{position:relative;flex:none;width:28px;height:16px;border-radius:999px;background:var(--soft-2);box-shadow:inset 0 0 0 var(--hw) var(--hc);transition:background-color var(--d-2) var(--e-out)}
.switch .track::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--bg);box-shadow:0 1px 2px rgb(0 0 0 / .25);transition:transform var(--d-2) var(--e-out)}
.switch input:checked+.track{background:var(--accent);box-shadow:none}
.switch input:checked+.track::after{transform:translateX(12px)}
.switch input:focus-visible+.track{outline:2px solid var(--focus);outline-offset:2px}
.switch .dash{flex:none;width:16px;height:0;border-top:1.5px dashed var(--prev)}
.btn .count{min-width:18px;height:18px;padding:0 5px;border-radius:5px;background:var(--soft-2);font:var(--w-semibold) var(--t-label)/18px var(--sans);text-align:center}
.btn[aria-expanded="true"]{box-shadow:0 0 0 1px var(--accent),0 0 0 4px var(--accent-ring)}

.tray{margin:14px 0 0;padding:16px;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift);animation:settle var(--d-2) var(--e-out)}
.tray-head{display:flex;align-items:center;gap:10px;margin-bottom:12px}
.tray-head h2{flex:1;font-size:var(--t-md);font-weight:var(--w-semibold)}
.tray-head .mono{color:var(--muted);font-size:var(--t-xs)}
.fields{display:flex;flex-wrap:wrap;gap:12px}
.field{display:flex;flex-direction:column;gap:6px;min-width:150px;flex:1 1 150px;color:var(--muted);font-size:var(--t-xs);font-weight:var(--w-medium)}
.field input,.search{min-height:var(--ctl);padding:0 12px;border:0;border-radius:var(--r-ctl);background:var(--raised);color:var(--fg);font:var(--t-sm)/1.2 var(--sans);box-shadow:var(--edge),var(--lift)}
.field input:focus-visible,.search:focus-visible{outline:none;box-shadow:0 0 0 1px var(--accent),0 0 0 4px var(--accent-ring)}
.search{width:100%;margin-bottom:8px;font-family:var(--sans)}
.tray-note{margin-top:10px;color:var(--muted);font-size:var(--t-xs)}
.tray-note.err{color:var(--danger)}
.tray-foot{display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-top:14px}
.kpi-list{max-height:264px;margin:0 -6px;padding:0 6px 4px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
.kpi-list .grp{padding:10px 8px 4px;color:var(--muted);font:var(--w-medium) var(--t-xs)/1.4 var(--sans)}
.opt{display:flex;align-items:center;gap:10px;min-height:var(--ctl);padding:4px 8px;border-radius:var(--r-sm);font-size:var(--t-sm);cursor:var(--cursor-interaction,pointer)}
.opt:hover{background:var(--soft)}
.opt input{flex:none;width:16px;height:16px;margin:0;accent-color:var(--accent)}
.opt .nm{flex:1;min-width:0;overflow-wrap:anywhere}
.opt .tag{flex:none;color:var(--muted);font:var(--t-xs)/1 var(--sans)}
.opt.off{opacity:.5;cursor:default}

.status{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:12px 0 0;color:var(--muted);font-size:var(--t-sm)}
.status:empty{display:none}
.status .err{color:var(--danger)}
.status .wait{font-variant-numeric:tabular-nums}

.kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin-top:16px;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift);overflow:hidden}
.kpis.n1{grid-template-columns:minmax(0,1fr)}
.kpis.n2{grid-template-columns:repeat(2,minmax(0,1fr))}
.kpi{min-width:0;padding:16px 18px 14px;box-shadow:var(--hw) 0 0 var(--div),0 var(--hw) 0 var(--div)}
.kpi .lbl{display:block;color:var(--fg-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kpi .fig{display:block;margin-top:8px;font:var(--w-semibold) var(--t-fig)/1.1 var(--sans);font-variant-numeric:tabular-nums;letter-spacing:-.028em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi .chg{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-top:8px;min-height:18px}
.kpi .d,.ro .d,thead tr.tot .d{height:18px;padding:0 6px 0 5px;border-radius:5px;background:var(--soft);font-size:var(--t-label)}
.kpi .d[data-tone="good"],.ro .d[data-tone="good"],thead tr.tot .d[data-tone="good"]{background:var(--ok-wash)}
.kpi .d[data-tone="bad"],.ro .d[data-tone="bad"],thead tr.tot .d[data-tone="bad"]{background:var(--bad-wash)}
.kpi .vs{color:var(--muted);font:var(--t-xs)/1.3 var(--sans);white-space:nowrap}
.fresh{animation:rise 260ms var(--e-out)}
@keyframes rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes settle{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.partial{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-top:10px;color:var(--muted);font-size:var(--t-xs)}
.partial::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--warning)}
.partial button{padding:0;border:0;background:none;color:var(--fg);font:inherit;text-decoration:underline;text-underline-offset:3px;text-decoration-color:color-mix(in srgb,var(--fg) 30%,transparent)}

.trend{margin-top:26px}
.trend-head{display:flex;align-items:center;gap:12px;margin-bottom:12px}
.trend-head h2{flex:1;font-size:var(--t-md);font-weight:var(--w-semibold);letter-spacing:-.006em}
.tabs{display:inline-flex;flex-wrap:wrap;gap:2px;max-width:100%;margin:0 0 16px;padding:2px;border-radius:var(--r-ctl);background:var(--soft);box-shadow:inset 0 0 0 var(--hw) var(--div)}
.tabs.fits{-webkit-mask-image:none;mask-image:none}
.tab{flex:none;display:inline-flex;align-items:center;height:26px;padding:0 10px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--fg-2);font:var(--w-medium) var(--t-xs)/1 var(--sans);white-space:nowrap;transition:color var(--d-1) var(--e-out),background-color var(--d-2) var(--e-out),box-shadow var(--d-2) var(--e-out)}
.tab:hover{color:var(--fg)}
.tab[aria-selected="true"]{color:var(--fg);background:var(--thumb);box-shadow:var(--edge),0 1px 2px rgb(20 20 19 / .08)}
.tab:focus-visible{outline-offset:-1px}
:root[data-touch="true"] .tab{height:34px}
.readout{display:flex;align-items:flex-end;gap:10px 28px;flex-wrap:wrap;min-height:54px;margin-bottom:12px}
.ro{display:flex;flex-direction:column;gap:4px;min-width:0}
.ro-v{font:var(--w-semibold) var(--t-read)/1.15 var(--sans);font-variant-numeric:tabular-nums;letter-spacing:-.022em;white-space:nowrap}
.ro-v.none{color:var(--muted);font-size:var(--t-sm);font-family:var(--sans);font-weight:var(--w-regular);letter-spacing:0;line-height:var(--t-read)}
.ro.prev .ro-v{font-size:var(--t-sm);font-weight:var(--w-regular);letter-spacing:0;color:var(--muted);line-height:20px}
.ro.prev .line{display:flex;align-items:center;gap:8px;min-height:calc(var(--t-read) * 1.15)}
.legend{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin-left:auto;color:var(--muted);font:var(--t-xs)/1.4 var(--sans)}
.legend span{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.legend .sw{width:14px;height:0;border-top:2px solid var(--accent);border-radius:2px}
.legend .sw.prev{border-top:1.5px dashed var(--prev)}
.legend .sw.gap{width:10px;height:10px;border:0;border-radius:2px;background:repeating-linear-gradient(135deg,var(--hatch) 0 2px,transparent 2px 4px);box-shadow:inset 0 0 0 var(--hw) var(--hc)}
.plot{position:relative;height:var(--chart-h);margin:0 -4px;border-radius:var(--r-row);touch-action:pan-y;cursor:crosshair;outline-offset:4px}
.plot svg{display:block;width:100%;height:100%;overflow:visible}
.plot .empty{display:grid;place-items:center;height:100%;padding:0 24px;border-radius:var(--r-row);background:var(--soft);color:var(--muted);font-size:var(--t-sm);text-align:center}
.axis{fill:var(--muted);font:var(--t-label) var(--sans);font-variant-numeric:tabular-nums}
.grid{stroke:var(--div);stroke-width:var(--hw);shape-rendering:crispEdges}
.base{stroke:var(--hc);stroke-width:1;shape-rendering:crispEdges}
.line{fill:none;stroke:var(--accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.line.prev{stroke:var(--prev);stroke-width:1.5;stroke-dasharray:4 4}
.area{fill:url(#fill)}
.stop-a{stop-color:var(--accent);stop-opacity:.07}
.stop-b{stop-color:var(--accent);stop-opacity:0}
.hatch-bar{fill:var(--hatch)}
.plot .dot{display:inline;width:auto;height:auto;border-radius:0;box-shadow:none;fill:var(--bg);stroke:var(--accent);stroke-width:1.5}
.plot .dot.prev{stroke:var(--prev);stroke-width:1.5}
.cursor{stroke:color-mix(in srgb,var(--fg) 22%,transparent);stroke-width:1;stroke-dasharray:2 3;shape-rendering:crispEdges}
.focus-dot{fill:var(--accent);stroke:var(--bg);stroke-width:2.5}
.focus-prev{fill:var(--bg);stroke:var(--prev);stroke-width:1.5}
.pill-bg{fill:var(--pop);stroke:var(--hc);stroke-width:1}
.pill-tx{fill:var(--fg);font:var(--w-medium) var(--t-label) var(--sans);font-variant-numeric:tabular-nums}
.gapband{fill:url(#hatch)}
.draw .line:not(.prev){stroke-dasharray:1;stroke-dashoffset:1;animation:draw var(--dur,600ms) linear var(--delay,0ms) forwards}
.draw :is(.area,.line.prev,.dot){opacity:0;animation:fade 420ms var(--e-std) var(--delay,180ms) forwards}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes fade{to{opacity:1}}

.table-wrap{max-height:420px;overflow:auto;overscroll-behavior:contain;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift);scrollbar-width:thin}
:root[data-display="fullscreen"] .table-wrap{max-height:none}
table{width:100%;border-collapse:separate;border-spacing:0;font:var(--t-sm)/1.35 var(--sans);font-variant-numeric:tabular-nums}
th,td{padding:8px 12px;text-align:right;white-space:nowrap;box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--div)}
thead :is(th,td){position:sticky;top:0;z-index:2;background:var(--bg);font-weight:var(--w-regular);vertical-align:bottom}
thead tr.tot>*{top:var(--head-h,36px);vertical-align:top;background:color-mix(in srgb,var(--fg) 2.5%,var(--bg));box-shadow:inset 0 calc(var(--hw) * -1) 0 var(--hc)}
thead tr.tot .tv{font-weight:var(--w-medium);color:var(--fg)}
thead tr.tot .pv{display:flex;justify-content:flex-end;align-items:center;gap:6px;margin-top:4px}
thead tr.tot .d{height:18px;padding:0 6px}
thead th:first-child,tbody th,thead tr.tot th{text-align:left}
tbody th,thead tr.tot th{position:sticky;left:0;z-index:1;background:var(--bg);font-weight:var(--w-regular);color:var(--muted)}
thead tr:first-child th:first-child,thead tr.tot th{left:0;z-index:3}
thead tr.tot th{background:color-mix(in srgb,var(--fg) 2.5%,var(--bg))}
.th-btn{padding:4px 8px;margin:-4px -8px;border:0;border-radius:6px;background:transparent;color:var(--muted);font:var(--w-medium) var(--t-xs)/1.3 var(--sans);white-space:nowrap}
.th-btn:hover{background:var(--soft);color:var(--fg)}
.th-btn[aria-pressed="true"]{color:var(--fg);background:var(--soft-2);font-weight:var(--w-semibold)}
td.on,thead tr.tot td.on{background:color-mix(in srgb,var(--fg) 3%,var(--bg))}
td .pv{display:block;margin-top:2px;color:var(--muted);font-size:11px}
td.na,td .pv.na{color:var(--muted)}
tr.here>*{background:color-mix(in srgb,var(--fg) 3%,var(--bg))}

.foot{margin-top:20px;color:var(--muted);font-size:var(--t-xs)}
.facts{display:flex;flex-wrap:wrap;gap:2px 0}
.facts>span:not(:last-child)::after{content:"\00b7";margin:0 .6em}
details.notes{margin-top:14px;font-size:var(--t-sm)}
details.notes>summary{display:inline-flex;align-items:center;gap:8px;min-height:28px;margin-left:-4px;padding:0 10px 0 6px;border-radius:var(--r-sm);color:var(--muted);font-weight:var(--w-medium);list-style:none;cursor:var(--cursor-interaction,pointer);transition:background-color var(--d-1),color var(--d-1)}
details.notes>summary::-webkit-details-marker{display:none}
details.notes>summary::before{content:"";flex:none;width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);transition:transform var(--d-2) var(--e-out)}
details.notes[open]>summary::before{transform:rotate(45deg)}
details.notes>summary:hover{background:var(--soft);color:var(--fg)}
details.notes ul{margin:6px 0 0;padding-left:16px;list-style:disc}
details.notes li{margin:4px 0;max-width:86ch}

.state:empty{display:none}
.state{margin-top:18px}
.calm{display:flex;gap:16px;align-items:flex-start;padding:22px;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift)}
.calm h2{font-size:var(--t-md);font-weight:var(--w-semibold)}
.calm p{margin-top:4px;color:var(--muted);font-size:var(--t-sm);max-width:62ch}
.calm .acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:14px}
.calm .acts:empty{display:none}
.calm .wait{color:var(--muted);font:var(--t-xs)/1.4 var(--sans)}
.ring{flex:none;width:28px;height:28px;margin-top:2px;border-radius:50%;border:2px solid var(--soft-2);border-top-color:var(--accent);animation:spin 1.2s linear infinite}
.ring.done{animation:none;border-color:var(--soft-2)}
.fallback{margin-top:16px;padding:14px;border-radius:var(--r-card);background:var(--raised);box-shadow:var(--edge),var(--lift)}
.fallback label{display:block;margin-bottom:8px;font-size:var(--t-sm);font-weight:var(--w-semibold)}
.fallback textarea{display:block;width:100%;min-height:96px;padding:10px 12px;border:0;border-radius:var(--r-ctl);background:var(--soft);color:var(--fg);font:var(--t-xs)/1.5 var(--sans);resize:vertical}
.fallback .acts{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}

@media (max-width:560px){
  .ident{gap:12px}
  .thumb{width:40px;height:50px}
  .page-head .acts{margin-left:54px}
  .ads{margin-left:0}
  .tools{gap:10px}
  .switch .dash{display:none}
  .kpi{padding:12px 12px 13px}
  .kpi .chg{flex-direction:column;align-items:flex-start;gap:4px}
  .long{display:none}
  .readout{min-height:52px}
  .legend{margin-left:0;width:100%}
}
@media (min-width:561px){.short{display:none}}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:1ms!important;animation-delay:0ms!important;animation-iteration-count:1!important;transition-duration:1ms!important}
  .draw .line:not(.prev){stroke-dasharray:none;stroke-dashoffset:0}
  .draw :is(.area,.line.prev,.dot){opacity:1}
  .busy::after{width:100%;transform:none;opacity:.6}
  .ring{border-top-color:var(--soft-2)}
}
</style>
</head>
<body>
<svg class="sprite" aria-hidden="true" focusable="false">
<symbol id="i-expand" viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"/></symbol>
<symbol id="i-collapse" viewBox="0 0 16 16"><path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5L14 2M6.5 9.5L2 14"/></symbol>
<symbol id="i-chat" viewBox="0 0 16 16"><path d="M3 3h10a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H7.5L4.5 14v-2.5H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/></symbol>
<symbol id="i-sliders" viewBox="0 0 16 16"><path d="M2.5 5h6M12.5 5h1M2.5 11h1M7.5 11h6"/><circle cx="10.5" cy="5" r="1.75"/><circle cx="5.5" cy="11" r="1.75"/></symbol>
<symbol id="i-calendar" viewBox="0 0 16 16"><rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.75h11M5.5 2v2.75M10.5 2v2.75"/></symbol>
<symbol id="i-chevron" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5L6 12.5"/></symbol>
<symbol id="i-down" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></symbol>
<symbol id="i-back" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></symbol>
<symbol id="i-check" viewBox="0 0 16 16"><path d="m3.5 8.25 3 3 6-6.5"/></symbol>
<symbol id="i-arrow" viewBox="0 0 16 16"><path d="M3 8h9.5M9 4.5 12.5 8 9 11.5"/></symbol>
<symbol id="i-chart" viewBox="0 0 16 16"><path d="M2.5 11.5l3.5-4 3 2.5 4.5-5.5"/><path d="M2.5 13.5h11"/></symbol>
<symbol id="i-table" viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M2.5 9.75h11M6.5 6.5V13"/></symbol>
<symbol id="i-image" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><circle cx="6" cy="6" r="1.25"/><path d="M2.5 11l3-3 3 3 2-2 3 3"/></symbol>
<symbol id="i-play" viewBox="0 0 16 16"><path d="M4.5 2.5v11l9-5.5z"/></symbol>
<symbol id="i-close" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></symbol>
</svg>
<div class="app" id="app" data-busy="false" data-phase="waiting" data-context-sync="idle">
<div class="busy" aria-hidden="true"></div>
<div class="wrap">
<header id="head"></header>
<div class="ads" id="ads" hidden></div>
<div class="tools" id="tools" hidden></div>
<div class="tray" id="tray" hidden></div>
<div class="status" id="status" role="status" aria-live="polite"></div>
<section class="kpis" id="kpis" aria-label="Period totals" hidden></section>
<p class="partial" id="partial" hidden></p>
<section class="trend" id="trend" aria-labelledby="trend-title" hidden></section>
<div class="state" id="state"></div>
<footer class="foot" id="foot" hidden></footer>
<section class="fallback" id="fallback" hidden><label id="fallback-label" for="fallback-text">Continue in the conversation</label><textarea id="fallback-text" readonly rows="5"></textarea><div class="acts"><button class="btn bare" id="fallback-close" type="button">Close</button><button class="btn" id="fallback-copy" type="button">Copy</button></div></section>
</div>
</div>
<div class="pop-layer" id="pop"></div>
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


var SVG_NS = KIT.SVG_NS;
var CONTEXT_KIND = "getmcpads_daily_trends_context";
var TRENDS_TOOL = "get_creative_trends", OPEN_TOOL = "open_daily_trends";
var MAX_KPIS = 8, HEADLINE = 3, PENDING_TRIES = 12;
var FORMATS = /^(number|currency|percent|ratio|duration)$/;
var DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
var DASHES = new RegExp("\\s*[" + String.fromCharCode(8211, 8212) + "]\\s*", "g");
var PLATFORMS = { meta_ads: "Meta", google_ads: "Google Ads", tiktok_ads: "TikTok", pinterest_ads: "Pinterest", snapchat_ads: "Snapchat", reddit_ads: "Reddit", amazon_ads: "Amazon Ads" };
var PRESETS = ["yesterday", "last_7_days", "last_14_days", "last_30_days", "last_90_days", "this_month", "last_month"];
var PRESET_LABEL = { yesterday: "Yesterday", last_7_days: "Last 7 days", last_14_days: "Last 14 days", last_30_days: "Last 30 days", last_90_days: "Last 90 days", this_month: "This month", last_month: "Last month" };
var POP_GAP = 6, POP_EDGE = 8;

var S = {
  host: { ready: false, failed: false, name: "", tools: false, messages: false, openaiMessage: false, context: null, openaiContext: false, modes: null, refused: {}, display: "inline", maxHeight: 0, platform: "" },
  locale: "en-US", tz: "",
  args: null,
  data: null,
  points: [],
  metrics: [],
  workspace: null,
  defs: {}, order: [],
  hasCatalog: false,
  metric: "", compare: true, view: "chart", day: -1, animate: false, fresh: false,
  tray: "", draft: null, search: "", adsOpen: false, pop: null, popNeed: 0,
  req: { epoch: 0, busy: false, target: null, timer: 0, tick: 0, until: 0, error: "", pending: "", stalled: null, retry: null, note: "", noteTimer: 0 },
  phase: "waiting", phaseText: "", phasePending: null,
  closed: false, reduced: false,
  ctx: { timer: 0, inflight: null, lastSent: "", blocked: false, dirty: false, state: "idle" }
};
var pending = new Map(), nextId = 1, chart = null;


function $(id) { return document.getElementById(id); }
function str(v, max) { var s = typeof v === "string" ? v : typeof v === "number" && isFinite(v) ? String(v) : ""; return max && s.length > max ? s.slice(0, max) : s; }
function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
function obj(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : null; }
function arr(v) { return Array.isArray(v) ? v : []; }
function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function parseJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function append(el, kids) {
  if (kids === null || kids === undefined || kids === false) return;
  if (Array.isArray(kids)) { kids.forEach(function (k) { append(el, k); }); return; }
  el.appendChild(typeof kids === "object" ? kids : document.createTextNode(String(kids)));
}
function h(tag, attrs, kids) {
  var el = document.createElement(tag);
  if (attrs) Object.keys(attrs).forEach(function (k) {
    var v = attrs[k];
    if (v === null || v === undefined || v === false) return;
    if (k === "class") el.className = v;
    else if (k.indexOf("on") === 0 && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  });
  append(el, kids);
  return el;
}
function sv(tag, attrs, kids) {
  var el = document.createElementNS(SVG_NS, tag);
  if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, String(attrs[k])); });
  if (typeof kids === "string") el.textContent = kids; else arr(kids).forEach(function (k) { if (k) el.appendChild(k); });
  return el;
}
function icon(name, cls) { var s = sv("svg", { class: "ico" + (cls ? " " + cls : ""), "aria-hidden": "true", focusable: "false" }); s.appendChild(sv("use", { href: "#i-" + name })); return s; }
function btn(label, cls, onclick, attrs) { var b = h("button", Object.assign({ type: "button", class: "btn" + (cls ? " " + cls : "") }, attrs || {}), label); if (onclick) b.addEventListener("click", onclick); return b; }
function httpsUrl(u) { var s = str(u); if (!s) return null; try { var p = new URL(s); return p.protocol === "https:" && !p.username && !p.password ? p.href : null; } catch (e) { return null; } }
function assistant() { var n = S.host.name; return /chatgpt|openai/i.test(n) ? "ChatGPT" : /claude/i.test(n) ? "Claude" : "the assistant"; }

function parseDay(s) { var m = str(s).match(DAY_RE); if (!m) return null; var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCMonth() === +m[2] - 1 ? d : null; }
function isoDay(d) { return d.toISOString().slice(0, 10); }
function addDays(s, n) { var d = parseDay(s); return d ? isoDay(new Date(d.getTime() + n * 86400000)) : ""; }
function spanDays(p) { var a = parseDay(p && p.since), b = parseDay(p && p.until); return a && b ? Math.round((b - a) / 86400000) + 1 : 0; }
function utcToday() { var n = new Date(); return isoDay(new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()))); }
var tzCache = {};
function accountToday() {
  var tz = str(S.data && S.data.timezone, 60); if (!tz) return utcToday();
  if (!(tz in tzCache)) { try { tzCache[tz] = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }); } catch (e) { tzCache[tz] = null; } }
  var f = tzCache[tz]; if (!f) return utcToday();
  var parts = {}; f.formatToParts(new Date()).forEach(function (x) { parts[x.type] = x.value; });
  var iso = parts.year + "-" + parts.month + "-" + parts.day;
  return parseDay(iso) ? iso : utcToday();
}
function listDays(p) { var n = spanDays(p), out = []; if (n < 1 || n > 400) return out; for (var i = 0; i < n; i++) out.push(addDays(p.since, i)); return out; }
function dateLocale() { return /^en\b/i.test(S.locale || "") ? S.locale : "en-GB"; }
var dfCache = {};
function dfmt(opts, local) {
  var k = dateLocale() + "|" + (local ? S.tz || "" : "UTC") + "|" + JSON.stringify(opts);
  if (!has(dfCache, k)) { try { dfCache[k] = new Intl.DateTimeFormat(dateLocale(), Object.assign(local ? (S.tz ? { timeZone: S.tz } : {}) : { timeZone: "UTC" }, opts)); } catch (e) { dfCache[k] = null; } }
  return dfCache[k];
}
function dayLabel(s, o) {
  var d = parseDay(s); if (!d) return str(s);
  var y = o && o.year === true ? true : o && o.year === false ? false : d.getUTCFullYear() !== new Date().getUTCFullYear();
  var f = dfmt({ weekday: o && o.weekday ? "short" : undefined, day: "numeric", month: "short", year: y ? "numeric" : undefined });
  return f ? f.format(d) : str(s);
}
function rangeLabel(p) {
  var a = parseDay(p && p.since), b = parseDay(p && p.until); if (!a || !b) return "";
  var cross = a.getUTCFullYear() !== b.getUTCFullYear(), old = b.getUTCFullYear() !== new Date().getUTCFullYear();
  if (p.since === p.until) return dayLabel(p.since, { year: old });
  return dayLabel(p.since, { year: cross }) + " to " + dayLabel(p.until, { year: cross || old });
}
function clockTime(iso) { var f = dfmt({ hour: "2-digit", minute: "2-digit" }, true), t = Date.parse(str(iso)); return f && isFinite(t) ? f.format(new Date(t)) : str(iso).slice(11, 16); }
function presetRange(key) {
  var today = accountToday(), n = parseDay(today), y = n.getUTCFullYear(), m = n.getUTCMonth(), d = n.getUTCDate(), iso = function (x) { return isoDay(x); };
  if (key === "yesterday") return { since: addDays(today, -1), until: addDays(today, -1) };
  if (key === "this_month") return d > 1 ? { since: iso(new Date(Date.UTC(y, m, 1))), until: addDays(today, -1) } : null;
  if (key === "last_month") return { since: iso(new Date(Date.UTC(y, m - 1, 1))), until: iso(new Date(Date.UTC(y, m, 0))) };
  var days = { last_7_days: 7, last_14_days: 14, last_30_days: 30, last_90_days: 90 }[key];
  return days ? { since: addDays(today, -days), until: addDays(today, -1) } : null;
}
function maxDays() { return platform() === "amazon_ads" ? 31 : 90; }
function presetsHere() { return PRESETS.filter(function (k) { return k !== "last_90_days" || maxDays() >= 90; }); }
function matchPreset(since, until) { return presetsHere().find(function (k) { var r = presetRange(k); return !!r && r.since === since && r.until === until; }) || ""; }
function periodLabel(p) { var k = matchPreset(p.since, p.until); return k ? PRESET_LABEL[k] : rangeLabel(p); }

var fmtCache = {};
function formatter(opts) {
  var key = S.locale + "|" + JSON.stringify(opts);
  if (!has(fmtCache, key)) { try { fmtCache[key] = new Intl.NumberFormat(S.locale, opts); } catch (e) { try { fmtCache[key] = new Intl.NumberFormat("en-US", opts); } catch (e2) { fmtCache[key] = null; } } }
  return fmtCache[key];
}
function nfmt(n, opts) { var f = formatter(opts); return f ? f.format(n) : String(Math.round(n * 100) / 100); }
function currency() { var c = str(S.data && S.data.currency); return /^[A-Z]{3}$/.test(c) ? c : ""; }
function stepDigits(step) { return step > 0 ? clamp(Math.ceil(-Math.log(step) / Math.LN10 - 1e-9), 0, 3) : 0; }
function fmtValue(v, key, mode, step) {
  var n = num(v); if (n === null) return "n/a";
  var f = defOf(key).format, a = Math.abs(n), axis = mode === "axis", sd = stepDigits(step);
  if (f === "percent") return nfmt(n / 100, { style: "percent", minimumFractionDigits: axis ? sd : 2, maximumFractionDigits: axis ? sd : 2 });
  if (f === "ratio") return nfmt(n, { minimumFractionDigits: axis ? sd : 2, maximumFractionDigits: axis ? sd : 2 }) + "×";
  if (f === "duration") return nfmt(n, { maximumFractionDigits: axis ? sd : 1 }) + " s";
  var compact = axis ? a >= 1000 : mode === "tile" ? a >= 100000 : false, o;
  if (f === "currency") {
    var digits = axis ? sd : mode === "full" || a < 1000 ? 2 : 0;
    o = { notation: compact ? "compact" : "standard", minimumFractionDigits: compact ? 0 : digits, maximumFractionDigits: compact ? 1 : digits };
    if (currency()) { o.style = "currency"; o.currency = currency(); o.currencyDisplay = "narrowSymbol"; }
    return nfmt(n, o);
  }
  if (axis && !compact) return nfmt(n, { minimumFractionDigits: sd, maximumFractionDigits: sd });
  return nfmt(n, { notation: compact ? "compact" : "standard", minimumFractionDigits: 0, maximumFractionDigits: compact ? 1 : n % 1 === 0 ? 0 : a >= 100 ? 1 : 2 });
}
function plain(v, key) {
  var n = num(v); if (n === null) return "n/a";
  var r = Math.round(n * 10000) / 10000, f = defOf(key).format;
  return f === "percent" ? r + "%" : f === "currency" ? (Math.round(n * 100) / 100).toFixed(2) + (currency() ? " " + currency() : "") : f === "ratio" ? r + "x" : String(r);
}


function defOf(key) { return S.defs[key] || { key: key, label: key, format: "number", description: "", category: "" }; }
function learn(list) {
  arr(list).forEach(function (d) {
    d = obj(d); var k = d && str(d.key, 120); if (!k) return;
    if (!has(S.defs, k)) S.order.push(k);
    S.defs[k] = { key: k, label: str(d.label, 120) || k, format: FORMATS.test(str(d.format)) ? d.format : "number", aggregation: str(d.aggregation, 20), description: str(d.description, 400), category: str(d.category, 80) };
  });
}
function better(key, label, format) {
  var n = (str(key) + " " + str(label)).toLowerCase();
  if (/bounce|position|drop/.test(n)) return -1;
  if (/cost per|cost_per|costper|(^|[ _])cp[a-z]{1,2}([ _]|$)/.test(n)) return -1;
  if (/spend|impression|reach|frequency|budget|(^|[ _])cost([ _]|$)/.test(n)) return 0;
  if (/roas|revenue|value|ctr|cvr|rate|conversion|purchase|checkout|result|click|session|event|lead|install|view|engag/.test(n)) return 1;
  return format === "percent" || format === "ratio" ? 1 : 0;
}
function toneOf(d, up) { var side = better(d.key, d.label, d.format); return side === 0 ? "" : up === side > 0 ? "good" : "bad"; }
function change(cur, prev, key, serverDelta) {
  var c = num(cur), p = num(prev), d = defOf(key), points = d.format === "percent", sd = obj(serverDelta), diff;
  if (c === null || p === null) return { na: true };
  if (points) diff = sd && num(sd.percentagePoints) !== null ? sd.percentagePoints : c - p;
  else if (p === 0) return c === 0 ? { flat: true } : { fromZero: true, up: c > 0, tone: toneOf(d, c > 0) };
  else diff = sd && num(sd.relativePercent) !== null ? sd.relativePercent : (c - p) / Math.abs(p) * 100;
  var size = Math.abs(diff);
  if (size < (points ? 0.005 : 0.05)) return { flat: true };
  var up = diff > 0;
  return { up: up, tone: toneOf(d, up), text: points ? nfmt(size, { minimumFractionDigits: size < 10 ? 2 : 1, maximumFractionDigits: size < 10 ? 2 : 1 }) + " pp" : nfmt(size / 100, { style: "percent", minimumFractionDigits: size >= 100 ? 0 : 1, maximumFractionDigits: size >= 100 ? 0 : 1 }) };
}
function changeWords(c) {
  if (c.na) return "no comparable previous value";
  if (c.flat) return "no change";
  if (c.fromZero) return "from zero" + (c.tone ? ", " + (c.tone === "good" ? "better" : "worse") : "");
  return (c.up ? "up " : "down ") + c.text + (c.tone ? ", " + (c.tone === "good" ? "better" : "worse") : "");
}
function deltaEl(c) {
  if (!c || c.na) return null;
  if (c.flat) return h("span", { class: "d" }, "No change");
  if (c.fromZero) return h("span", { class: "d", "data-tone": c.tone || null }, ["From zero", c.tone ? h("span", { class: "sr" }, ", " + (c.tone === "good" ? "better" : "worse")) : null]);
  return h("span", { class: "d", "data-tone": c.tone || null }, [h("span", { class: c.up ? "arrow" : "arrow down", "aria-hidden": "true" }), c.text, h("span", { class: "sr" }, " " + (c.up ? "up" : "down") + (c.tone ? ", " + (c.tone === "good" ? "better" : "worse") : ""))]);
}


function display() { return S.data && obj(S.data.display); }
function platform() { return str(S.data && S.data.platform) || str(S.args && S.args.platform); }
function platformLabel() { var d = display(); return str(d && d.platformLabel) || PLATFORMS[platform()] || platform(); }
function comparison() { return S.data && obj(S.data.comparison); }
function overlayOn() { return S.compare && !!comparison(); }
function valid(sc) { return !!sc && Array.isArray(sc.daily) && arr(sc.metrics).length > 0 && !!obj(sc.totals) && !!obj(sc.period) && !!parseDay(sc.period.since) && !!parseDay(sc.period.until); }
function subject() { return obj(S.data && S.data.subject) || obj(S.args && S.args.subject) || {}; }
function subjectIds() { return arr(subject().ids).map(function (x) { return str(x, 60); }).filter(Boolean); }
function grouped() { return str(subject().type) === "asset_group_asset"; }
function adsList() {
  var d = display(), names = {};
  arr(d && d.ads).forEach(function (a) { a = obj(a); if (a && str(a.id)) names[str(a.id)] = str(a.name, 300) || null; });
  return subjectIds().map(function (id) { return { id: id, name: has(names, id) ? names[id] : null }; });
}
function countPhrase(n) { return n + (grouped() ? (n === 1 ? " asset group" : " asset groups") : (n === 1 ? " ad" : " ads")); }
function title() { var d = display(); if (d && str(d.title)) return str(d.title, 300); var ids = subjectIds(); return ids.length === 1 ? (grouped() ? "Asset group " : "Ad ") + ids[0] : ids.length ? countPhrase(ids.length) : "Daily trends"; }
function accountText() {
  var d = display(), a = obj(d && d.account), id = str(a && a.id) || str(S.data && S.data.account_id) || str(S.args && S.args.account_id), name = str(a && a.name, 120);
  return name && name !== id ? name + " (" + id + ")" : id;
}
function buildPoints() {
  var d = S.data, cur = {}, prev = {}, cmp = comparison();
  arr(d.daily).forEach(function (r) { r = obj(r); if (r && parseDay(r.date)) cur[r.date] = obj(r.metrics) || {}; });
  if (cmp) arr(cmp.daily).forEach(function (r) { r = obj(r); if (r && parseDay(r.date)) prev[r.date] = obj(r.metrics) || {}; });
  var pdays = cmp ? listDays(cmp.period) : [];
  return listDays(d.period).map(function (date, i) { var pd = pdays[i] || null; return { date: date, prevDate: pd, cur: has(cur, date) ? cur[date] : null, prev: pd && has(prev, pd) ? prev[pd] : null }; });
}
function val(p, which, key) { var m = p && p[which]; return m ? num(m[key]) : null; }
function lastDay(key) { for (var i = S.points.length - 1; i >= 0; i--) if (val(S.points[i], "cur", key) !== null) return i; return S.points.length - 1; }

function apply(sc, fresh) {
  var disp = obj(sc.display) || display();
  learn(sc.metricDefinitions);
  if (disp && arr(disp.metricCatalog).length) { learn(disp.metricCatalog); S.hasCatalog = true; }
  S.data = Object.assign({}, sc, { display: disp });
  if (obj(sc.workspace) && str(sc.workspace.id)) S.workspace = { id: str(sc.workspace.id, 120), name: str(sc.workspace.name, 120) };
  S.metrics = arr(sc.metrics).map(function (k) { return str(k, 120); }).filter(Boolean).slice(0, MAX_KPIS);
  S.metrics.forEach(function (k) { if (!has(S.defs, k)) learn([{ key: k, label: k, format: "number" }]); });
  S.points = buildPoints();
  if (fresh) S.compare = !!comparison();
  else if (comparison()) S.compare = true;
  if (S.metrics.indexOf(S.metric) < 0) S.metric = S.metrics[0];
  S.day = lastDay(S.metric);
  S.animate = true; S.fresh = true; S.phase = "ready"; S.phaseText = ""; S.phasePending = null;
  S.req.error = ""; S.req.stalled = null; S.req.pending = "";
}


function render() {
  var active = document.activeElement, fk = active && active.getAttribute && active.getAttribute("data-fk");
  var app = $("app"), ready = !!S.data;
  app.setAttribute("data-phase", ready ? "ready" : S.phase);
  app.setAttribute("data-busy", String(!!S.req.busy && ready));
  renderHead(); renderAds(); renderTools(); renderTray(); renderStatus();
  renderKpis(); renderPartial(); renderTrend(); renderFoot(); renderState();
  S.animate = false; S.fresh = false;
  syncPop();
  var now = document.activeElement;
  if (fk && (!now || now === document.body || now.getAttribute("data-fk") !== fk)) {
    var again = document.querySelector('[data-fk="' + fk + '"]');
    if (again && again.focus) again.focus({ preventScroll: true });
  }
  reportSize();
}

function renderHead() {
  var el = $("head"); el.textContent = "";
  el.appendChild(KIT.eyebrow("Daily trends"));
  var acts = h("span", { class: "acts" });
  if (S.data) acts.appendChild(btn([icon("chat"), h("span", { class: "long" }, "Discuss these trends"), h("span", { class: "short" }, "Discuss")], "primary", discuss, { id: "discuss", "data-fk": "discuss", "aria-label": "Discuss these trends in the conversation" }));
  if ((Array.isArray(S.host.modes) ? S.host.modes.indexOf("fullscreen") >= 0 : mayAsk(S.host.display === "fullscreen" ? "inline" : "fullscreen")) && (S.data || S.phase === "pending")) {
    var full = S.host.display === "fullscreen";
    acts.appendChild(btn(icon(full ? "collapse" : "expand"), "icon", function () { requestMode(full ? "inline" : "fullscreen"); }, { id: "fullscreen", "data-fk": "fullscreen", "aria-label": full ? "Exit full screen" : "Full screen", title: full ? "Exit full screen" : "Full screen" }));
  }
  if (!S.data && !S.args) {
    el.appendChild(h("div", { class: "page-head" }, [h("div", { class: "ident", "aria-hidden": "true" }, [h("span", { class: "thumb" }), h("div", { class: "id-text" }, [h("span", { class: "sk", style: "width:62%;height:22px" }), h("span", { class: "sk", style: "width:40%;height:13px;margin-top:8px" })])]), acts]));
    return;
  }
  var t = title(), line = h("p", { class: "crumb" });
  if (S.workspace && S.workspace.name) line.appendChild(h("span", null, S.workspace.name));
  line.appendChild(h("span", null, platformLabel()));
  var ad0 = display(), a0 = obj(ad0 && ad0.account), aid = str(a0 && a0.id) || str(S.data && S.data.account_id) || str(S.args && S.args.account_id), an = str(a0 && a0.name, 120);
  if (aid || an) line.appendChild(h("span", null, an && an !== aid ? (aid ? [an + " (", h("span", { class: "mono" }, aid), ")"] : an) : h("span", { class: "mono" }, aid)));
  var ids = subjectIds(), asset = str(subject().asset_id);
  if (grouped() && asset) line.appendChild(h("span", null, ["Asset ", h("span", { class: "mono" }, asset)]));
  if (ids.length > 1 || (grouped() && ids.length)) {
    var phrase = countPhrase(ids.length);
    line.appendChild(h("span", null, h("button", { type: "button", class: "link", id: "ads-toggle", "data-fk": "ads-toggle", "aria-expanded": String(S.adsOpen), "aria-controls": "ads", onclick: function () { S.adsOpen = !S.adsOpen; render(); } }, t === phrase ? "Names and IDs" : phrase)));
  } else if (ids.length === 1) line.appendChild(h("span", null, ["Ad ", h("span", { class: "mono" }, ids[0])]));
  el.appendChild(h("div", { class: "page-head" }, [h("div", { class: "ident" }, [thumbEl(display()), h("div", { class: "id-text" }, [h("h1", { id: "title", title: t }, t), line])]), acts]));
}
function thumbEl(d) {
  var src = httpsUrl(d && d.thumbnail), video = str(d && d.kind) === "video";
  var box = h("span", { class: "thumb", role: "img", "aria-label": src ? (video ? "Video thumbnail" : "Ad visual") : "No preview available" });
  var play = function () { if (video) box.appendChild(h("span", { class: "play", "aria-hidden": "true" }, icon("play", "solid"))); };
  var ph = function () { box.textContent = ""; box.appendChild(h("span", { class: "ph" }, icon("image"))); play(); };
  if (src) {
    var img = h("img", { src: src, alt: "", decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("error", ph);
    box.appendChild(img); play();
  } else ph();
  return box;
}
function renderAds() {
  var el = $("ads"), ids = subjectIds();
  el.hidden = !S.adsOpen || !(ids.length > 1 || grouped());
  el.textContent = "";
  if (el.hidden) return;
  var ul = h("ul", { "aria-label": grouped() ? "Asset groups" : "Ads in this report" });
  adsList().forEach(function (a) { ul.appendChild(h("li", null, [h("span", { class: a.name ? "nm" : "nm none" }, a.name || "Name unavailable"), h("span", { class: "id" }, a.id)])); });
  el.appendChild(ul);
}

function shown() { var t = S.req.target; return t ? { since: t.since, until: t.until, compare: t.compare, metrics: t.metrics } : { since: S.data.period.since, until: S.data.period.until, compare: S.compare, metrics: S.metrics }; }
function renderTools() {
  var el = $("tools"); el.textContent = "";
  el.hidden = !S.data; if (!S.data) return;
  var cur = shown(), n = spanDays(cur), matched = matchPreset(cur.since, cur.until);
  el.appendChild(periodPicker({ id: "period", value: { since: cur.since, until: cur.until }, compare: cur.compare, align: "start", onApply: function (p) { applyPeriod(p); } }));
  el.appendChild(h("span", { class: "range", id: "range", title: rangeLabel(cur) }, matched ? rangeLabel(cur) : n + (n === 1 ? " day" : " days")));
  var cmp = comparison();
  el.appendChild(h("div", { class: "tools-end" }, [
    h("label", { class: "switch", title: cmp ? "Previous period: " + rangeLabel(cmp.period) : "Show the previous period of the same length" }, [
      h("input", { type: "checkbox", role: "switch", id: "compare", "data-fk": "compare", "aria-label": "Previous period", checked: cur.compare ? true : null, onchange: function (e) { toggleCompare(e.target.checked); } }),
      h("span", { class: "track", "aria-hidden": "true" }), h("span", { class: "dash", "aria-hidden": "true" }), h("span", { class: "long", "aria-hidden": "true" }, "Previous period"), h("span", { class: "short", "aria-hidden": "true" }, "Previous")]),
    btn([icon("sliders"), "KPIs", h("span", { class: "count", "aria-hidden": "true" }, String(cur.metrics.length))], "", function () { toggleTray("kpis"); }, { id: "kpis-toggle", "data-fk": "kpis-toggle", "aria-expanded": String(S.tray === "kpis"), "aria-controls": "tray", "aria-label": "KPIs, " + cur.metrics.length + " shown" })]));
}

function toggleTray(name) {
  if (S.tray === name) { closeTray(); return; }
  S.tray = name; S.search = "";
  closePop(false);
  S.draft = { metrics: S.metrics.slice(), error: "" };
  render();
  var first = $("tray").querySelector("input") || $("tray").querySelector("button");
  if (first) first.focus({ preventScroll: true });
}
function closeTray() {
  var was = S.tray; S.tray = ""; S.draft = null; render();
  var opener = $("kpis-toggle"); if (opener && was) opener.focus({ preventScroll: true });
}
function renderTray() {
  var el = $("tray"); el.textContent = "";
  el.hidden = !S.tray || !S.data || !S.draft;
  if (el.hidden) return;
  el.setAttribute("role", "group"); el.setAttribute("aria-labelledby", "tray-title");
  kpiTray(el);
}
function catalog() {
  var keys = S.order.slice();
  S.metrics.forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
  return keys;
}
function kpiTray(el) {
  var draft = S.draft.metrics, keys = catalog();
  el.appendChild(h("div", { class: "tray-head" }, [h("h2", { id: "tray-title" }, "KPIs"), h("span", { class: "mono", id: "kpi-count" }, draft.length + " of " + MAX_KPIS), btn(icon("close"), "icon", closeTray, { "aria-label": "Close" })]));
  if (keys.length > 10) {
    var search = h("input", { type: "search", class: "search", id: "kpi-search", "data-fk": "kpi-search", placeholder: "Search KPIs", "aria-label": "Search KPIs", value: S.search, autocomplete: "off" });
    search.addEventListener("input", function () { S.search = search.value; fillKpiList(); });
    el.appendChild(search);
  }
  el.appendChild(h("div", { class: "kpi-list", id: "kpi-list", role: "group", "aria-label": "KPIs to show" }));
  el.appendChild(h("p", { class: "tray-note" + (S.draft.error ? " err" : ""), id: "kpi-note", role: S.draft.error ? "alert" : null }, S.draft.error || ("The first three are the headline totals." + (S.hasCatalog ? "" : " Ask in the conversation for a KPI that is not listed."))));
  var same = draft.join("|") === S.metrics.join("|");
  el.appendChild(h("div", { class: "tray-foot" }, [btn("Reset", "bare", function () { S.draft.metrics = S.metrics.slice(); S.draft.error = ""; render(); }, { id: "kpi-reset", disabled: same ? true : null }), btn("Apply", "primary", applyKpis, { id: "kpi-apply", "data-fk": "kpi-apply", disabled: same || !draft.length ? true : null })]));
  fillKpiList();
}
function fillKpiList() {
  var list = $("kpi-list"); if (!list) return;
  list.textContent = "";
  var draft = S.draft.metrics, q = S.search.trim().toLowerCase();
  var keys = catalog().filter(function (k) { var d = defOf(k); return !q || (d.label + " " + d.key + " " + d.category + " " + d.description).toLowerCase().indexOf(q) >= 0; });
  var chosen = draft.filter(function (k) { return keys.indexOf(k) >= 0; }), rest = keys.filter(function (k) { return draft.indexOf(k) < 0; });
  var groups = {}, order = [];
  rest.forEach(function (k) { var c = defOf(k).category || "Available"; if (!has(groups, c)) { groups[c] = []; order.push(c); } groups[c].push(k); });
  if (chosen.length) { list.appendChild(h("div", { class: "grp" }, "On screen")); chosen.forEach(function (k) { list.appendChild(optEl(k)); }); }
  order.forEach(function (c) { list.appendChild(h("div", { class: "grp" }, order.length === 1 ? "Available" : c)); groups[c].forEach(function (k) { list.appendChild(optEl(k)); }); });
  if (!keys.length) list.appendChild(h("p", { class: "tray-note" }, "No KPI matches this search."));
}
function optEl(k) {
  var draft = S.draft.metrics, d = defOf(k), pos = draft.indexOf(k), on = pos >= 0;
  var lock = (on && draft.length === 1) || (!on && draft.length >= MAX_KPIS);
  var input = h("input", { type: "checkbox", "data-key": k, checked: on ? true : null, disabled: lock ? true : null });
  input.addEventListener("change", function () {
    var list = S.draft.metrics, i = list.indexOf(k);
    if (input.checked && i < 0) list.push(k); else if (!input.checked && i >= 0) list.splice(i, 1);
    S.draft.error = "";
    var y = $("kpi-list") ? $("kpi-list").scrollTop : 0;
    render(); if ($("kpi-list")) $("kpi-list").scrollTop = y;
    var again = document.querySelector('#kpi-list input[data-key="' + k + '"]'); if (again) again.focus({ preventScroll: true });
  });
  return h("label", { class: "opt" + (lock ? " off" : ""), title: d.description || null }, [input, h("span", { class: "nm" }, d.label), on && pos < HEADLINE ? h("span", { class: "tag" }, "Headline") : null]);
}
function applyKpis() {
  var m = S.draft.metrics.slice(0, MAX_KPIS);
  if (!m.length) { S.draft.error = "Keep at least one KPI."; render(); return; }
  S.tray = ""; S.draft = null;
  load({ since: S.data.period.since, until: S.data.period.until, compare: S.compare, metrics: m });
}
function applyPeriod(p) {
  if (!p || !parseDay(p.since) || !parseDay(p.until) || p.since > p.until || spanDays(p) > maxDays()) return;
  var cur = shown(); if (p.since === cur.since && p.until === cur.until) return;
  load({ since: p.since, until: p.until, compare: S.compare, metrics: S.metrics.slice() });
}

function popOpen(id) { return !!S.pop && S.pop.id === id; }
function popButton(id) { return Array.prototype.find.call(document.querySelectorAll("[data-pop]"), function (el) { return el.getAttribute("data-pop") === id; }) || null; }
function closePop(focus) {
  var p = S.pop; if (!p) return;
  S.pop = null; S.popNeed = 0;
  $("pop").textContent = "";
  var b = popButton(p.id);
  if (b) { b.setAttribute("aria-expanded", "false"); b.removeAttribute("aria-controls"); if (focus) { try { b.focus({ preventScroll: true }); } catch (e) { } } }
  reportSize();
}
function insetOf(side) { var v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-" + side)); return isFinite(v) ? v : 0; }
function bottomRoom() { return S.host.display === "fullscreen" ? Math.max(96, insetOf("bottom") + 16) : insetOf("bottom") + POP_EDGE; }
function placePop(el, anchor, align) {
  var r = anchor.getBoundingClientRect(), W = window.innerWidth || 1024, H = window.innerHeight || 768;
  el.style.maxHeight = ""; el.style.left = "0px"; el.style.top = "0px";
  var w = Math.min(el.offsetWidth || 0, W - 2 * POP_EDGE), nat = el.scrollHeight || 0;
  var below = H - r.bottom - POP_GAP - bottomRoom(), above = r.top - POP_GAP - POP_EDGE - insetOf("top"), need = r.bottom + POP_GAP + nat + POP_EDGE;
  var top = r.bottom + POP_GAP, max = 0, up = false;
  S.popNeed = 0;
  if (nat <= below) { }
  else if (S.host.display === "inline" && (!S.host.maxHeight || need <= S.host.maxHeight)) { S.popNeed = Math.ceil(need + ($("app").scrollTop || 0)); }
  else if (above > below) { up = true; max = Math.min(nat, above); top = r.top - POP_GAP - max; }
  else max = Math.max(160, below);
  var left = align === "end" ? r.right - w : r.left;
  left = Math.max(POP_EDGE, Math.min(left, W - w - POP_EDGE));
  el.style.left = Math.round(left) + "px"; el.style.top = Math.round(top) + "px";
  if (max) el.style.maxHeight = Math.floor(max) + "px";
  el.style.setProperty("--pop-dy", up ? "4px" : "-4px");
  if (S.popNeed) reportSize();
}
function syncPop() {
  if (!S.pop) return;
  var b = popButton(S.pop.id);
  if (!b || b.disabled || !b._cal) { closePop(false); return; }
  var focused = document.activeElement && $("pop").contains(document.activeElement), fk = focused ? document.activeElement.getAttribute("data-fk") : null;
  buildCal(b);
  if (focused) { var again = fk ? $("pop").querySelector('[data-fk="' + fk + '"]') : null; try { (again || $("pop-el")).focus({ preventScroll: true }); } catch (e) { } }
}
function repositionPop() { if (!S.pop) return; var b = popButton(S.pop.id), el = $("pop-el"); if (!b || !el) { closePop(false); return; } var r = b.getBoundingClientRect(); if (r.bottom < 0 || r.top > (window.innerHeight || 768)) { closePop(false); return; } placePop(el, b, b._cal.align); }
function outsidePop(ev) {
  if (!S.pop) return;
  var b = popButton(S.pop.id);
  if ($("pop").contains(ev.target) || (b && b.contains(ev.target))) return;
  closePop(false);
}
function periodPicker(o) {
  var p = o.value, open = popOpen(o.id), label = periodLabel(p);
  var b = h("button", { type: "button", class: "mbtn period", id: o.id, "data-fk": o.id, "data-pop": o.id, "aria-haspopup": "dialog", "aria-expanded": String(open), "aria-controls": open ? "pop-el" : null,
    "aria-label": "Period: " + label + (matchPreset(p.since, p.until) ? ", " + rangeLabel(p) : ""), title: rangeLabel(p) }, [icon("calendar", "lead"), h("span", { class: "lbl" }, label), icon("down")]);
  b._cal = o;
  b.addEventListener("click", function () { if (popOpen(o.id)) closePop(true); else openCal(b); });
  b.addEventListener("keydown", function (ev) { if (ev.key === "ArrowDown" && !popOpen(o.id)) { ev.preventDefault(); openCal(b); } });
  return b;
}
function calMax() { return addDays(accountToday(), -1); }
function calMin() { return addDays(accountToday(), -1100); }
function calMonths() { return (window.innerWidth || 1024) >= 820 ? 2 : 1; }
function monthStart(iso) { return str(iso).slice(0, 7) + "-01"; }
function addMonths(iso, n) { var d = parseDay(monthStart(iso)); return isoDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))); }
function weekStart() {
  try { var loc = new Intl.Locale(S.locale || "en-US"), info = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo; if (info && info.firstDay) return info.firstDay % 7; } catch (e) { }
  return /-(US|CA|MX|BR|JP|KR|IL|PH|IN|ZA|AU)\b/i.test(S.locale || "en-US") || /^(en|ja|ko|he|pt-BR)$/i.test(S.locale || "en") ? 0 : 1;
}
function calFormat(opts) { return dfmt(opts); }
function dayName(iso) { var f = calFormat({ weekday: "long", day: "numeric", month: "long", year: "numeric" }), d = parseDay(iso); return f && d ? f.format(d) : iso; }
function openCal(b) {
  closePop(false);
  if (S.tray) { S.tray = ""; S.draft = null; renderTray(); }
  var o = b._cal, p = o.value || {}, until = parseDay(p.until) ? p.until : addDays(accountToday(), -1), since = parseDay(p.since) ? p.since : "";
  var focus = until || since, n = calMonths();
  S.pop = { id: o.id, d: { since: since, until: until, edit: "since", hover: "", focus: focus, view: addMonths(focus, 1 - n) } };
  buildCal(b);
  focusDay();
}
function focusDay() { var el = $("pop").querySelector(".cal-day[tabindex='0']"); if (el) { try { el.focus({ preventScroll: true }); } catch (e) { } } }
function buildCal(b) {
  var o = b._cal, d = S.pop.d, n = calMonths(), layer = $("pop"), limit = maxDays();
  layer.textContent = "";
  var pop = h("div", { class: "pop cal", id: "pop-el", role: "dialog", "aria-label": "Choose a period" });
  var endBtn = function (which) {
    var v = d[which], el = h("button", { type: "button", class: "cal-end", id: "cal-" + which, "data-fk": "cal-" + which, "aria-pressed": String(d.edit === which) }, [h("span", { class: "k" }, which === "since" ? "From" : "To"), h("span", { class: "v" + (v ? "" : " none") + " num" }, v ? dayLabel(v, { year: true }) : "Pick a day")]);
    el.addEventListener("click", function () { d.edit = which; if (v) { d.focus = v; keepVisible(d, n); } buildCal(b); focusDay(); });
    return el;
  };
  var body = h("div", { class: "cal-body" }), main = h("div", { class: "cal-main" });
  main.appendChild(h("div", { class: "cal-head" }, [endBtn("since"), icon("arrow", "cal-to"), endBtn("until")]));
  var pre = h("div", { class: "cal-presets", role: "group", "aria-label": "Period" }), match = d.since && d.until ? matchPreset(d.since, d.until) : "";
  pre.appendChild(h("p", { class: "cal-label", "aria-hidden": "true" }, "Period"));
  presetsHere().forEach(function (k) {
    var r = presetRange(k), el = h("button", { type: "button", class: "cal-pre", "data-preset": k, "data-fk": "pre:" + k, "aria-pressed": String(match === k), title: r ? rangeLabel(r) : null }, [h("span", { class: "ml" }, PRESET_LABEL[k]), icon("check")]);
    if (!r || spanDays(r) > limit) el.disabled = true;
    el.addEventListener("click", function () { var rr = presetRange(k); if (!rr) return; closePop(true); o.onApply(rr); });
    pre.appendChild(el);
  });
  body.appendChild(pre);
  var months = h("div", { class: "cal-months" }), max = calMax(), min = calMin(), first = d.view, last = addMonths(first, n - 1);
  var prev = btn([icon("back")], "icon ghost sm cal-nav prev", function () { d.view = addMonths(d.view, -1); d.focus = clampDay(addMonths(d.focus, -1), min, max); buildCal(b); }, { id: "cal-prev", "aria-label": "Previous month", title: "Previous month", "data-fk": "cal-prev" });
  var next = btn([icon("chevron")], "icon ghost sm cal-nav next", function () { d.view = addMonths(d.view, 1); d.focus = clampDay(addMonths(d.focus, 1), min, max); buildCal(b); }, { id: "cal-next", "aria-label": "Next month", title: "Next month", "data-fk": "cal-next" });
  if (first <= monthStart(min)) prev.disabled = true;
  if (last >= monthStart(max)) next.disabled = true;
  months.appendChild(prev); months.appendChild(next);
  for (var i = 0; i < n; i++) months.appendChild(calMonth(b, addMonths(first, i), min, max));
  main.appendChild(months);
  body.appendChild(main);
  pop.appendChild(body);
  var count = d.since && d.until ? spanDays({ since: d.since, until: d.until }) : 0, over = count > limit;
  var foot = h("div", { class: "cal-foot" }), sum = h("p", { class: "cal-sum" + (over ? " over" : ""), id: "cal-sum", "aria-live": "polite" });
  if (count) {
    sum.appendChild(h("strong", null, count + (count === 1 ? " day" : " days")));
    if (over) sum.appendChild(document.createTextNode(" · up to " + limit + " days"));
    else if (o.compare) sum.appendChild(document.createTextNode(" · compared with " + rangeLabel({ since: addDays(d.since, -count), until: addDays(d.since, -1) })));
  } else sum.textContent = d.since ? "Now pick the last day." : "Pick the first day.";
  foot.appendChild(sum);
  foot.appendChild(btn("Cancel", "sm", function () { closePop(true); }, { "data-fk": "cal-cancel" }));
  var apply = btn("Apply", "primary sm", function () {
    if (!d.since || !d.until || spanDays({ since: d.since, until: d.until }) > limit) return;
    var pp = { since: d.since, until: d.until };
    closePop(true); o.onApply(pp);
  }, { id: "cal-apply", "data-fk": "cal-apply" });
  if (!count || over) apply.disabled = true;
  foot.appendChild(apply);
  pop.appendChild(foot);
  pop.addEventListener("keydown", function (ev) { calKeys(b, ev); });
  layer.appendChild(pop);
  paintRange();
  b.setAttribute("aria-expanded", "true"); b.setAttribute("aria-controls", "pop-el");
  placePop(pop, b, o.align);
}
function clampDay(iso, min, max) { return iso < min ? min : iso > max ? max : iso; }
function keepVisible(d, n) { var m = monthStart(d.focus); if (m < d.view) d.view = m; else if (m > addMonths(d.view, n - 1)) d.view = addMonths(m, 1 - n); }
function calMonth(b, start, min, max) {
  var d = S.pop.d, first = parseDay(start), y = first.getUTCFullYear(), m = first.getUTCMonth(), days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  var ws = weekStart(), lead = (first.getUTCDay() - ws + 7) % 7, today = accountToday(), mf = calFormat({ month: "long", year: "numeric" }), title = mf ? mf.format(first) : start.slice(0, 7);
  var box = h("div", { class: "cal-month" }, h("div", { class: "cal-mhead", id: "cal-m-" + start }, title));
  var grid = h("table", { class: "cal-grid", role: "grid", "aria-labelledby": "cal-m-" + start }), head = h("tr"), wd = calFormat({ weekday: "short" }), wl = calFormat({ weekday: "long" });
  for (var c = 0; c < 7; c++) { var sample = new Date(Date.UTC(2026, 0, 4 + ((ws + c) % 7))); head.appendChild(h("th", { scope: "col", abbr: wl ? wl.format(sample) : null }, wd ? wd.format(sample).slice(0, 2) : "")); }
  grid.appendChild(h("thead", null, head));
  var body = h("tbody"), row = h("tr");
  for (var e = 0; e < lead; e++) row.appendChild(h("td", { class: "pad wk" + e }));
  for (var day = 1; day <= days; day++) {
    var col = (lead + day - 1) % 7, iso = isoDay(new Date(Date.UTC(y, m, day))), off = iso > max || iso < min;
    var cell = h("td", { role: "gridcell", class: "wk" + col + (day === 1 ? " m1" : day === days ? " mz" : ""), "data-day": iso });
    var dayBtn = h("button", { type: "button", class: "cal-day" + (iso === today ? " today" : ""), "data-iso": iso, tabindex: iso === d.focus ? "0" : "-1", "aria-label": dayName(iso) + (iso === today ? ", today" : "") }, String(day));
    if (off) dayBtn.disabled = true;
    (function (iso2, el) {
      el.addEventListener("click", function () { pickDay(b, iso2); });
      el.addEventListener("mouseenter", function () { if (S.pop && S.pop.d.edit === "until" && S.pop.d.since) { S.pop.d.hover = iso2; paintRange(); } });
    })(iso, dayBtn);
    cell.appendChild(dayBtn); row.appendChild(cell);
    if (col === 6) { body.appendChild(row); row = h("tr"); }
  }
  if (row.childNodes.length) { for (var f = row.childNodes.length; f < 7; f++) row.appendChild(h("td", { class: "pad wk" + f })); body.appendChild(row); }
  grid.appendChild(body);
  grid.addEventListener("mouseleave", function () { if (S.pop && S.pop.d.hover) { S.pop.d.hover = ""; paintRange(); } });
  box.appendChild(grid);
  return box;
}
function paintRange() {
  if (!S.pop) return;
  var d = S.pop.d, a = d.since, z = d.until || (d.edit === "until" && d.hover && d.hover >= a ? d.hover : "");
  Array.prototype.forEach.call($("pop").querySelectorAll("td[data-day]"), function (td) {
    var iso = td.getAttribute("data-day"), start = !!a && iso === a, end = !!z && iso === z, inside = !!a && !!z && iso > a && iso < z;
    td.classList.toggle("r-start", start && !!z && z !== a);
    td.classList.toggle("r-end", end && z !== a);
    td.classList.toggle("r-in", inside);
    td.classList.toggle("r-solo", start && (!z || z === a));
    td.setAttribute("aria-selected", String(start || end || inside));
    var btnEl = td.firstChild; if (btnEl) btnEl.setAttribute("aria-pressed", String(start || end));
  });
}
function pickDay(b, iso) {
  var d = S.pop.d;
  if (d.edit === "since" || !d.since) { d.since = iso; if (d.until && d.until < iso) d.until = ""; d.edit = "until"; }
  else if (iso < d.since) d.since = iso;
  else { d.until = iso; d.edit = "since"; }
  d.focus = iso; d.hover = "";
  buildCal(b); focusDay();
}
function calKeys(b, ev) {
  var d = S.pop && S.pop.d; if (!d) return;
  if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closePop(true); return; }
  if (ev.key === "Tab") {
    var f = Array.prototype.filter.call($("pop-el").querySelectorAll("button:not([disabled])"), function (x) { return x.tabIndex !== -1; });
    if (!f.length) return;
    if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
    else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
    return;
  }
  var t0 = ev.target; if (!t0 || !t0.classList || !t0.classList.contains("cal-day")) return;
  var cur = t0.getAttribute("data-iso"), to = null, dow = (parseDay(cur).getUTCDay() - weekStart() + 7) % 7;
  if (ev.key === "ArrowLeft") to = addDays(cur, -1); else if (ev.key === "ArrowRight") to = addDays(cur, 1);
  else if (ev.key === "ArrowUp") to = addDays(cur, -7); else if (ev.key === "ArrowDown") to = addDays(cur, 7);
  else if (ev.key === "Home") to = addDays(cur, -dow); else if (ev.key === "End") to = addDays(cur, 6 - dow);
  else if (ev.key === "PageUp" || ev.key === "PageDown") { var mm = (ev.key === "PageUp" ? -1 : 1) * (ev.shiftKey ? 12 : 1), dd = parseDay(cur), tgt = new Date(Date.UTC(dd.getUTCFullYear(), dd.getUTCMonth() + mm, 1)), lastDay2 = new Date(Date.UTC(tgt.getUTCFullYear(), tgt.getUTCMonth() + 1, 0)).getUTCDate(); to = isoDay(new Date(Date.UTC(tgt.getUTCFullYear(), tgt.getUTCMonth(), Math.min(dd.getUTCDate(), lastDay2)))); }
  if (!to) return;
  ev.preventDefault();
  d.focus = clampDay(to, calMin(), calMax());
  if (d.edit === "until" && d.since) d.hover = d.focus;
  keepVisible(d, calMonths());
  buildCal(b); focusDay();
}
function toggleCompare(on) {
  S.compare = on;
  if (on && !comparison() && S.data) { load({ since: S.data.period.since, until: S.data.period.until, compare: true, metrics: S.metrics.slice() }); return; }
  render(); scheduleContext();
}

function renderStatus() {
  var el = $("status"); el.textContent = "";
  if (!S.data) return;
  if (S.req.pending) {
    el.appendChild(h("span", null, S.req.pending));
    if (S.req.until) el.appendChild(h("span", { class: "wait", id: "wait", "aria-hidden": "true" }, "Next check in " + Math.max(0, Math.ceil((S.req.until - Date.now()) / 1000)) + " s"));
    return;
  }
  if (S.req.stalled) {
    el.appendChild(h("span", null, "Amazon is still preparing the report. The figures shown are unchanged."));
    el.appendChild(btn("Check again", "sm", function () { resume(S.req.stalled); }, { id: "check-again", "data-fk": "check-again" }));
    return;
  }
  if (S.req.busy && S.req.target) { el.appendChild(h("span", null, "Loading " + rangeLabel(S.req.target) + ". The figures below stay until it arrives.")); return; }
  if (S.req.error) {
    el.appendChild(h("span", { class: "err" }, S.req.error));
    if (S.req.retry && S.host.tools) el.appendChild(btn("Try again", "sm", function () { var again = S.req.retry; S.req.retry = null; S.req.error = ""; again(); }, { id: "try-again", "data-fk": "try-again" }));
    return;
  }
  if (S.req.note) el.appendChild(h("span", null, S.req.note));
}
function notice(text) {
  clearTimeout(S.req.noteTimer); S.req.note = text; renderStatus(); reportSize();
  S.req.noteTimer = setTimeout(function () { S.req.note = ""; renderStatus(); reportSize(); }, 6000);
}

function renderKpis() {
  var el = $("kpis"); el.textContent = "";
  el.hidden = !S.data; if (!S.data) return;
  var keys = S.metrics.slice(0, HEADLINE), cmp = comparison(), fresh = S.fresh && !S.reduced;
  el.className = "kpis" + (keys.length < 3 ? " n" + keys.length : "");
  keys.forEach(function (k) {
    var d = defOf(k), cur = S.data.totals[k], prev = cmp && obj(cmp.totals) ? cmp.totals[k] : null;
    var c = overlayOn() ? change(cur, prev, k, obj(cmp.deltas) && cmp.deltas[k]) : null;
    var chg = h("span", { class: "chg" });
    if (c) {
      var de = deltaEl(c); if (de) chg.appendChild(de);
      chg.appendChild(h("span", { class: "vs" }, num(prev) === null ? "No previous value" : "vs " + fmtValue(prev, k, "tile")));
    }
    el.appendChild(h("div", { class: "kpi", "data-key": k }, [
      h("span", { class: "lbl", title: d.label }, d.label),
      h("span", { class: "fig" + (fresh ? " fresh" : ""), title: fmtValue(cur, k, "full") }, fmtValue(cur, k, "tile")),
      chg]));
  });
}
function renderPartial() {
  var el = $("partial"); el.textContent = "";
  var cov = S.data && obj(S.data.coverage);
  el.hidden = !(cov && cov.partial === true);
  if (el.hidden) return;
  el.appendChild(h("span", null, "Partial report: totals and some days can be incomplete."));
  el.appendChild(h("button", { type: "button", onclick: function () { var n = $("notes"); if (n) { n.open = true; if (n.scrollIntoView) n.scrollIntoView({ block: "nearest" }); n.querySelector("summary").focus(); } } }, "Read the notes"));
}

function renderTrend() {
  var el = $("trend"); el.textContent = "";
  el.hidden = !S.data; if (!S.data) return;
  var view = h("div", { class: "seg view", role: "group", "aria-label": "View" }, [
    h("button", { type: "button", "data-fk": "view-chart", "aria-pressed": String(S.view === "chart"), "aria-label": "Chart", title: "Chart", onclick: function () { setView("chart"); } }, [icon("chart"), h("span", { class: "long" }, "Chart")]),
    h("button", { type: "button", "data-fk": "view-table", "aria-pressed": String(S.view === "table"), "aria-label": "Daily table", title: "Daily table", onclick: function () { setView("table"); } }, [icon("table"), h("span", { class: "long" }, "Table")])]);
  el.appendChild(h("div", { class: "trend-head" }, [h("h2", { id: "trend-title" }, "Daily performance"), view]));
  var tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "KPI to chart" });
  S.metrics.forEach(function (k, i) {
    var on = k === S.metric;
    tabs.appendChild(h("button", { type: "button", role: "tab", class: "tab", id: "tab-" + i, "data-fk": "tab-" + k, "data-key": k, "aria-selected": String(on), "aria-controls": "panel", tabindex: on ? "0" : "-1", onclick: function () { setMetric(k); }, onkeydown: tabKeys }, defOf(k).label));
  });
  el.appendChild(tabs);
  var panel = h("div", { class: "panel", id: "panel", role: "tabpanel", "aria-labelledby": "tab-" + Math.max(0, S.metrics.indexOf(S.metric)) });
  el.appendChild(panel);
  if (S.view === "table") panel.appendChild(tableEl());
  else {
    panel.appendChild(h("div", { class: "readout", id: "readout" }));
    var plot = h("div", { class: "plot", id: "plot", "data-fk": "plot" });
    panel.appendChild(plot);
    panel.appendChild(h("p", { class: "sr", id: "chart-summary" }));
    wirePlot(plot);
    drawChart();
  }
  requestAnimationFrame(function () { fitTabs(tabs); });
}
function fitTabs(tabs) {
  var over = tabs.scrollWidth > tabs.clientWidth + 1;
  tabs.classList.toggle("fits", !over);
  var on = tabs.querySelector('[aria-selected="true"]');
  if (over && on) { var l = on.offsetLeft - tabs.offsetLeft, r = l + on.offsetWidth; if (l < tabs.scrollLeft) tabs.scrollLeft = l - 8; else if (r > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = r - tabs.clientWidth + 24; }
}
function tabKeys(e) {
  var i = S.metrics.indexOf(S.metric), n = S.metrics.length, j = i;
  if (e.key === "ArrowRight") j = (i + 1) % n; else if (e.key === "ArrowLeft") j = (i - 1 + n) % n; else if (e.key === "Home") j = 0; else if (e.key === "End") j = n - 1; else return;
  e.preventDefault(); setMetric(S.metrics[j]);
  var t = document.querySelector('[data-fk="tab-' + S.metrics[j] + '"]'); if (t) t.focus();
}
function setMetric(k) { if (k === S.metric) return; S.metric = k; S.animate = true; render(); scheduleContext(); }
function setView(v) { if (v === S.view) return; S.view = v; S.animate = v === "chart"; render(); scheduleContext(); }

function zeroBased(d) { return d.aggregation === "sum" || (!d.aggregation && d.format === "number"); }
function niceStep(raw) { if (!(raw > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), m = raw / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; }
function segments(key, which, x, y) {
  var out = [], run = [];
  S.points.forEach(function (p, i) { var v = val(p, which, key); if (v === null) { if (run.length) out.push(run); run = []; return; } run.push({ i: i, x: x(i), y: y(v) }); });
  if (run.length) out.push(run);
  return out;
}
function curve(pts) {
  return pts.map(function (p, i) { return (i ? "L" : "M") + r1(p.x) + " " + r1(p.y); }).join("");
}
function r1(v) { return Math.round(v * 10) / 10; }
function chartHeight(plot) { var v = parseFloat(getComputedStyle(plot).height); return v > 60 ? v : 232; }
function drawChart() {
  var plot = $("plot"); if (!plot || !S.data) return;
  var key = S.metric, d = defOf(key), pts = S.points, n = pts.length, prevOn = overlayOn();
  var w = Math.max(240, Math.round(plot.clientWidth || 640)), H = Math.round(chartHeight(plot));
  plot.textContent = ""; chart = null;
  var values = [];
  pts.forEach(function (p) { var c = val(p, "cur", key); if (c !== null) values.push(c); if (prevOn) { var q = val(p, "prev", key); if (q !== null) values.push(q); } });
  var cur = pts.filter(function (p) { return val(p, "cur", key) !== null; });
  if (!cur.length || !n) {
    ["role", "tabindex", "aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext", "aria-label", "aria-describedby"].forEach(function (a) { plot.removeAttribute(a); });
    plot.appendChild(h("p", { class: "empty" }, "No daily values for " + d.label + " in this period. Missing days are unavailable, not zero."));
    if ($("readout")) $("readout").textContent = "";
    if ($("chart-summary")) $("chart-summary").textContent = "";
    return;
  }
  var rows = H >= 300 ? 5 : 4, lo = Math.min.apply(null, values), hi = Math.max.apply(null, values), step, top, bottom;
  if (zeroBased(d)) {
    lo = Math.min(0, lo); if (hi <= lo) hi = lo + 1;
    step = niceStep((hi - lo) / rows); top = Math.ceil(hi / step - 1e-9) * step; bottom = lo < 0 ? Math.floor(lo / step) * step : 0;
  } else {
    var spread = hi - lo || Math.abs(hi) * 0.1 || 1, pad = spread * 0.2;
    step = niceStep((spread + 2 * pad) / (rows - 1)); bottom = Math.floor((lo - pad) / step) * step; top = Math.ceil((hi + pad) / step) * step;
    if (lo >= 0 && bottom < 0) bottom = 0;
  }
  var ticks = []; for (var v = bottom; v <= top + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  var labels = ticks.map(function (t) { return fmtValue(t, key, "axis", step); });
  var L = Math.max(30, Math.max.apply(null, labels.map(function (s) { return s.length; })) * 6.6 + 14), R = w - 14, T = 10, B = H - 26;
  var x = function (i) { return n === 1 ? (L + R) / 2 : L + (R - L) * i / (n - 1); };
  var y = function (value) { return B - (value - bottom) / ((top - bottom) || 1) * (B - T); };
  var slot = n > 1 ? (R - L) / (n - 1) : R - L;
  var root = sv("svg", { viewBox: "0 0 " + w + " " + H, "aria-hidden": "true", focusable: "false", class: S.animate && !S.reduced ? "draw" : null });
  root.appendChild(sv("defs", null, [
    sv("linearGradient", { id: "fill", x1: "0", y1: "0", x2: "0", y2: "1" }, [sv("stop", { offset: "0", class: "stop-a" }), sv("stop", { offset: "1", class: "stop-b" })]),
    sv("pattern", { id: "hatch", width: "6", height: "6", patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, [sv("rect", { width: "2", height: "6", class: "hatch-bar" })])]));
  ticks.forEach(function (t, i) {
    var py = r1(y(t)) + .5;
    root.appendChild(sv("line", { class: i === 0 && t === 0 ? "base" : "grid", x1: L, x2: R, y1: py, y2: py }));
    root.appendChild(sv("text", { class: "axis", x: L - 10, y: py + 3.5, "text-anchor": "end" }, labels[i]));
  });
  pts.forEach(function (p, i) { if (val(p, "cur", key) !== null) return; var bw = Math.max(6, Math.min(slot, 28)); root.appendChild(sv("rect", { class: "gapband", "data-day": p.date, x: r1(clamp(x(i) - bw / 2, L - 4, R + 4 - bw)), y: T, width: r1(bw), height: B - T, rx: 3 })); });
  if (prevOn) segments(key, "prev", x, y).forEach(function (seg) { if (seg.length > 1) root.appendChild(sv("path", { class: "line prev", d: curve(seg) })); else root.appendChild(sv("circle", { class: "dot prev", cx: r1(seg[0].x), cy: r1(seg[0].y), r: 2.25 })); });
  var segs = segments(key, "cur", x, y), total = 600, base = B;
  segs.forEach(function (seg) {
    var start = (seg[0].x - L) / ((R - L) || 1), span = ((seg[seg.length - 1].x - seg[0].x) / ((R - L) || 1)) || 0.02;
    if (seg.length > 1) {
      var line = curve(seg);
      root.appendChild(sv("path", { class: "area", d: line + "L" + r1(seg[seg.length - 1].x) + " " + r1(base) + "L" + r1(seg[0].x) + " " + r1(base) + "Z", style: "--delay:" + Math.round(start * total + 160) + "ms" }));
      root.appendChild(sv("path", { class: "line", "data-series": "current", d: line, pathLength: "1", style: "--delay:" + Math.round(start * total) + "ms;--dur:" + Math.max(120, Math.round(span * total)) + "ms" }));
    }
  });
  segs.forEach(function (seg) { if (n > 16 && seg.length > 1) return; seg.forEach(function (p) { root.appendChild(sv("circle", { class: "dot", cx: r1(p.x), cy: r1(p.y), r: 3, style: "--delay:" + Math.round((p.x - L) / ((R - L) || 1) * total + 80) + "ms" })); }); });
  var room = Math.max(1, Math.floor((R - L) / (n > 31 ? 62 : 46))), every = [1, 2, 3, 4, 5, 7, 14, 21, 30].find(function (s) { return Math.ceil(n / s) <= room + 1; }) || 30;
  var tickIdx = []; for (var i = 0; i < n; i += every) tickIdx.push(i);
  if (tickIdx[tickIdx.length - 1] !== n - 1) { if (n - 1 - tickIdx[tickIdx.length - 1] < every * 0.6 && tickIdx.length > 1) tickIdx.pop(); tickIdx.push(n - 1); }
  var tickEls = [], lastMonth = -1;
  tickIdx.forEach(function (ti, k) {
    var dt = parseDay(pts[ti].date), mo = dt.getUTCMonth(), label = k === 0 || mo !== lastMonth ? dayLabel(pts[ti].date, { year: false }) : String(dt.getUTCDate());
    lastMonth = mo;
    var te = sv("text", { class: "axis", x: r1(x(ti)), y: H - 7, "text-anchor": n === 1 ? "middle" : ti === 0 ? "start" : ti === n - 1 ? "end" : "middle" }, label);
    root.appendChild(te); tickEls.push({ i: ti, el: te });
  });
  var cursor = sv("line", { class: "cursor", y1: T, y2: B });
  var fprev = sv("circle", { class: "focus-prev", r: 3.5 });
  var fdot = sv("circle", { class: "focus-dot", r: 5 });
  var pill = sv("g", { class: "pill" }, [sv("rect", { class: "pill-bg", rx: 5, ry: 5, height: 18 }), sv("text", { class: "pill-tx", "text-anchor": "middle" })]);
  [cursor, fprev, fdot, pill].forEach(function (e) { root.appendChild(e); });
  plot.appendChild(root);
  var kept = [], edge = -Infinity, owed = false;
  tickEls.forEach(function (tk) {
    var el = tk.el, wd = 0;
    try { wd = el.getComputedTextLength ? el.getComputedTextLength() : 0; } catch (e) { wd = 0; }
    var anchor = el.getAttribute("text-anchor"), cx = parseFloat(el.getAttribute("x")) || 0;
    var left = anchor === "start" ? cx : anchor === "end" ? cx - wd : cx - wd / 2;
    if (wd && left < edge + 8) { if (!/^\d+$/.test(el.textContent)) owed = true; root.removeChild(el); return; }
    if (owed && /^\d+$/.test(el.textContent)) {
      el.textContent = dayLabel(pts[tk.i].date, { year: false });
      try { wd = el.getComputedTextLength(); left = anchor === "start" ? cx : anchor === "end" ? cx - wd : cx - wd / 2; } catch (e) { }
    }
    owed = false; edge = left + wd; kept.push(tk);
  });
  tickEls = kept;
  chart = { x: x, y: y, n: n, L: L, R: R, T: T, B: B, w: w, H: H, cursor: cursor, fdot: fdot, fprev: fprev, pill: pill, ticks: tickEls };
  plot.setAttribute("role", "slider"); plot.setAttribute("tabindex", "0");
  plot.setAttribute("aria-label", "Day to inspect, " + d.label);
  plot.setAttribute("aria-valuemin", "1"); plot.setAttribute("aria-valuemax", String(n));
  var ranked = cur.slice().sort(function (a, b) { return val(b, "cur", key) - val(a, "cur", key); }), missing = n - cur.length;
  $("chart-summary").textContent = d.label + " by day, " + rangeLabel(S.data.period) + ": " + n + (n === 1 ? " day" : " days") + (missing ? ", " + missing + " without data" : "") + ". Highest " + fmtValue(val(ranked[0], "cur", key), key, "full") + " on " + dayLabel(ranked[0].date) + ", lowest " + fmtValue(val(ranked[ranked.length - 1], "cur", key), key, "full") + " on " + dayLabel(ranked[ranked.length - 1].date) + ". The daily table lists every value.";
  plot.setAttribute("aria-describedby", "chart-summary");
  inspect(S.day < 0 ? lastDay(key) : S.day, true);
}

function inspect(i, quiet) {
  if (!chart || !S.points.length) return;
  i = clamp(Math.round(i), 0, S.points.length - 1);
  var changed = i !== S.day; S.day = i;
  var p = S.points[i], key = S.metric, c = val(p, "cur", key), q = overlayOn() ? val(p, "prev", key) : null, px = r1(chart.x(i)) + .5;
  chart.cursor.setAttribute("x1", px); chart.cursor.setAttribute("x2", px);
  chart.fdot.setAttribute("display", c === null ? "none" : "inline");
  if (c !== null) { chart.fdot.setAttribute("cx", r1(chart.x(i))); chart.fdot.setAttribute("cy", r1(chart.y(c))); }
  chart.fprev.setAttribute("display", q === null ? "none" : "inline");
  if (q !== null) { chart.fprev.setAttribute("cx", r1(chart.x(i))); chart.fprev.setAttribute("cy", r1(chart.y(q))); }
  var label = dayLabel(p.date, { year: false }), pw = label.length * 6.4 + 14, pxl = clamp(chart.x(i), chart.L + pw / 2 - 6, chart.R - pw / 2 + 6);
  var rect = chart.pill.firstChild, tx = chart.pill.lastChild;
  rect.setAttribute("x", r1(pxl - pw / 2)); rect.setAttribute("y", chart.H - 20); rect.setAttribute("width", r1(pw));
  tx.setAttribute("x", r1(pxl)); tx.setAttribute("y", chart.H - 7); tx.textContent = label;
  chart.ticks.forEach(function (t) { t.el.setAttribute("opacity", Math.abs(chart.x(t.i) - pxl) < pw / 2 + 14 ? "0" : "1"); });
  var text = dayLabel(p.date, { weekday: true, year: true }) + ": " + (c === null ? "no data" : fmtValue(c, key, "full")) + (overlayOn() ? ". Previous period, " + dayLabel(p.prevDate, { weekday: true }) + ": " + (q === null ? "no data" : fmtValue(q, key, "full")) : "");
  var plot = $("plot"); plot.setAttribute("aria-valuenow", String(i + 1)); plot.setAttribute("aria-valuetext", text);
  renderReadout();
  if (changed && !quiet) scheduleContext(true);
}
function renderReadout() {
  var el = $("readout"); if (!el) return;
  el.textContent = "";
  var p = S.points[S.day]; if (!p) return;
  var key = S.metric, c = val(p, "cur", key), cmp = overlayOn();
  el.appendChild(h("div", { class: "ro" }, [h("span", { class: "lbl dt", id: "ro-date" }, dayLabel(p.date, { weekday: true })), c === null ? h("span", { class: "ro-v none", id: "ro-value" }, "No data for this day") : h("span", { class: "ro-v", id: "ro-value" }, fmtValue(c, key, "full"))]));
  if (cmp) {
    var q = val(p, "prev", key);
    el.appendChild(h("div", { class: "ro prev" }, [h("span", { class: "lbl" }, ["Previous · ", h("span", { class: "dt" }, dayLabel(p.prevDate, { weekday: true }))]), h("span", { class: "line" }, [h("span", { class: "ro-v", id: "ro-prev" }, q === null ? "No data" : fmtValue(q, key, "full")), deltaEl(change(c, q, key))])]));
  }
  var leg = h("div", { class: "legend", "aria-hidden": "true" }, [h("span", null, [h("i", { class: "sw" }), rangeLabel(S.data.period)])]);
  if (cmp) leg.appendChild(h("span", null, [h("i", { class: "sw prev" }), rangeLabel(comparison().period)]));
  if (S.points.some(function (pt) { return val(pt, "cur", key) === null; })) leg.appendChild(h("span", null, [h("i", { class: "sw gap" }), "No data"]));
  el.appendChild(leg);
}
function wirePlot(plot) {
  var dragging = false;
  var pick = function (e) {
    if (!chart) return;
    var box = plot.getBoundingClientRect(); if (!box.width) return;
    var px = (e.clientX - box.left) * (chart.w / box.width);
    inspect(chart.n === 1 ? 0 : (px - chart.L) / ((chart.R - chart.L) || 1) * (chart.n - 1));
  };
  plot.addEventListener("pointermove", function (e) { if (e.pointerType !== "touch" || dragging) pick(e); });
  plot.addEventListener("pointerdown", function (e) { dragging = e.pointerType === "touch"; pick(e); });
  ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { plot.addEventListener(t, function () { dragging = false; }); });
  plot.addEventListener("keydown", function (e) {
    if (!chart) return;
    var j = S.day;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") j++; else if (e.key === "ArrowLeft" || e.key === "ArrowDown") j--;
    else if (e.key === "PageUp") j -= 7; else if (e.key === "PageDown") j += 7; else if (e.key === "Home") j = 0; else if (e.key === "End") j = chart.n - 1; else return;
    e.preventDefault(); inspect(j);
  });
}


function tableEl() {
  var keys = S.metrics, cmp = overlayOn(), c = comparison();
  var t = h("table", null, h("caption", { class: "sr" }, "Daily values, " + rangeLabel(S.data.period) + ". The first row holds the period totals. n/a means the source returned no value for that day, not zero." + (cmp ? " The value under each figure is the same day of the previous period." : "")));
  var hr = h("tr", null, h("th", { scope: "col" }, h("span", { class: "lbl" }, "Day")));
  keys.forEach(function (k) { hr.appendChild(h("th", { scope: "col", class: k === S.metric ? "on" : null }, h("button", { type: "button", class: "th-btn", "data-fk": "col-" + k, "aria-pressed": String(k === S.metric), title: "Chart " + defOf(k).label, onclick: function () { if (S.metric !== k) { S.metric = k; render(); scheduleContext(); } } }, defOf(k).label))); });
  var tot = h("tr", { class: "tot" }, h("th", { scope: "row" }, "Period total"));
  keys.forEach(function (k) {
    var td = h("td", { class: k === S.metric ? "on" : null }, h("span", { class: "tv" }, fmtValue(S.data.totals[k], k, "full")));
    if (cmp && obj(c.totals)) {
      var de = deltaEl(change(S.data.totals[k], c.totals[k], k, obj(c.deltas) && c.deltas[k]));
      td.appendChild(h("span", { class: "pv" }, [h("span", { class: "sr" }, "previous period "), "vs " + fmtValue(c.totals[k], k, "full"), de ? " " : null, de]));
    }
    tot.appendChild(td);
  });
  t.appendChild(h("thead", null, [hr, tot]));
  var body = h("tbody");
  S.points.forEach(function (p, i) {
    var tr = h("tr", { class: i === S.day ? "here" : null, "data-day": p.date }, h("th", { scope: "row" }, dayLabel(p.date, { weekday: true })));
    keys.forEach(function (k) {
      var v = val(p, "cur", k), td = h("td", { class: ((k === S.metric ? "on " : "") + (v === null ? "na" : "")).trim() || null }, fmtValue(v, k, "full"));
      if (cmp) { var q = val(p, "prev", k); td.appendChild(h("span", { class: "pv" + (q === null ? " na" : "") }, [h("span", { class: "sr" }, "previous "), fmtValue(q, k, "full")])); }
      tr.appendChild(td);
    });
    body.appendChild(tr);
  });
  t.appendChild(body);
  var wrap = h("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": "Daily values", "data-fk": "table" }, t);
  requestAnimationFrame(function () { wrap.style.setProperty("--head-h", hr.offsetHeight + "px"); });
  return wrap;
}


function renderFoot() {
  var el = $("foot"); el.textContent = "";
  el.hidden = !S.data; if (!S.data) return;
  var cov = obj(S.data.coverage), facts = h("p", { class: "facts" });
  if (cov && str(cov.scope)) facts.appendChild(h("span", null, str(cov.scope, 200)));
  facts.appendChild(h("span", null, str(S.data.timezone) ? "Report days in " + str(S.data.timezone, 60) : "Report timezone not provided"));
  if (currency()) facts.appendChild(h("span", null, "Amounts in " + currency()));
  var at = Date.parse(str(S.data.fetchedAt));
  if (at) facts.appendChild(h("span", null, ["As of ", h("span", { class: "mono" }, clockTime(S.data.fetchedAt))]));
  el.appendChild(facts);
  var notes = arr(S.data.warnings).map(function (w) { return str(w, 600); }).filter(Boolean);
  if (cov && cov.partial === true) notes.unshift("This report has partial coverage. Read its totals and days within these limits.");
  if (notes.length) {
    var det = h("details", { class: "notes", id: "notes" }, [h("summary", null, "Notes (" + notes.length + ")"), h("ul", null, notes.map(function (n) { return h("li", null, n); }))]);
    det.addEventListener("toggle", reportSize);
    el.appendChild(det);
  }
}
function renderState() {
  var el = $("state"); el.textContent = "";
  if (S.data) return;
  if (S.phase === "pending") {
    var p = S.phasePending || {}, acts = h("div", { class: "acts" });
    if (p.stalled) acts.appendChild(btn("Check again", "", function () { resume(p.stalled); }, { id: "check-again", "data-fk": "check-again" }));
    else if (p.until) acts.appendChild(h("span", { class: "wait", id: "wait", "aria-hidden": "true" }, "Next check in " + Math.max(0, Math.ceil((p.until - Date.now()) / 1000)) + " s"));
    if (p.manual) acts.appendChild(btn("Ask again in the conversation", "", function () { sendMessage(p.manual); }, { id: "ask-again" }));
    el.appendChild(h("div", { class: "calm", role: "status" }, [h("span", { class: "ring" + (p.stalled || p.manual ? " done" : ""), "aria-hidden": "true" }), h("div", null, [
      h("h2", null, "Amazon report in preparation"),
      h("p", null, p.stalled ? "The report is not ready yet. Nothing is drawn until it is complete, so a day still being prepared never shows as zero." : p.manual ? "Amazon reports take a moment. Ask again in about 30 seconds to see the daily trends." : "Amazon reports take a moment. This screen checks again by itself and fills in when the report is complete."),
      acts])]));
    return;
  }
  if (S.phase === "error" || S.phase === "cancelled" || S.phase === "offline") {
    el.appendChild(h("div", { class: "calm", role: "alert" }, [h("div", null, [h("h2", null, S.phase === "cancelled" ? "Request cancelled" : S.phase === "offline" ? "Daily trends" : "Daily trends unavailable"), h("p", null, S.phaseText), h("div", { class: "acts" }, S.phase === "error" && S.args && S.host.tools ? btn("Try again", "", retryOpen, { id: "retry" }) : null)])]));
    return;
  }
  var kp = h("div", { class: "kpis", "aria-hidden": "true" });
  for (var i = 0; i < 3; i++) kp.appendChild(h("div", { class: "kpi" }, [h("span", { class: "sk", style: "width:52%;height:10px" }), h("span", { class: "sk", style: "width:70%;height:28px;margin-top:12px" }), h("span", { class: "sk", style: "width:40%;height:14px;margin-top:12px" })]));
  el.appendChild(kp);
  el.appendChild(h("span", { class: "sk", "aria-hidden": "true", style: "height:var(--chart-h);margin-top:28px;border-radius:12px" }));
  el.appendChild(h("p", { class: "sr", role: "status" }, "Loading daily trends."));
}


function cleanSubject(s) {
  s = obj(s) || {};
  var out = { type: str(s.type) === "asset_group_asset" ? "asset_group_asset" : "ad", ids: arr(s.ids).map(function (x) { return str(x, 60); }).filter(Boolean).slice(0, 10) };
  if (str(s.asset_id)) out.asset_id = str(s.asset_id, 60);
  return out;
}
function argsFor(next) {
  var d = S.data, a = S.args || {};
  var out = { platform: str(d.platform), account_id: str(d.account_id), since: next.since, until: next.until, metrics: next.metrics.slice(0, MAX_KPIS), subject: cleanSubject(d.subject), compare_previous: !!next.compare };
  if (str(d.platform) === "amazon_ads") { if (str(a.attributionDays)) out.attributionDays = str(a.attributionDays); if (str(a.adProduct)) out.adProduct = str(a.adProduct); }
  return out;
}
function load(next) {
  if (!S.data) return;
  if (!S.host.tools) { askInChat(next); return; }
  var epoch = ++S.req.epoch;
  stopWait();
  S.req.target = next; S.req.busy = true; S.req.error = ""; S.req.stalled = null; S.req.pending = ""; S.req.retry = null;
  render();
  run(epoch, TRENDS_TOOL, argsFor(next), 0);
}
function run(epoch, tool, args, attempt) {
  callTool(tool, args, 120000).then(function (res) {
    if (epoch !== S.req.epoch || S.closed) return;
    if (res.status === "PENDING" || res.reportPending === true) { waitFor(epoch, res, attempt); return; }
    if (!valid(res)) throw failure("", "", "");
    var first = !S.data;
    apply(res, first);
    S.req.busy = false; S.req.target = null;
    render(); scheduleContext();
    if (!first) notice("Updated.");
  }).catch(function (e) {
    if (epoch !== S.req.epoch || S.closed) return;
    stopWait();
    var target = S.req.target;
    S.req.busy = false; S.req.target = null; S.req.pending = "";
    if (S.data) { S.req.error = errLine(e, "Could not update. The figures shown are unchanged."); S.req.retry = target ? function () { load(target); } : function () { resume({ tool: tool, args: args }); }; }
    else { S.phase = "error"; S.phaseText = errText(e, "The report could not be read. Try again in a moment."); }
    render();
  });
}
function waitText(left) { return "Next check in " + left + " s"; }
function waitFor(epoch, res, attempt) {
  var na = obj(res.nextAction), tool = str(na && na.tool), args = obj(na && na.args), secs = clamp(num(na && na.retryAfterSeconds) || 30, 5, 120);
  if ([TRENDS_TOOL, OPEN_TOOL].indexOf(tool) < 0 || !args) throw failure("", "", "");
  var next = { tool: tool, args: args };
  stopWait();
  if (attempt >= PENDING_TRIES) {
    if (S.data) { S.req.busy = false; S.req.target = null; S.req.pending = ""; S.req.stalled = next; }
    else S.phasePending = { stalled: next };
    render(); return;
  }
  var until = Date.now() + secs * 1000;
  if (S.data) { S.req.pending = "Amazon is preparing the report. The figures shown stay until it is complete."; S.req.until = until; S.req.busy = true; }
  else { S.phase = "pending"; S.phasePending = { until: until }; }
  render();
  S.req.timer = setTimeout(function () {
    if (epoch !== S.req.epoch || S.closed) return;
    S.req.until = 0; if (S.phasePending) S.phasePending.until = 0; stopTick();
    run(epoch, tool, args, attempt + 1);
  }, secs * 1000);
  tick();
}
function tick() {
  stopTick();
  S.req.tick = setTimeout(function () {
    var until = S.data ? S.req.until : S.phasePending && S.phasePending.until, w = $("wait");
    if (!until) return;
    if (w) w.textContent = waitText(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
  }, 1000);
}
function stopTick() { clearTimeout(S.req.tick); S.req.tick = 0; }
function stopWait() { clearTimeout(S.req.timer); S.req.timer = 0; stopTick(); S.req.until = 0; }
function resume(next) {
  var epoch = ++S.req.epoch;
  S.req.stalled = null; S.req.error = ""; S.req.retry = null;
  if (S.data) { S.req.busy = true; S.req.pending = "Amazon is preparing the report. The figures shown stay until it is complete."; }
  else S.phasePending = { until: 0 };
  render();
  run(epoch, next.tool, next.args, 0);
}
function retryOpen() {
  if (!S.args) return;
  var epoch = ++S.req.epoch; S.phase = "waiting"; render();
  run(epoch, OPEN_TOOL, S.args, 0);
}
function askInChat(next) {
  var args = withWorkspace(argsFor(next));
  var line = "Show the daily trends of " + quoteTitle() + " again from " + dayLabel(next.since, { year: true }) + " to " + dayLabel(next.until, { year: true }) + " with " + next.metrics.map(function (k) { return defOf(k).label; }).join(", ") + (next.compare ? ", compared with the previous period" : "") + ".";
  var detail = line + "\nUse open_daily_trends with these exact arguments: " + JSON.stringify(args);
  sendMessage({ title: "Daily trends · " + title(), detail: detail, ask: "Open these daily trends.", plain: detail });
}
function quoteTitle() { return "“" + title() + "”"; }
function workspaceId() { return S.workspace && S.workspace.id || str(S.args && S.args.workspace_id); }
function withWorkspace(args) { var ws = workspaceId(); return ws && !args.workspace_id ? Object.assign({ workspace_id: ws }, args) : args; }

var NO_CAUSES = "Do not attribute changes to causes or to creative fatigue: these figures cannot establish either.";
function discussMessage() {
  var full = discussFull();
  if (S.ctx.state !== "attached") return full;
  var p = S.data.period, short = "Describe how the daily trends of " + quoteTitle() + " moved " + (p.since === p.until ? "on " : "from ") + rangeLabel(p) + (overlayOn() ? ", compared with the previous period" : "") + ", using the figures attached from the card, and what to check next. " + NO_CAUSES;
  return { title: null, detail: null, ask: short, plain: short, copy: full.plain };
}
function discussFull() {
  var d = S.data, keys = S.metrics, cmp = comparison(), prevOn = overlayOn(), ads = adsList(), lines = [];
  lines.push("Daily trends of " + quoteTitle() + ", " + platformLabel() + " account " + accountText() + (S.workspace && S.workspace.name ? ", client " + S.workspace.name : "") + ".");
  lines.push((grouped() ? "Asset " + str(subject().asset_id) + " in asset groups: " : "Ads: ") + ads.map(function (a) { return (a.name ? "“" + a.name + "” " : "") + a.id; }).join("; ") + ".");
  lines.push("Period: " + d.period.since + " to " + d.period.until + (prevOn ? ", compared with the previous period " + cmp.period.since + " to " + cmp.period.until : "") + "." + (str(d.timezone) ? " Report days in " + str(d.timezone) + "." : "") + (currency() ? " Currency " + currency() + "." : ""));
  lines.push("Period totals (server reports, not sums of the days):");
  keys.forEach(function (k) {
    var cur = d.totals[k], prev = prevOn && obj(cmp.totals) ? cmp.totals[k] : null, c = prevOn ? change(cur, prev, k, obj(cmp.deltas) && cmp.deltas[k]) : null;
    lines.push("- " + defOf(k).label + " (" + k + "): " + plain(cur, k) + (prevOn ? ", previous " + plain(prev, k) + (c && !c.na ? ", " + changeWords(c) : "") : ""));
  });
  lines.push("Daily values (date, " + keys.join(", ") + "; n/a means no value returned, not zero):");
  S.points.forEach(function (p) { lines.push(p.date + ", " + keys.map(function (k) { return plain(val(p, "cur", k), k); }).join(", ")); });
  if (prevOn) {
    lines.push("Previous period daily values (date, " + keys.join(", ") + "):");
    S.points.forEach(function (p) { if (p.prevDate) lines.push(p.prevDate + ", " + keys.map(function (k) { return plain(val(p, "prev", k), k); }).join(", ")); });
  }
  var cov = obj(d.coverage);
  if (cov && str(cov.scope)) lines.push("Scope: " + str(cov.scope, 200) + "." + (cov.partial === true ? " Partial report." : ""));
  arr(d.warnings).slice(0, 6).forEach(function (w) { if (str(w)) lines.push("Note: " + str(w, 400)); });
  var ask = "Describe how these daily figures moved, using the exact figures and dates above, and what to check next. " + NO_CAUSES;
  var detail = lines.join("\n");
  return { title: "Daily trends · " + title(), detail: detail, ask: ask, plain: detail + "\n\n" + ask };
}
function discuss() { if (S.data) sendMessage(discussMessage()); }

function sendMessage(m) {
  if (!S.host.messages) { showFallback(m.copy || m.plain); notice("This host cannot send messages. Copy the text below into the conversation."); return Promise.resolve(false); }
  var titled = S.host.openaiMessage && m.title && m.detail;
  var params = { role: "user", content: titled ? [{ type: "text", text: m.detail, _meta: { "openai/title": m.title } }, { type: "text", text: m.ask }] : [{ type: "text", text: m.plain }] };
  return request("ui/message", params, 20000).then(function (r) {
    if (r && r.isError) throw new Error("declined");
    closeFallback();
    notice(S.host.openaiMessage ? "Sent to ChatGPT." : "Added to the conversation. If it waits in the message box, press Send.");
    return true;
  }).catch(function () { showFallback(m.copy || m.plain); notice("The message was not accepted. Copy the text below into the conversation."); return false; });
}
function showFallback(text) { $("fallback-text").value = text; $("fallback").hidden = false; reportSize(); }
function closeFallback() { if (!$("fallback").hidden) { $("fallback").hidden = true; reportSize(); } }

function contextJson() {
  var d = S.data, keys = S.metrics, cmp = comparison(), prevOn = overlayOn(), p = S.points[S.day] || null, k = S.metric, disp = display(), acct = obj(disp && disp.account);
  return {
    kind: CONTEXT_KIND, version: 1, active: true,
    title: title(), platform: str(d.platform), platformLabel: platformLabel(), account: { id: str(d.account_id), name: str(acct && acct.name) || null },
    workspace: S.workspace, subject: cleanSubject(d.subject), ads: adsList(),
    period: { since: d.period.since, until: d.period.until }, comparison: prevOn ? { since: cmp.period.since, until: cmp.period.until } : null,
    currency: currency() || null, timezone: str(d.timezone) || null,
    totals: keys.map(function (key) { var def = defOf(key); return { key: key, label: def.label, format: def.format, value: num(d.totals[key]), previous: prevOn && obj(cmp.totals) ? num(cmp.totals[key]) : null, headline: keys.indexOf(key) < HEADLINE }; }),
    daily: { keys: keys, rows: S.points.map(function (pt) { return [pt.date].concat(keys.map(function (key) { return val(pt, "cur", key); })); }) },
    view: S.view, chart: { key: k, label: defOf(k).label, daily: S.points.map(function (pt) { return [pt.date, val(pt, "cur", k)]; }), previousDaily: prevOn ? S.points.map(function (pt) { return [pt.prevDate, val(pt, "prev", k)]; }) : null },
    inspectedDay: p ? { date: p.date, value: val(p, "cur", k), previousDate: prevOn ? p.prevDate : null, previousValue: prevOn ? val(p, "prev", k) : null } : null,
    coverage: obj(d.coverage) ? { partial: d.coverage.partial === true, scope: str(d.coverage.scope, 200) } : null,
    notes: arr(d.warnings).slice(0, 6).map(function (w) { return str(w, 300); }), missingDaysAreNotZero: true, fetchedAt: str(d.fetchedAt) || null
  };
}
function contextParams() {
  var caps = S.host.context, json = contextJson(), text = JSON.stringify(json);
  if (S.host.openaiContext && caps.text) { var p = { content: [{ type: "text", text: text, annotations: { audience: ["assistant"] } }] }; if (caps.structuredContent) p.structuredContent = json; return p; }
  if (caps.structuredContent) return { structuredContent: json };
  return { content: [{ type: "text", text: "Get MCP Ads daily trends on screen (JSON): " + text }] };
}
function syncAttr() { $("app").setAttribute("data-context-sync", !S.host.context ? "unavailable" : S.ctx.blocked ? "declined" : S.ctx.state); }
function scheduleContext(slow) {
  var c = S.ctx;
  if (!S.host.context || c.blocked || S.closed || !S.data) { syncAttr(); return; }
  clearTimeout(c.timer); c.state = "pending"; syncAttr();
  c.timer = setTimeout(flushContext, slow ? 700 : 300);
}
function flushContext() {
  var c = S.ctx; c.timer = 0;
  if (!S.host.context || c.blocked || S.closed || !S.data) return;
  if (c.inflight) { c.dirty = true; return; }
  var params = contextParams(), serialized = JSON.stringify(params);
  if (serialized === c.lastSent) { c.state = "attached"; syncAttr(); return; }
  c.inflight = request("ui/update-model-context", params, 5000).then(function (r) {
    if (r && r.isError) throw new Error("declined");
    c.lastSent = serialized; c.state = "attached";
  }).catch(function () { c.blocked = true; c.state = "declined"; }).then(function () {
    c.inflight = null; syncAttr();
    if (c.dirty && !c.blocked) { c.dirty = false; flushContext(); }
  });
}


function send(message) { parent.postMessage(Object.assign({ jsonrpc: "2.0" }, message), "*"); }
function request(method, params, timeout) {
  var id = nextId++;
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { pending.delete(id); var e = new Error("No answer came back in time. Try again."); e.mine = true; reject(e); }, timeout || 15000);
    pending.set(id, { resolve: resolve, reject: reject, timer: timer });
    send({ id: id, method: method, params: params || {} });
  });
}
function resultText(r) { return arr(r && r.content).map(obj).filter(function (b) { return b && b.type === "text"; }).map(function (b) { return str(b.text, 600); }).join(" ").trim(); }
var STALE_TOOL = /trusted tool scope|unknown tool|tool not found|no such tool|not a known tool/i, ROUTED = {};
function staleError() {
  var who = assistant(), e = new Error(who === "ChatGPT" ? "ChatGPT has an older list of Get MCP Ads tools. Refresh the plugin in ChatGPT settings, then try again." : (who === "the assistant" ? "The assistant" : who) + " has an older list of Get MCP Ads tools. Refresh the Get MCP Ads connector in its settings, then try again.");
  e.stale = true; return e;
}
function errorOf(r) { var res = obj(r); return res && res.isError ? resultText(res) || "error" : ""; }
function viaRouters(send, failure) { return send("run_tool").then(function (r) { return /run_write_tool/.test(failure(r)) ? send("run_write_tool") : r; }); }
function toolsCall(name, args, timeout) {
  var viaRouter = function () {
    return viaRouters(function (router) { return request("tools/call", { name: router, arguments: { name: name, arguments: args || {} } }, timeout); }, errorOf).then(function (r) {
      var m = errorOf(r); if (m && (STALE_TOOL.test(m) || /run_tool/i.test(m))) throw staleError();
      ROUTED[name] = true; return r;
    }, function (e) { throw STALE_TOOL.test(str(e && e.message)) || /run_tool/i.test(str(e && e.message)) ? staleError() : e; });
  };
  if (ROUTED[name]) return viaRouter();
  return request("tools/call", { name: name, arguments: args }, timeout).then(function (r) { return STALE_TOOL.test(errorOf(r)) ? viaRouter() : r; }, function (e) { if (STALE_TOOL.test(str(e && e.message))) return viaRouter(); throw e; });
}
function callTool(name, args, timeout) {
  return toolsCall(name, withWorkspace(args || {}), timeout).then(function (r) {
    var res = obj(r); if (!res) throw failure("", "", "");
    if (res.isError) throw toolFailure(res);
    var sc = obj(res.structuredContent) || obj(parseJson(resultText(res))) || {};
    if (obj(sc.workspace) && str(sc.workspace.id)) S.workspace = { id: str(sc.workspace.id, 120), name: str(sc.workspace.name, 120) };
    return sc;
  });
}

function toolFailure(res) {
  var code = "", said = "";
  arr(res && res.content).map(obj).filter(function (b) { return b && b.type === "text"; }).forEach(function (b) {
    var j = obj(parseJson(str(b.text))), er = j && obj(j.error);
    if (er && !code) { code = str(er.code, 80); said = str(er.message, 800); }
    else if (j && !code && str(j.error) && str(j.message)) { code = str(j.error, 80); said = str(j.message, 800); }
    else if (!said && !j && !/^Workspace:/.test(str(b.text))) said = str(b.text, 800);
  });
  var sc = obj(res && res.structuredContent), se = sc && obj(sc.error);
  if (!code && se) { code = str(se.code, 80); said = said || str(se.message, 800); }
  return failure(code, said, resultText(res));
}
var ERR_TEXT = {
  plan: "Daily trends are not included in your organisation's current Get MCP Ads plan. Everything else keeps working.",
  allowance: "Your organisation has used the calls included in its plan for this period. They renew on the plan's monthly date.",
  rate: "{platform} is limiting requests right now. Try again in a few minutes.",
  connection: "The {platform} connection needs attention. Reconnect it from Sources.",
  account: "This account is not selected in Get MCP Ads.",
  unavailable: "{platform} does not report these KPIs for this selection."
};
function failure(code, said, raw) { var e = new Error(""); e.code = code; e.said = said; e.raw = raw; e.kind = errKind(code, said || raw); return e; }
function errKind(code, text) {
  var c = str(code).toUpperCase(), s = str(text).toLowerCase();
  if (/PLAN_REQUIRED|NOT_ON_PLAN/.test(c) || /not included in (this|your) organisation'?s current/.test(s)) return "plan";
  if (/ALLOWANCE/.test(c) || /calls included in its/.test(s)) return "allowance";
  if (/RATE/.test(c) || /rate.?limit|request limit|limit reached|too many (calls|requests)|\b429\b|throttl/.test(s)) return "rate";
  if (/RECONNECT|TOKEN|AUTH/.test(c) || /reconnect|expired|revoked|invalid_grant|unauthori[sz]ed|\b401\b|check the connection/.test(s)) return "connection";
  if (/ACCOUNT_NOT_ALLOWED|WORKSPACE_FORBIDDEN|WORKSPACE_REQUIRED/.test(c) || /not selected in an authorized workspace|not authorized for this connection/.test(s)) return "account";
  if (/UNSUPPORTED|NOT_AVAILABLE/.test(c) || /not supported by this platform|not reported for|none of these kpis/.test(s)) return "unavailable";
  return "failed";
}
function cleanSentence(text) {
  var s = str(text, 800).replace(/\s+/g, " ").trim(); if (!s || /^[\[{]/.test(s)) return "";
  s = s.replace(/^Invalid creative workspace request:\s*/i, "");
  var parts = s.match(/[^.!?]+[.!?]*/g) || [];
  return parts.map(function (x) { return x.trim(); }).filter(function (x) {
    return x && !/\b[a-z0-9]+_[a-z0-9_]+\b|workspace|follow-up|\btools?\b|argument|parameter|\bjson\b|https?:|www\.|\bthe model\b|=/i.test(x);
  }).join(" ").replace(DASHES, " to ").slice(0, 400);
}
function errText(e, fallback) {
  if (!e) return fallback;
  if (e.mine || e.stale) return str(e.message, 400);
  var k = e.kind || errKind(e.code, e.message);
  if (has(ERR_TEXT, k)) return ERR_TEXT[k].replace("{platform}", platformLabel() || "The platform");
  return cleanSentence(e.said) || fallback;
}

function errLine(e, lead) { var why = errText(e, ""); return why ? lead + " " + why : lead; }


function setLocale(l) { l = str(l); if (!l) return false; try { new Intl.NumberFormat(l); } catch (e) { return false; } var changed = l !== S.locale; S.locale = l; if (changed) { fmtCache = {}; dfCache = {}; } return changed; }
function applyDisplay(mode) {
  if (mode !== "inline" && mode !== "fullscreen" && mode !== "pip") return false;
  var was = S.host.display; S.host.display = mode === "fullscreen" ? "fullscreen" : "inline";
  document.documentElement.setAttribute("data-display", S.host.display);
  return was !== S.host.display;
}
function applyHost(ctx, initial) {
  var root = document.documentElement, relayout = false;
  if (ctx.theme === "light" || ctx.theme === "dark") { if (root.getAttribute("data-theme") !== ctx.theme) relayout = true; root.setAttribute("data-theme", ctx.theme); root.style.colorScheme = ctx.theme; }
  var styles = obj(ctx.styles), vars = styles && obj(styles.variables), css = styles && obj(styles.css);
  if (vars) { Object.keys(vars).forEach(function (k) { if (k.indexOf("--") === 0 && typeof vars[k] === "string") root.style.setProperty(k, vars[k]); }); relayout = true; }
  if (css && typeof css.fonts === "string") { var el = $("host-fonts"); if (!el) { el = h("style", { id: "host-fonts" }); document.head.appendChild(el); } el.textContent = css.fonts; }
  var ins = obj(ctx.safeAreaInsets);
  if (ins) ["top", "right", "bottom", "left"].forEach(function (side) { var v = num(ins[side]); if (v !== null && v >= 0) root.style.setProperty("--safe-" + side, v + "px"); });
  if (Array.isArray(ctx.availableDisplayModes)) { S.host.modes = ctx.availableDisplayModes.filter(function (m) { return typeof m === "string"; }); relayout = true; }
  if (typeof ctx.displayMode === "string" && applyDisplay(ctx.displayMode)) relayout = true;
  var dims = obj(ctx.containerDimensions);
  if (dims) { var mh = num(dims.maxHeight); S.host.maxHeight = mh && mh > 0 ? mh : 0; root.style.setProperty("--host-max", S.host.maxHeight ? S.host.maxHeight + "px" : "none"); }
  if (typeof ctx.locale === "string" && setLocale(ctx.locale)) relayout = true;
  if (typeof ctx.timeZone === "string") { try { new Intl.DateTimeFormat("en", { timeZone: ctx.timeZone }); S.tz = ctx.timeZone; } catch (e) { } }
  if (typeof ctx.platform === "string") S.host.platform = ctx.platform;
  var dev = obj(ctx.deviceCapabilities); if (dev && typeof dev.touch === "boolean") root.setAttribute("data-touch", String(dev.touch));
  if (has(ctx, "openai/interactionCursor")) root.style.setProperty("--cursor-interaction", ctx["openai/interactionCursor"] === "default" ? "default" : "pointer");
  if (relayout && !initial) render();
}
function mayAsk(mode) { return Array.isArray(S.host.modes) ? S.host.modes.indexOf(mode) >= 0 : !S.host.refused[mode]; }
function refuse(mode) { if (Array.isArray(S.host.modes)) return; S.host.refused[mode] = true; render(); }
function requestMode(mode) {
  if (!mayAsk(mode)) return Promise.resolve(null);
  return request("ui/request-display-mode", { mode: mode }, 10000).then(function (r) { var m = str(obj(r) && r.mode); if (m && applyDisplay(m)) render(); if (m && m !== mode) refuse(mode); return m || null; }).catch(function () { refuse(mode); notice(mode === "fullscreen" ? "Full screen is not available here." : "This host could not change the display mode."); return null; });
}
var sizeTimer = 0, lastHeight = 0;
function reportSize() {
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(function () {
    if (S.closed || S.host.display === "fullscreen") return;
    var app = $("app"), height = Math.ceil(Math.max(app.getBoundingClientRect().height, app.scrollHeight, S.popNeed || 0));
    if (S.host.maxHeight) height = Math.min(height, S.host.maxHeight);
    if (height > 0 && Math.abs(height - lastHeight) > 1) { lastHeight = height; send({ method: "ui/notifications/size-changed", params: { height: height } }); }
  }, 60);
}


function onToolInput(params) {
  var a = obj(params.arguments); if (!a) return;
  S.args = a;
  if (!S.data) render();
}
function onToolResult(params) {
  var sc = obj(params.structuredContent) || obj(parseJson(resultText(params)));
  if (sc && obj(sc.workspace) && str(sc.workspace.id)) S.workspace = { id: str(sc.workspace.id, 120), name: str(sc.workspace.name, 120) };
  var epoch = ++S.req.epoch;
  stopWait(); S.req.busy = false; S.req.target = null; S.req.pending = "";
  if (params.isError) {
    var e = toolFailure(params);
    if (!S.data) { S.phase = "error"; S.phaseText = errText(e, "The report could not be read. Try again in a moment."); }
    else S.req.error = errLine(e, "Could not update. The figures shown are unchanged.");
    render();
    return;
  }
  if (sc && (sc.status === "PENDING" || sc.reportPending === true)) {
    if (S.data) return;
    if (!S.host.tools) {
      var nextArgs = obj(obj(sc.nextAction) && sc.nextAction.args) || S.args || {};
      S.phase = "pending"; S.phasePending = { manual: { title: "Daily trends", detail: "", ask: "", plain: "Show these daily trends again with open_daily_trends and these exact arguments: " + JSON.stringify(nextArgs) } };
      render(); return;
    }
    try { waitFor(epoch, sc, 0); } catch (err) { S.phase = "error"; S.phaseText = "The report could not be read. Try again in a moment."; render(); }
    return;
  }
  if (!valid(sc)) { if (!S.data) { S.phase = "error"; S.phaseText = "The result did not contain daily trends."; render(); } return; }
  apply(sc, true);
  render(); scheduleContext();
}
function teardown(id) {
  S.closed = true; clearTimeout(S.ctx.timer); stopWait();
  var done = function () { pending.forEach(function (p) { clearTimeout(p.timer); p.reject(new Error("closed")); }); pending.clear(); send({ id: id, result: {} }); };
  if (S.host.context && !S.host.openaiContext && !S.ctx.blocked && S.ctx.lastSent) {
    var params = S.host.context.structuredContent ? { structuredContent: { kind: CONTEXT_KIND, version: 1, active: false } } : { content: [{ type: "text", text: "The Get MCP Ads daily trends view was closed; it no longer applies." }] };
    Promise.race([request("ui/update-model-context", params, 1500), new Promise(function (resolve) { setTimeout(resolve, 1600); })]).catch(function () { }).then(done);
  } else done();
}
window.addEventListener("message", function (event) {
  if (event.source !== parent) return;
  var m = obj(event.data); if (!m || m.jsonrpc !== "2.0") return;
  if (m.id !== undefined && m.method === undefined) {
    var p = pending.get(m.id);
    if (p) {
      pending.delete(m.id); clearTimeout(p.timer);
      if (m.error) {
        var said = str(obj(m.error) && m.error.message, 400), he = STALE_TOOL.test(said) ? new Error(said) : failure("", said, said);
        if (!STALE_TOOL.test(said) && he.kind === "failed") { he.message = "The host could not complete this request. Try again."; he.mine = true; }
        p.reject(he);
      } else p.resolve(m.result);
    }
    return;
  }
  var params = obj(m.params) || {};
  if (m.method === "ui/notifications/tool-input") { onToolInput(params); return; }
  if (m.method === "ui/notifications/tool-result") { onToolResult(params); return; }
  if (m.method === "ui/notifications/tool-cancelled") { if (!S.data) { S.phase = "cancelled"; S.phaseText = "The request was cancelled before the report was read."; render(); } else notice("The request was cancelled."); return; }
  if (m.method === "ui/notifications/host-context-changed") { applyHost(params, false); return; }
  if (m.method === "ping" && m.id !== undefined) { send({ id: m.id, result: {} }); return; }
  if (m.method === "ui/resource-teardown" && m.id !== undefined) { teardown(m.id); return; }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
});


document.addEventListener("keydown", function (e) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (S.tray) { e.preventDefault(); closeTray(); return; }
  if (!$("fallback").hidden) { e.preventDefault(); closeFallback(); return; }
  if (S.adsOpen) { e.preventDefault(); S.adsOpen = false; render(); var t = $("ads-toggle"); if (t) t.focus(); return; }
  if (S.host.display === "fullscreen") requestMode("inline");
});
var lastWidth = 0, resizeFrame = 0;
var popWidth = window.innerWidth || 0;
function onResize() {
  var w = window.innerWidth || 0, widthChanged = Math.abs(w - popWidth) > 1; popWidth = w;
  if (S.pop && !S.popNeed) { if (widthChanged) closePop(false); else repositionPop(); }
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(function () {
    resizeFrame = 0;
    var plot = $("plot"), w = plot ? plot.clientWidth : 0;
    if (plot && w && Math.abs(w - lastWidth) > 1) { lastWidth = w; if (chart && Math.abs(chart.w - w) > 1) drawChart(); }
    var tabs = document.querySelector(".tabs"); if (tabs) fitTabs(tabs);
    reportSize();
  });
}
window.addEventListener("resize", onResize);
document.addEventListener("mousedown", outsidePop, true);
document.addEventListener("touchstart", outsidePop, { capture: true, passive: true });
var popFrame = 0;
window.addEventListener("scroll", function (ev) { if (!S.pop || (ev && ev.target && ev.target.nodeType === 1 && $("pop").contains(ev.target))) return; if (popFrame) return; popFrame = requestAnimationFrame(function () { popFrame = 0; repositionPop(); }); }, { passive: true, capture: true });
if (typeof ResizeObserver !== "undefined") new ResizeObserver(onResize).observe($("app"));
$("fallback-copy").addEventListener("click", function () {
  var field = $("fallback-text"), clip = navigator.clipboard;
  var select = function () { field.focus(); field.select(); notice("Selected. Copy it to continue."); };
  if (clip && clip.writeText) clip.writeText(field.value).then(function () { notice("Copied."); }, select); else select();
});
$("fallback-close").addEventListener("click", closeFallback);
if (window.matchMedia) { var mq = window.matchMedia("(prefers-reduced-motion: reduce)"); S.reduced = !!mq.matches; if (mq.addEventListener) mq.addEventListener("change", function (e) { S.reduced = e.matches; }); }


setLocale(navigator.language || "en-US");
render();
request("ui/initialize", {
  protocolVersion: "2026-01-26",
  appInfo: { name: "getmcpads-daily-trends", version: "1.0.0" },
  appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] }
}, 20000).then(function (result) {
  var r = obj(result); if (!r || !r.protocolVersion) throw new Error("No initialization");
  var caps = obj(r.hostCapabilities) || {}, exp = obj(caps.experimental) || {}, umc = obj(caps.updateModelContext);
  S.host.ready = true;
  S.host.name = str(obj(r.hostInfo) && r.hostInfo.name);
  S.host.tools = !!caps.serverTools;
  S.host.messages = !!(obj(caps.message) && caps.message.text);
  S.host.openaiMessage = has(exp, "openai/message") && exp["openai/message"] !== null && exp["openai/message"] !== false;
  S.host.context = umc && (umc.text || umc.structuredContent) ? umc : null;
  S.host.openaiContext = !!S.host.context && has(exp, "openai/modelContext") && exp["openai/modelContext"] !== null && exp["openai/modelContext"] !== false;
  applyHost(obj(r.hostContext) || {}, true);
  send({ method: "ui/notifications/initialized", params: {} });
  render(); scheduleContext();
}).catch(function () {
  S.host.failed = true;
  if (!S.data) { S.phase = "offline"; S.phaseText = "Open these daily trends from Claude, ChatGPT or another MCP Apps host."; }
  render();
});
})();
</${"script"}>
</body>
</html>`;
