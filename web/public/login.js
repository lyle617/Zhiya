(() => {
  const el = id => document.getElementById(id);
  const registration = document.documentElement.dataset.registration === 'true';
  const form = el('authForm');
  const password = el('password');
  const toggle = el('togglePassword');
  const submit = el('submitButton');
  const notice = el('authMessage');
  let registering = false;

  function showPassword(visible) {
    password.type = visible ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.textContent = visible ? '隐藏密码' : '显示密码';
  }

  function mode(register) {
    registering = register;
    el('loginTab').setAttribute('aria-pressed', String(!register));
    el('registerTab').setAttribute('aria-pressed', String(register));
    el('registerFields').hidden = !register;
    el('familyName').required = register;
    el('formTitle').textContent = register ? '创建家庭' : '登录工作台';
    el('formHint').textContent = register ? '密码至少 15 个字符。孩子账号由家长在家庭设置中创建。' : '忘记密码时，请联系家长或管理员。';
    submit.textContent = register ? '创建家庭并登录' : '登录';
    password.autocomplete = register ? 'new-password' : 'current-password';
    if (register) password.minLength = 15;
    else password.removeAttribute('minlength');
    showPassword(false);
    notice.textContent = '';
  }

  async function send(route, body) {
    const response = await fetch(route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '请检查账号信息后重试。');
    return data;
  }

  el('registerTab').hidden = !registration;
  el('loginTab').onclick = () => mode(false);
  el('registerTab').onclick = () => mode(true);
  toggle.onclick = () => showPassword(password.type === 'password');

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const modeButtons = [el('loginTab'), el('registerTab'), submit];
    modeButtons.forEach(button => { button.disabled = true; });
    notice.className = 'notice-info';
    notice.textContent = registering ? '正在创建家庭…' : '正在登录…';
    try {
      const input = { username: el('username').value.trim(), password: password.value };
      if (registering) {
        await send('/api/register', { ...input, name: el('displayName').value, familyName: el('familyName').value });
        mode(false);
        notice.textContent = '家庭已创建，正在登录…';
      }
      const session = await send('/api/login', input);
      location.assign(session.role === 'admin' ? '/admin' : '/app');
    } catch (error) {
      notice.className = 'notice-error';
      notice.textContent = error instanceof TypeError ? '无法连接工作台，请检查网络后重试。' : error.message;
      modeButtons.forEach(button => { button.disabled = false; });
    }
  };

  fetch('/api/session').then(async response => {
    if (response.ok) {
      const data = await response.json();
      location.replace(data.role === 'admin' ? '/admin' : '/app');
    }
  }).catch(() => {});
})();
