/* Shell: navigation, language toggle, login */
const NAV = [
  ['dashboard', 'home'], 'secWork', ['purchases', 'in'], ['issues', 'out'], ['transactions', 'list'], 'secData',
  ['items', 'package'], ['groups', 'folder'], ['types', 'tag'], ['clients', 'building'], ['suppliers', 'truck'], ['opening', 'calculator', 'openingBalances'], 'secOther',
  ['reports', 'chart'], ['settings', 'settings'],
];

async function go(name, params) {
  const cur = App.screens[App.current];
  if (cur && cur.canLeave && !(await cur.canLeave())) return;
  if (cur && cur.leave) { try { cur.leave(); } catch (e) { /* ignore */ } }
  $$('.combo-list').forEach((el) => el.classList.add('hidden'));
  App.current = name;
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.s === name));
  const scr = App.screens[name];
  scr.onKey = null;
  const main = $('#main');
  main.scrollTop = 0;
  try { await scr.render(main, params || {}); } catch (e) { console.error(e); if (!e.shown) toast(e.message, 'error'); }
}

function applyLang() {
  document.documentElement.lang = App.lang;
  document.documentElement.dir = App.lang === 'ar' ? 'rtl' : 'ltr';
  $('#nav').innerHTML = NAV.map((n) => (typeof n === 'string' ? `<div class="sec">${t(n)}</div>` : `<button data-s="${n[0]}"><span class="ico">${ic(n[1])}</span>${t(n[2] || n[0])}</button>`)).join('');
  $$('#nav button').forEach((b) => { b.onclick = () => go(b.dataset.s); });
  $('#langBtn').innerHTML = ic('globe') + t('langToggle');
  $('#logoutBtn').innerHTML = ic('lock') + t('logout');
  document.title = appName();
}

async function refreshShell() {
  App.settings = await call('settings.get');
  App.lang = App.settings.lang === 'en' ? 'en' : 'ar';
  $('#brand').innerHTML = `<div class="mark">${App.settings.logo ? `<img src="${App.settings.logo}">` : ic('warehouse')}</div>
    <div><div class="bn">${esc(appName())}</div><div class="bs">${esc(App.lang === 'ar' ? App.settings.app_name_en : App.settings.app_name_ar)}</div></div>`;
  applyLang();
  $('#logoutBtn').classList.toggle('hidden', !App.settings.has_password);
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.s === App.current));
}

function showLogin() {
  const el = $('#login');
  $('#app').classList.add('hidden');
  el.classList.remove('hidden');
  el.innerHTML = `<div class="box">${App.settings.logo ? `<img src="${App.settings.logo}">` : `<div class="mark">${ic('warehouse')}</div>`}<div class="bn">${esc(appName())}</div>
    <input type="password" id="lpw" placeholder="${t('enterPassword')}" style="font-size:20px;text-align:center">
    <button class="btn btn-primary btn-big" id="lbtn">${t('login')}</button></div>`;
  const tryLogin = async () => {
    if (await call('auth.check', $('#lpw').value)) { el.classList.add('hidden'); $('#app').classList.remove('hidden'); go('dashboard'); } else { toast(t('wrongPassword'), 'error'); $('#lpw').select(); }
  };
  $('#lbtn').onclick = tryLogin;
  $('#lpw').onkeydown = (e) => { if (e.key === 'Enter') tryLogin(); };
  $('#lpw').focus();
}

document.addEventListener('keydown', (e) => {
  const scr = App.screens[App.current];
  if (scr && scr.onKey && !$('.modal-back')) scr.onKey(e);
});

// ---------- automatic updates ----------
function updateText(st) {
  if (!st) return '';
  switch (st.status) {
    case 'checking': return t('upChecking');
    case 'latest': return t('upLatest');
    case 'downloading': return t('upDownloading', st.version, st.percent || 0);
    case 'ready': return t('upReady', st.version);
    case 'error': return t('upError');
    case 'unsupported': return t('up_' + st.reason);
    default: return '';
  }
}
function renderUpdate(st) {
  App.update = st;
  const bar = $('#updateBar');
  if (st.status === 'ready') {
    bar.innerHTML = `${ic('restore')}<div><b>${esc(t('upReady', st.version))}</b><small>${esc(t('upLater'))}</small></div>
      <button class="btn btn-primary btn-sm" id="upGo">${t('upRestart')}</button><button class="btn btn-sm up-x" id="upX" title="${t('close')}">${ic('x')}</button>`;
    bar.classList.remove('hidden');
    $('#upGo').onclick = async () => {
      const cur = App.screens[App.current];
      if (cur && cur.canLeave && !(await cur.canLeave())) return;
      if (cur) cur.dirty = false;
      call('update.install');
    };
    $('#upX').onclick = () => bar.classList.add('hidden');
  } else if (st.status === 'downloading') {
    bar.innerHTML = `${ic('in')}<div><small>${esc(updateText(st))}</small><div class="up-prog"><i style="width:${st.percent || 0}%"></i></div></div>`;
    bar.classList.remove('hidden');
  } else bar.classList.add('hidden');
  const el = $('#upStatus');
  if (el) el.textContent = updateText(st);
}

(async function init() {
  await refreshShell();
  $('#langBtn').onclick = async () => {
    const lang = App.lang === 'ar' ? 'en' : 'ar';
    const cur = App.current;
    const scr = App.screens[cur]; if (scr && scr.canLeave && !(await scr.canLeave())) return;
    if (scr && scr.leave) scr.leave();
    App.current = null;
    await call('settings.set', { lang });
    await refreshShell();
    if (App.screens.reports.state) App.screens.reports.state.lang = lang;
    go(cur || 'dashboard');
  };
  $('#logoutBtn').onclick = () => showLogin();
  window.api.onUpdate(renderUpdate);
  call('update.state', null, { silent: true }).then(renderUpdate).catch(() => {});
  if (App.settings.has_password) showLogin();
  else { $('#app').classList.remove('hidden'); go('dashboard'); }
})();
